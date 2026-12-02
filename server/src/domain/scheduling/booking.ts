/**
 * Booking, moving and changing appointments. Every change to a clinic day first locks that day's
 * booking_days row, then re-checks the placement against what is booked now, so two people can
 * never take the same chair or overrun a quota, whatever the timing.
 *
 * Staff book confirmed visits and may pass a rule with a reason (as the clinic's override policy
 * allows). Patients and guardians book through the portal: never past a rule, and a visit with a
 * fee waits for payment as the clinic's payment.gate policy says. Another app booking for its patient
 * (Ortho.ir, decisions/0309) is an outside actor: like a patient it never passes a rule, but its
 * booking is confirmed at once, since that app took its own deposit.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { awaitedOrders, awaitedText } from '../lab/readiness.js';
import { awaitedJobs, awaitedJobsText } from '../labwork/jobs.js';
import { linkConsultVisit, releaseConsultVisit } from '../crm/leads.js';
import { askForDocuments, bookedFee, checkConsultBooking } from '../crm/consultation.js';
import { tellOfMissedVisit } from '../patients/followUp.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate, localMinutes, parseHhmm, zonedInstant, isIsoDate, hhmm, jalaliLabel, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { completeStage, versionGraph } from '../bpms/engine.js';
import { evaluate, loadFacts } from '../bpms/facts.js';
import { stageByKey } from '../bpms/graph.js';
import { stageAwaitsSignature } from '../clinical/sessions.js';
import type { AuthUser } from '../identity/users.js';
import { assertConsulteeDocs } from '../patients/consulteeDocs.js';
import { canOverride, policy } from '../policies/policies.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { closeUnsignedTasks } from '../visits/unsigned.js';
import { closeForAppointment, openForAppointment } from '../visits/visits.js';
import { loadDay, loadType } from './availability.js';
import { takingType } from './doctors.js';
import { CAPACITY_REASONS, checkPlacement, daySlots, REASON_LABELS, type Slot } from './slots.js';
import { queueBookingNotice, queueVisitNotice } from '../messaging/notices.js';
import { visitTimeLabel } from '../messaging/visitText.js';
import { notify } from '../notifications/notify.js';
import { bookingGate, carryPayments, onPatientCancel } from '../payments/gate.js';
import { bookingLock, lockMessage } from '../payments/bookingLock.js';
import { bookingShortages, shortageText } from '../inventory/projection.js';
import type { OverrideKind } from '../policies/registry.js';
import { ensureDays, lockAppointment, lockDays, logEvent, setStatus } from './transitions.js';
import { UPCOMING, type Status } from './types.js';
import { undoableStep, type StatusStep } from './undo.js';
import { bookingTaskRef, policyPrerequisites } from '../bpms/advance.js';
import { planEarliestDay } from '../treatments/planGates.js';
import { emit } from '../events/events.js';

/** Who makes a booking change: a staff member, a patient or guardian on the portal, or another app. */
export type Actor = { kind: 'staff'; user: AuthUser } | { kind: 'patient'; clinicId: number; mobile: string } | OutsideActor;
/** Another app that books its patients into the clinic; `kind` is the appointment's `source`. */
export type OutsideActor = { kind: 'ortho_ir'; clinicId: number };
const clinicOfActor = (a: Actor) => (a.kind === 'staff' ? a.user.clinic!.clinicId : a.clinicId);
const actorUserId = (a: Actor) => (a.kind === 'staff' ? a.user.id : null);
const staff = (user: AuthUser): Actor => ({ kind: 'staff', user });

const bookSchema = z.object({
    patient_id: z.coerce.number().int().positive(),
    appointment_type_id: z.coerce.number().int().positive(),
    day: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    start: z.string().refine((v) => parseHhmm(v) !== null, 'ساعت معتبر نیست.'),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
    resource_id: z.coerce.number().int().positive().nullable().optional(),
    stage_instance_id: z.coerce.number().int().positive().nullable().optional(),
    /**
     * False books a visit of its own even when an open treatment stage waits for this type (decisions/0295);
     * left out, such a booking joins that stage.
     */
    link_stage: z.boolean().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    override_reason: z.string().trim().max(300).nullable().optional(),
    idempotency_key: z.string().trim().min(8).max(64).nullable().optional(),
});
export type BookInput = z.infer<typeof bookSchema>;

interface PlaceResult {
    id: number;
    duplicate: boolean;
    /** Stock this visit's kit will leave short, for staff to see (decisions/0098); never stops the booking. */
    warnings: string[];
}

/** Check the stage this visit belongs to: open, of this patient and type, and (unless overridden) inside its window. */
async function checkStage(tx: Tx, actor: Actor, i: BookInput, typeCode: string, overrides: Set<string>): Promise<void> {
    const clinicId = clinicOfActor(actor);
    const patient = actor.kind === 'patient';
    const si = await tx.selectFrom('stage_instances').selectAll().where('id', '=', i.stage_instance_id!).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!si || si.status !== 'active') throw ValidationError.of('stage_instance_id', 'این مرحله باز نیست.');
    const inst = await tx.selectFrom('process_instances').select(['id', 'clinic_id', 'patient_id', 'process_version_id', 'treatment_id']).where('id', '=', si.instance_id).executeTakeFirstOrThrow();
    if (inst.patient_id !== i.patient_id) throw ValidationError.of('stage_instance_id', 'این مرحله مربوط به بیمار دیگری است.');
    const stage = stageByKey(await versionGraph(inst.process_version_id, tx), si.stage_key);
    if (!stage || stage.kind !== 'appointment') throw ValidationError.of('stage_instance_id', 'این مرحله نوبت ندارد.');
    if (stage.appointment_type && stage.appointment_type !== typeCode) throw ValidationError.of('appointment_type_id', 'نوع نوبت با مرحله درمان هم‌خوانی ندارد.');
    const open = await tx.selectFrom('appointments').select('id').where('stage_instance_id', '=', si.id).where('status', 'in', [...UPCOMING, 'checked_in']).executeTakeFirst();
    if (open) throw ValidationError.of('stage_instance_id', 'برای این مرحله نوبت باز دیگری هست؛ آن را جابه‌جا کنید.');
    if (si.window_from && si.window_to && (i.day < si.window_from || i.day > si.window_to)) {
        if (patient) throw ValidationError.of('day', `زمان این ویزیت باید بین ${jalaliLabel(si.window_from)} و ${jalaliLabel(si.window_to)} باشد.`);
        if (!i.override_reason) throw ValidationError.of('day', `پنجره درمانی این مرحله ${jalaliLabel(si.window_from)} تا ${jalaliLabel(si.window_to)} است. برای نوبت خارج از پنجره دلیل بنویسید.`);
        overrides.add('clinical');
    }
    const facts = await loadFacts(tx, inst.id, si.iteration);
    // The clinic's policy may add the advance before treatment visits (decisions/0268).
    const failing = [...stage.prerequisites, ...(await policyPrerequisites(tx, inst, stage))].filter((p) => p.mode === 'block' && !evaluate(p.when, facts));
    if (failing.length) {
        if (patient) throw ValidationError.of('stage_instance_id', `پیش از رزرو این نوبت لازم است: ${failing.map((f) => f.label).join('، ')}. لطفاً با مطب تماس بگیرید.`);
        if (!i.override_reason) throw ValidationError.of('stage_instance_id', `پیش‌نیاز برقرار نیست: ${failing.map((f) => f.label).join('، ')}. برای رزرو، دلیل را بنویسید.`);
        failing.forEach((f) => overrides.add(f.override));
    }
    // «دست‌کم N روز بعد از …» of a treatment plan (decisions/0298): the visit's day, not today, is what the rule is about.
    const earliest = await planEarliestDay(tx, inst.treatment_id);
    if (earliest && i.day < earliest) {
        if (patient) throw ValidationError.of('day', `این نوبت از ${jalaliLabel(earliest)} گرفتنی است.`);
        if (!i.override_reason) throw ValidationError.of('day', `طبق ترتیب طرح درمان، این نوبت از ${jalaliLabel(earliest)} است. برای نوبت زودتر دلیل را بنویسید.`);
        overrides.add('clinical');
    }
}

/**
 * The open stage a booking made without one belongs to (decisions/0295): the header «نوبت» on the patient page,
 * the calendar and the portal booked a free visit, so the stage kept saying «نوبت بدهید», the bundle «نوبت بعدی
 * تعیین نشده» and the booking task stayed open. The patient's first open appointment stage of an active treatment
 * that waits for this visit type and has no open visit is it, but only when it takes the visit as is: inside its
 * window and with its prerequisites met (a rule passed with a reason stays the desk's explicit choice). Result:
 * the input with that stage, or as it was. Reads only.
 */
async function joinWaitingStage(tx: Tx, actor: Actor, i: BookInput, typeCode: string): Promise<BookInput> {
    const clinicId = clinicOfActor(actor);
    const open = await tx
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as p', 'p.id', 's.instance_id')
        .select(['s.id', 's.stage_key', 'p.process_version_id'])
        .where('s.clinic_id', '=', clinicId)
        .where('p.patient_id', '=', i.patient_id)
        .where('p.status', '=', 'active')
        .where('s.status', '=', 'active')
        .where((eb) => eb.not(eb.exists(eb.selectFrom('appointments as a').select('a.id').whereRef('a.stage_instance_id', '=', 's.id').where('a.status', 'in', [...UPCOMING, 'checked_in']))))
        .orderBy('s.id')
        .execute();
    for (const s of open) {
        const stage = stageByKey(await versionGraph(s.process_version_id, tx), s.stage_key);
        if (stage?.kind !== 'appointment' || stage.appointment_type !== typeCode) continue;
        const linked = { ...i, stage_instance_id: s.id };
        if (await takesAsIs(tx, actor, linked, typeCode)) return linked;
    }
    return i;
}

/** The stage accepts this booking with no rule passed (checkStage without a reason). */
async function takesAsIs(tx: Tx, actor: Actor, i: BookInput, typeCode: string): Promise<boolean> {
    const overrides = new Set<string>();
    try {
        await checkStage(tx, actor, { ...i, override_reason: null }, typeCode, overrides);
        return overrides.size === 0;
    } catch (e) {
        if (e instanceof ValidationError) return false;
        throw e;
    }
}

/**
 * A new booking stops while an installment is overdue past the clinic's grace days (bookingLock.ts,
 * decisions/0078): the patient is told what to pay; staff may book with a reason.
 */
async function checkOverdue(tx: Tx, actor: Actor, i: BookInput, type: { id: number; code: string }, overrides: Set<string>): Promise<void> {
    const lock = await bookingLock(tx, clinicOfActor(actor), i.patient_id, type);
    if (lock?.level !== 'block') return;
    if (actor.kind !== 'staff') throw ValidationError.of('start', `${lockMessage(lock)} از «پرداخت برای نوبت» بپردازید.`);
    if (!i.override_reason) throw ValidationError.of('override_reason', `${lockMessage(lock)} برای ثبت با وجود آن، دلیل را بنویسید.`);
    overrides.add('payment');
}

/**
 * The visit's kit against projected stock by its day (decisions/0098): a critical item short stops
 * the booking (the patient is asked to call; staff pass it with a reason), any other shortage comes
 * back as a warning. Result: the warnings.
 */
async function checkStock(tx: Tx, actor: Actor, i: BookInput, typeId: number, overrides: Set<string>, excludeId: number | null): Promise<string[]> {
    const list = await bookingShortages(tx, clinicOfActor(actor), typeId, i.day, excludeId);
    const critical = list.filter((s) => s.critical);
    if (critical.length) {
        if (actor.kind !== 'staff') throw ValidationError.of('start', 'این نوبت فعلاً از اینجا رزرو نمی‌شود؛ لطفاً با مطب تماس بگیرید.');
        if (!i.override_reason) throw ValidationError.of('override_reason', `کالای حیاتی برای این نوبت کم است: ${shortageText(critical)}. برای ثبت با وجود آن، دلیل را بنویسید.`);
        overrides.add('stock');
    }
    return list.filter((s) => !s.critical).length ? [`کمبود انبار تا روز این نوبت: ${shortageText(list.filter((s) => !s.critical))}.`] : [];
}

/**
 * A visit that waits for the lab (decisions/0111, «این ویزیت منتظر کار لابراتوار است» since decisions/0290):
 * while an ORTHO Lab order or a dental lab job of the patient is not back yet, the patient cannot book it
 * online; staff can, with a warning (owner 2026-11-09: warn, do not block). Result: the warnings.
 */
async function checkLab(tx: Tx, actor: Actor, i: BookInput, type: { needs_lab: number }): Promise<string[]> {
    if (!type.needs_lab) return [];
    const [waiting, jobs] = await Promise.all([awaitedOrders(tx, clinicOfActor(actor), i.patient_id), awaitedJobs(tx, clinicOfActor(actor), i.patient_id)]);
    if (!waiting.length && !jobs.length) return [];
    if (actor.kind !== 'staff') throw ValidationError.of('start', 'سفارش لابراتوار شما هنوز به مطب نرسیده است؛ وقتی رسید خبرتان می‌کنیم تا نوبت بگیرید.');
    return [
        ...(waiting.length ? [`سفارش لابراتوار هنوز به مطب نرسیده است: ${awaitedText(waiting)}.`] : []),
        ...(jobs.length ? [`کار لابراتوار هنوز به مطب نرسیده است: ${awaitedJobsText(jobs)}.`] : []),
    ];
}

/** The appointment log's word for who booked it; staff need none. */
const BOOKED_VIA: Record<Actor['kind'], string | null> = { staff: null, patient: 'رزرو آنلاین', ortho_ir: 'رزرو در ارتو' };

/** Place one appointment inside an open transaction (used by booking and rescheduling). */
async function place(tx: Tx, actor: Actor, i: BookInput, extra: { rescheduledFrom?: number | null; excludeId?: number | null; keepConfirmed?: boolean } = {}): Promise<PlaceResult> {
    const clinicId = clinicOfActor(actor);
    if (actor.kind !== 'staff') i = { ...i, override_reason: null, clinician_id: i.clinician_id ?? null, resource_id: null };
    await lockDays(tx, clinicId, [i.day]);
    if (i.idempotency_key) {
        const dup = await tx.selectFrom('appointments').select('id').where('clinic_id', '=', clinicId).where('idempotency_key', '=', i.idempotency_key).executeTakeFirst();
        if (dup) return { id: dup.id, duplicate: true, warnings: [] };
    }
    const patient = await tx.selectFrom('patients').select('id').where('id', '=', i.patient_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw ValidationError.of('patient_id', 'بیمار پیدا نشد.');
    const type = await loadType(clinicId, i.appointment_type_id, tx);
    if (!type.is_active) throw ValidationError.of('appointment_type_id', 'این نوع نوبت غیرفعال است.');
    const overrides = new Set<string>();
    if (!i.stage_instance_id && i.link_stage !== false && !extra.rescheduledFrom) i = await joinWaitingStage(tx, actor, i, type.code);
    if (i.stage_instance_id) await checkStage(tx, actor, i, type.code, overrides);
    if (!extra.rescheduledFrom && !extra.keepConfirmed) await checkOverdue(tx, actor, i, type, overrides);
    const warnings = [...(await checkStock(tx, actor, i, type.id, overrides, extra.excludeId ?? null)), ...(await checkLab(tx, actor, i, type))];
    // A consultation (decisions/0308): its treatment's fee and the documents it needs before booking; a moved visit keeps
    // the fee it was booked with and is not asked for the documents again.
    const consult = extra.rescheduledFrom ? null : await checkConsultBooking(tx, clinicId, i, actor.kind === 'patient', overrides);
    if (consult) warnings.push(...consult.warnings);
    const fee = extra.rescheduledFrom ? await bookedFee(tx, extra.rescheduledFrom) : (consult?.feeOverride ?? null);

    const start = parseHhmm(i.start)!;
    const end = start + type.duration_min;
    const mine = await tx
        .selectFrom('appointments')
        .select(['id', 'starts_at', 'ends_at'])
        .where('clinic_id', '=', clinicId)
        .where('patient_id', '=', i.patient_id)
        .where('day', '=', i.day)
        .where('status', 'in', [...UPCOMING, 'checked_in'])
        .execute();
    if (mine.some((a) => a.id !== extra.excludeId && localMinutes(a.starts_at) < end && start < localMinutes(a.ends_at))) throw ValidationError.of('start', 'بیمار در این ساعت نوبت دیگری دارد.');

    const input = await loadDay(clinicId, type, i.day, { source: actor.kind === 'patient' ? 'patient' : 'staff', excludeId: extra.excludeId ?? null }, tx);
    const candidates: Slot[] = [];
    if (type.needs_clinician && i.clinician_id && !(await takingType(clinicId, type.id, [i.clinician_id], tx)).has(i.clinician_id)) {
        throw ValidationError.of('clinician_id', 'این پزشک این نوع نوبت را انجام نمی‌دهد.');
    }
    const clinicianIds = type.needs_clinician ? (i.clinician_id ? [i.clinician_id] : [...input.clinicians.keys()]) : [null];
    if (type.needs_clinician && !clinicianIds.length) throw ValidationError.of('start', REASON_LABELS.no_hours);
    const resourceIds = type.resource_kind ? (i.resource_id ? [i.resource_id] : input.resources.map((r) => r.id)) : [null];
    if (type.resource_kind && !resourceIds.length) throw ValidationError.of('start', REASON_LABELS.no_resource);
    for (const c of clinicianIds) for (const r of resourceIds) candidates.push({ start, end, clinicianId: c, resourceId: r });

    let chosen: Slot | null = null;
    let reason: ReturnType<typeof checkPlacement> = null;
    for (const s of candidates) {
        const why = checkPlacement(input, s);
        if (!why) {
            chosen = s;
            break;
        }
        if (!reason || (CAPACITY_REASONS.includes(why) && !CAPACITY_REASONS.includes(reason))) reason = why;
    }
    if (!chosen && reason && CAPACITY_REASONS.includes(reason)) {
        // Over a quota: allowed with a reason for roles the clinic lets bypass capacity.
        if (actor.kind !== 'staff') throw ValidationError.of('start', `${REASON_LABELS[reason]}. زمان دیگری را انتخاب کنید.`);
        if (!i.override_reason) throw ValidationError.of('start', `${REASON_LABELS[reason]}. برای ثبت با وجود این محدودیت، دلیل را بنویسید.`);
        chosen = candidates.find((s) => checkPlacement(input, s, { ignoreCapacity: true }) === null) ?? null;
        if (chosen) overrides.add('capacity');
        else reason = candidates.map((s) => checkPlacement(input, s, { ignoreCapacity: true })).find(Boolean) ?? reason;
    }
    if (!chosen) throw ValidationError.of('start', REASON_LABELS[reason ?? 'busy']);
    for (const kind of overrides) {
        if (actor.kind !== 'staff' || !(await canOverride(actor.user, kind as OverrideKind))) throw ValidationError.of('override_reason', 'نقش شما اجازه عبور از این محدودیت را ندارد.');
    }
    const startsAt = zonedInstant(i.day, start);
    // A visit that was already confirmed stays confirmed when the patient moves it.
    const gate = actor.kind !== 'patient' || extra.keepConfirmed ? { status: 'confirmed' as const, payment_due_at: null } : await bookingGate(tx, clinicId, { ...type, fee: fee ?? type.fee }, startsAt);

    const r = await tx
        .insertInto('appointments')
        .values({
            clinic_id: clinicId,
            patient_id: i.patient_id,
            stage_instance_id: i.stage_instance_id ?? null,
            appointment_type_id: type.id,
            fee,
            clinician_id: chosen.clinicianId,
            resource_id: chosen.resourceId,
            day: i.day,
            starts_at: startsAt,
            ends_at: zonedInstant(i.day, end),
            status: gate.status,
            payment_due_at: gate.payment_due_at,
            source: actor.kind,
            rescheduled_from_id: extra.rescheduledFrom ?? null,
            note: i.note ?? null,
            override_reason: overrides.size ? i.override_reason ?? null : null,
            idempotency_key: i.idempotency_key ?? null,
            created_by: actorUserId(actor),
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await logEvent(tx, clinicId, id, null, gate.status, BOOKED_VIA[actor.kind], actorUserId(actor));
    // A consultation visit belongs to the person's lead and moves it to «نوبت گرفت» (decisions/0233).
    await linkConsultVisit(tx, clinicId, id, i.patient_id, type.code, actorUserId(actor));
    if (consult) await askForDocuments(tx, id, consult);
    // The stage's booking task (advance.ts, decisions/0268) is done once its visit is booked.
    if (i.stage_instance_id) await closeTasks(tx, { clinicId, sourceRef: bookingTaskRef(i.stage_instance_id), doneBy: actorUserId(actor) });
    await emit(tx, { clinicId, type: 'appointment.booked', subjectId: id, patientId: i.patient_id, payload: { appointment_type: type.code, day: i.day, stage_instance_id: i.stage_instance_id ?? null }, actorId: actorUserId(actor) });
    if (overrides.size) await audit('appointment.override', { type: 'appointment', id }, { kinds: [...overrides], reason: i.override_reason }, tx);
    return { id, duplicate: false, warnings };
}

/** MariaDB may pick a booking transaction as a deadlock victim under heavy contention; retry a few times. */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await fn();
        } catch (e) {
            const code = (e as { errno?: number }).errno;
            if ((code === 1213 || code === 1205) && attempt < 4) continue;
            if (code === 1062 && (e as Error).message.includes('appointments_idempotency')) throw ValidationError.of('idempotency_key', 'این درخواست قبلاً ثبت شده است.');
            throw e;
        }
    }
}

/** Staff booking: confirmed at once (payment gating applies to the patient portal). */
export async function bookAppointment(user: AuthUser, input: unknown): Promise<PlaceResult> {
    return book(staff(user), input);
}

/** Portal booking. The caller has checked that this person may book for the patient and stage. */
export async function bookAsPatient(actor: Extract<Actor, { kind: 'patient' }>, input: unknown): Promise<PlaceResult> {
    return book(actor, input);
}

async function book(actor: Actor, input: unknown): Promise<PlaceResult> {
    const i = parse(bookSchema, input);
    await ensureDays(clinicOfActor(actor), [i.day]);
    const result = await withRetry(() =>
        transaction(async (tx) => {
            const placed = await place(tx, actor, i);
            if (!placed.duplicate) await queueBookingNotice(tx, placed.id);
            if (!placed.duplicate && actor.kind === 'patient') await tellDeskOfOnlineBooking(tx, placed.id);
            return placed;
        }),
    );
    if (!result.duplicate) await audit('appointment.booked', { type: 'appointment', id: result.id }, { day: i.day, start: i.start, source: actor.kind });
    return result;
}

/** «نوبت آنلاین تازه» to whoever the clinic's rule names (decisions/0104). */
async function tellDeskOfOnlineBooking(tx: Tx, appointmentId: number): Promise<void> {
    const a = await tx
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select(['a.id', 'a.clinic_id', 'a.day', 'a.starts_at', 'a.clinician_id', 'p.first_name', 'p.last_name', 't.name as type'])
        .where('a.id', '=', appointmentId)
        .executeTakeFirstOrThrow();
    const words = { name: `${a.first_name} ${a.last_name}`.trim(), when: visitTimeLabel(a.starts_at), type: a.type };
    await notify({ clinicId: a.clinic_id, event: 'appointment.booked_online', words, doctorStaffId: a.clinician_id, url: `/calendar?day=${a.day}`, key: `appointment:${a.id}` }, tx);
}

const STAFF_MOVES: Status[] = ['confirmed', 'checked_in', 'no_show', 'cancelled_by_clinic', 'cancelled_by_patient'];

/**
 * Reception changes a status: check in, no-show, cancel (by clinic or on the patient's request). Result: the step
 * «برگرداندن» can take back (scheduling/undo.ts), or null when this move is not offered back.
 */
export async function changeStatus(user: AuthUser, id: number, to: string, reason?: string | null): Promise<StatusStep | null> {
    const clinicId = user.clinic!.clinicId;
    if (!STAFF_MOVES.includes(to as Status)) throw ValidationError.of('status', 'وضعیت انتخاب‌شده معتبر نیست.');
    const why = reason?.trim() || null;
    if (to.startsWith('cancelled') && !why) throw ValidationError.of('reason', 'دلیل لغو را بنویسید.');
    return transaction(async (tx) => {
        const a = await lockAppointment(tx, clinicId, id);
        const step = await undoableStep(tx, a, to as Status);
        let checkedInWith: number[] = [];
        if (to === 'no_show' && a.starts_at > new Date()) throw ValidationError.of('status', 'عدم حضور بعد از زمان نوبت ثبت می‌شود.');
        if (to === 'confirmed' && a.status === 'pending_payment') {
            // Confirming an unpaid visit passes the payment rule: a reason and a role the clinic allows.
            if (!why) throw ValidationError.of('reason', 'برای قطعی کردن نوبت بدون پرداخت، دلیل را بنویسید.');
            if (!(await canOverride(user, 'payment'))) throw ValidationError.of('reason', 'نقش شما اجازه قطعی کردن نوبت بدون پرداخت را ندارد.');
        }
        // A consultee comes with the documents the consultation needs (decisions/0136).
        if (to === 'checked_in') await assertConsulteeDocs(user, tx, a.patient_id, why);
        await setStatus(tx, a, to as Status, why, user.id);
        // The visit is the patient's presence in the clinic; it opens and closes with the appointment (decisions/0049).
        if (to === 'checked_in') await openForAppointment(tx, a, user.id);
        if (to === 'checked_in') checkedInWith = await checkInSameDay(tx, user, a);
        if (to.startsWith('cancelled') && a.status === 'checked_in') await closeForAppointment(tx, a.id, 'cancelled', why, user.id);
        if (to.startsWith('cancelled')) await onPatientCancel(tx, a, user.id);
        if (to.startsWith('cancelled') || to === 'no_show') await releaseConsultVisit(tx, a, to === 'no_show' ? 'به نوبت مشاوره نیامد.' : `نوبت مشاوره لغو شد: ${why}`, user.id);
        if (to === 'cancelled_by_clinic') await queueVisitNotice(tx, a.id, 'cancelled');
        if (to === 'no_show') {
            await tellOfMissedVisit(tx, a);
            const p = await policy(clinicId, 'no_show.action', {}, tx);
            // One follow-up per missed visit, however many times the status is saved (decisions/0260).
            if (p.action === 'task') await createTask({ clinicId, patientId: a.patient_id, role: 'reception', source: 'scheduling', sourceRef: `appt:${a.id}:no_show`, title: 'پیگیری عدم حضور بیمار', body: `نوبت ${jalaliLabel(a.day)} ساعت ${hhmm(localMinutes(a.starts_at))}`, createdBy: user.id }, tx);
        }
        await audit('appointment.status', { type: 'appointment', id }, { from: a.status, to, reason: why }, tx);
        return step && { ...step, with: checkedInWith };
    });
}

/**
 * One check-in per patient per day (decisions/0299): the patient is in the clinic, so their other confirmed visits of
 * the same day at this clinic (another doctor's, another treatment's) are checked in with the first one. Scenario 3 of
 * e2e/BASELINE.md had the desk tap «پذیرش شد» once per visit for one person standing at the desk.
 * Called in changeStatus's transaction after the first visit's check-in (its document rule already passed).
 * Side effects: per visit its status, its clinical visit opened and audit `appointment.status` (`with` the first).
 * Result: the ids checked in with the first, so «برگرداندن» takes them back together.
 */
async function checkInSameDay(tx: Tx, user: AuthUser, first: { id: number; clinic_id: number; patient_id: number; day: string | Date }): Promise<number[]> {
    const others = await tx
        .selectFrom('appointments')
        .select('id')
        .where('clinic_id', '=', first.clinic_id)
        .where('patient_id', '=', first.patient_id)
        .where('day', '=', first.day as never)
        .where('status', '=', 'confirmed')
        .where('id', '!=', first.id)
        .execute();
    for (const o of others) {
        const a = await lockAppointment(tx, first.clinic_id, o.id);
        await setStatus(tx, a, 'checked_in', null, user.id);
        await openForAppointment(tx, a, user.id);
        await audit('appointment.status', { type: 'appointment', id: a.id }, { from: 'confirmed', to: 'checked_in', with: first.id }, tx);
    }
    return others.map((o) => o.id);
}

/**
 * The visit happened. When it belongs to a treatment stage, the stage completes in the same
 * transaction with the clinician's outcome, which opens the next stage and its visit window.
 */
export async function completeVisit(user: AuthUser, id: number, input: { outcome?: string | null; reason?: string | null } = {}): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const a = await lockAppointment(tx, clinicId, id);
        // The fee is owed once the visit happened; money paid before it was a credit until now (decisions/0073).
        // setStatus charges it on every move to «انجام‌شده» (decisions/0303).
        await setStatus(tx, a, 'completed', null, user.id);
        // A clinic that skips «پذیرش شد» still gets the visit on record (decisions/0049).
        await openForAppointment(tx, a, user.id);
        await closeForAppointment(tx, a.id, 'done', null, user.id);
        if (a.stage_instance_id) {
            const si = await tx.selectFrom('stage_instances').select(['status', 'instance_id', 'stage_key']).where('id', '=', a.stage_instance_id).executeTakeFirst();
            if (si?.status === 'active') {
                // A session written for this stage waits for the doctor's signature, which records the outcome (decisions/0061).
                if (await stageAwaitsSignature(tx, a.stage_instance_id)) throw ValidationError.of('outcome', 'این ویزیت جلسهٔ بالینی دارد؛ نتیجهٔ مرحله با تأیید و بستن جلسه ثبت می‌شود.');
                let outcome = input.outcome ?? null;
                if (!outcome) {
                    const inst = await tx.selectFrom('process_instances').select('process_version_id').where('id', '=', si.instance_id).executeTakeFirstOrThrow();
                    const stage = stageByKey(await versionGraph(inst.process_version_id, tx), si.stage_key);
                    if (stage && stage.outcomes.length === 1) outcome = stage.outcomes[0].key;
                    else throw ValidationError.of('outcome', 'نتیجه این ویزیت را انتخاب کنید.');
                }
                await completeStage(user, a.stage_instance_id, outcome, { reason: input.reason, conn: tx });
                // A patient who left before this was recorded left the doctor a task (decisions/0056); it is done now.
                await closeUnsignedTasks(tx, a.stage_instance_id, user.id);
            }
        }
        await audit('appointment.completed', { type: 'appointment', id }, null, tx);
    });
}

const moveSchema = z.object({
    day: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    start: z.string().refine((v) => parseHhmm(v) !== null, 'ساعت معتبر نیست.'),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
    resource_id: z.coerce.number().int().positive().nullable().optional(),
    reason: z.string().trim().max(300).nullable().optional(),
    override_reason: z.string().trim().max(300).nullable().optional(),
});

/** Staff move an appointment: the old one is cancelled and a new one is placed, both days locked in order. */
export async function rescheduleAppointment(user: AuthUser, id: number, input: unknown): Promise<number> {
    return move(staff(user), id, parse(moveSchema, input));
}

/**
 * Portal move. `guard` runs on the locked appointment (the clinic's cancel.patient rule); the
 * caller has checked that this person may book for the patient.
 */
export async function moveAsPatient(actor: Extract<Actor, { kind: 'patient' }>, id: number, input: unknown, guard: (a: { id: number; starts_at: Date; appointment_type_id: number }, tx: Tx) => Promise<void>): Promise<number> {
    const m = parse(moveSchema, input);
    return move(actor, id, { day: m.day, start: m.start, reason: 'جابه‌جایی توسط بیمار' }, guard);
}

async function move(actor: Actor, id: number, m: z.infer<typeof moveSchema>, guard?: Parameters<typeof moveAsPatient>[3]): Promise<number> {
    await ensureDays(clinicOfActor(actor), [m.day]);
    return withRetry(() => transaction((tx) => moveIn(tx, actor, id, m, guard)));
}

/** Move one appointment inside an open transaction: the old one is cancelled, the new one placed with its money. */
async function moveIn(tx: Tx, actor: Actor, id: number, m: z.infer<typeof moveSchema>, guard?: Parameters<typeof moveAsPatient>[3]): Promise<number> {
    const clinicId = clinicOfActor(actor);
    const before = await tx.selectFrom('appointments').select(['day']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!before) throw new HttpError(404);
    await lockDays(tx, clinicId, [before.day, m.day]);
    const a = await tx.selectFrom('appointments').selectAll().where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (!UPCOMING.includes(a.status as Status)) throw ValidationError.of('day', 'فقط نوبت‌های آینده جابه‌جا می‌شوند.');
    if (guard) await guard(a, tx);
    await setStatus(tx, a, actor.kind === 'staff' ? 'cancelled_by_clinic' : 'cancelled_by_patient', m.reason || 'جابه‌جایی نوبت', actorUserId(actor));
    const placed = await place(
        tx,
        actor,
        { patient_id: a.patient_id, appointment_type_id: a.appointment_type_id, day: m.day, start: m.start, clinician_id: m.clinician_id ?? a.clinician_id, resource_id: m.resource_id ?? null, stage_instance_id: a.stage_instance_id, note: a.note, override_reason: m.override_reason ?? null },
        { rescheduledFrom: a.id, excludeId: a.id, keepConfirmed: a.status === 'confirmed' },
    );
    // Money paid for the old visit follows it; a paid visit stays confirmed.
    await carryPayments(tx, a, placed.id, actorUserId(actor));
    // The clinic tells the patient where the visit went; a patient who moved it gets the usual booking notice.
    // Another app's patient hears from that app, which made the move (decisions/0309).
    if (actor.kind === 'staff') await queueVisitNotice(tx, placed.id, 'moved');
    else if (actor.kind === 'patient') await queueBookingNotice(tx, placed.id);
    await audit('appointment.rescheduled', { type: 'appointment', id }, { to: placed.id, day: m.day, start: m.start, source: actor.kind }, tx);
    return placed.id;
}

/**
 * Another app books its patient (Ortho.ir, decisions/0309), inside the caller's transaction, through the same
 * placement as every booking: day lock, clashes, hours, chairs, quotas, never past a rule. The caller has run
 * ensureDays for `i.day`. Confirmed at once; no booking notice (that app tells its patient). The lead's
 * «نوبت گرفت» follows from the booking itself (linkConsultVisit), as for any consultation visit.
 * Errors: ValidationError when the time cannot be taken (the caller turns it into a task for reception).
 * Side effects: as any booking (log, lead link, `appointment.booked` event), audit `appointment.booked`.
 */
export async function placeFromOutside(tx: Tx, actor: OutsideActor, i: BookInput): Promise<PlaceResult> {
    const placed = await place(tx, actor, i);
    if (!placed.duplicate) await audit('appointment.booked', { type: 'appointment', id: placed.id }, { day: i.day, start: i.start, source: actor.kind }, tx);
    return placed;
}

/**
 * Another app moved its patient's visit: move the clinic appointment `id` inside the caller's transaction (the caller
 * has run ensureDays for `m.day`). Result: the new appointment's id. Errors: 404, ValidationError when the new time
 * cannot be taken (the old appointment stays, as the caller's transaction rolls back).
 * Side effects: as a move (old one cancelled by the patient, money carried), audit `appointment.rescheduled`.
 */
export async function moveFromOutside(tx: Tx, actor: OutsideActor, id: number, m: { day: IsoDate; start: string; clinician_id: number | null; reason: string }): Promise<number> {
    return moveIn(tx, actor, id, m);
}

/**
 * Another app's patient cancelled there: the upcoming clinic appointment `id` is cancelled by the patient and its lead
 * released (releaseConsultVisit). That app decides its deposit's fate (refund or keep), so no finance task is raised
 * here (decisions/0309). A visit no longer upcoming is left as it is.
 * Side effects: the status log, audit `appointment.status`.
 */
export async function cancelFromOutside(tx: Tx, actor: OutsideActor, id: number, reason: string): Promise<void> {
    const a = await lockAppointment(tx, actor.clinicId, id);
    if (!UPCOMING.includes(a.status as Status)) return;
    await setStatus(tx, a, 'cancelled_by_patient', reason, null);
    await releaseConsultVisit(tx, a, `نوبت مشاوره ${reason}.`, null);
    await audit('appointment.status', { type: 'appointment', id }, { from: a.status, to: 'cancelled_by_patient', source: actor.kind }, tx);
}

/** Portal cancel. `guard` runs on the locked appointment (the clinic's cancel.patient rule). */
export async function cancelAsPatient(actor: Extract<Actor, { kind: 'patient' }>, id: number, guard: (a: { id: number; starts_at: Date; appointment_type_id: number }, tx: Tx) => Promise<void>): Promise<void> {
    await transaction(async (tx) => {
        const a = await lockAppointment(tx, actor.clinicId, id);
        if (!UPCOMING.includes(a.status as Status)) throw ValidationError.of('status', 'این نوبت قابل لغو نیست.');
        await guard(a, tx);
        await setStatus(tx, a, 'cancelled_by_patient', 'لغو توسط بیمار در صفحهٔ بیمار', null);
        await onPatientCancel(tx, a, null);
        await releaseConsultVisit(tx, a, 'نوبت مشاوره را بیمار در صفحهٔ بیمار لغو کرد.', null);
        await audit('appointment.status', { type: 'appointment', id }, { from: a.status, to: 'cancelled_by_patient', source: 'patient' }, tx);
    });
}

/** Expire unconfirmed holds and unpaid bookings past their deadline. Run by the scheduler. */
export async function expireBookings(now = new Date()): Promise<number> {
    const due = await db()
        .selectFrom('appointments')
        .select(['id', 'clinic_id'])
        .where((eb) => eb.or([eb.and([eb('status', '=', 'held'), eb('hold_expires_at', '<=', now)]), eb.and([eb('status', '=', 'pending_payment'), eb('payment_due_at', '<=', now)])]))
        .limit(200)
        .execute();
    let n = 0;
    for (const d of due) {
        await transaction(async (tx) => {
            const a = await lockAppointment(tx, d.clinic_id, d.id);
            if (a.status !== 'held' && a.status !== 'pending_payment') return;
            await setStatus(tx, a, 'expired', a.status === 'held' ? 'پایان زمان نگه‌داشتن' : 'پایان مهلت پرداخت', null);
            if (a.status === 'pending_payment') await queueVisitNotice(tx, a.id, 'expired');
            n++;
        });
    }
    return n;
}

/** Next free times for a type, for the booking form's suggestions (first `limit` across the range). */
export async function suggest(clinicId: number, typeId: number, from: IsoDate, days: number, opts: { clinicianId?: number | null; limit?: number } = {}) {
    const type = await loadType(clinicId, typeId);
    const out: Array<{ day: IsoDate; start: string; clinician_id: number | null }> = [];
    const today = localDate();
    for (let i = 0; i < days && out.length < (opts.limit ?? 12); i++) {
        const day = new Date(zonedInstant(from < today ? today : from, 12 * 60).getTime() + i * 86400_000);
        const iso = localDate(day);
        const r = daySlots(await loadDay(clinicId, type, iso, { source: 'staff', clinicianId: opts.clinicianId ?? null }));
        for (const s of r.slots.slice(0, 4)) out.push({ day: iso, start: hhmm(s.start), clinician_id: s.clinicianId });
    }
    return out.slice(0, opts.limit ?? 12);
}

/** Cancel the upcoming appointments of a process instance (treatment stopped), each with its event. */
export async function cancelInstanceAppointments(tx: Tx, clinicId: number, instanceIds: number[], reason: string, actor: number | null): Promise<void> {
    if (!instanceIds.length) return;
    const rows = await tx
        .selectFrom('appointments as a')
        .innerJoin('stage_instances as s', 's.id', 'a.stage_instance_id')
        .select(['a.id', 'a.clinic_id', 'a.status'])
        .where('a.clinic_id', '=', clinicId)
        .where('s.instance_id', 'in', instanceIds)
        .where('a.status', 'in', UPCOMING)
        .forUpdate()
        .execute();
    for (const a of rows) await setStatus(tx, a, 'cancelled_by_clinic', reason, actor);
}
