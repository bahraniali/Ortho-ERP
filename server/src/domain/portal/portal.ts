/**
 * The patient portal. A person signs in with the mobile on a patient's record (the patient) or
 * on a guardian's (a parent); they see and book for those patients only. A visit a patient
 * books online is a treatment stage the clinic opened, of a type marked self-bookable.
 */
import { db, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { faNum } from '../../lib/text.js';
import { addDays, hhmm, isIsoDate, jalaliLabel, localDate, localMinutes, type IsoDate } from '../../lib/time.js';
import { listDocuments } from '../patients/documents.js';
import { balance } from '../payments/gate.js';
import { patientPayments } from '../payments/payments.js';
import { policy } from '../policies/policies.js';
import { availability } from '../scheduling/availability.js';
import { bookAsPatient, cancelAsPatient, moveAsPatient } from '../scheduling/booking.js';
import { stagesToBook } from '../scheduling/calendar.js';
import { STATUSES, UPCOMING, type Status } from '../scheduling/types.js';
import { joinWaitlistAsPatient, removeFromWaitlist, waitlistEntries } from '../scheduling/waitlist.js';

/** Who is signed in to the portal: the clinic and the mobile, and the patients that mobile may act for. */
export interface PortalIdentity {
    clinicId: number;
    mobile: string;
    /**
     * Set when the patient app acts (decisions/0025): the one patient attached to that app account,
     * with full rights for themselves, whatever mobiles their record and guardians carry.
     */
    appPatientId?: number;
    /**
     * With `appPatientId`, when a guardian in the app acts for a child (decisions/0033): the rights
     * the guardian row gives, as in the web portal. Absent = the attached patient, with full rights.
     */
    appRights?: { relation: string; can_book: boolean; can_pay: boolean };
}

export interface PortalPerson {
    patient_id: number;
    name: string;
    relation: string;
    can_book: boolean;
    can_pay: boolean;
}

/** Active clinics where this mobile belongs to a patient or a guardian. */
export async function portalClinics(mobile: string): Promise<Array<{ id: number; name: string }>> {
    const viaPatient = db().selectFrom('patients').select('clinic_id').where('mobile', '=', mobile);
    const viaGuardian = db().selectFrom('guardians').select('clinic_id').where('mobile', '=', mobile);
    return db()
        .selectFrom('clinics')
        .select(['id', 'name'])
        .where('is_active', '=', 1)
        .where((eb) => eb.or([eb('id', 'in', viaPatient), eb('id', 'in', viaGuardian)]))
        .orderBy('name')
        .execute();
}

/**
 * The patients this person may act for at the clinic, with their rights: in the app, the one patient
 * acted for (decisions/0025, 0033); in the web portal, the patients whose record carries the mobile
 * (full rights) and those whose guardian row does (the guardian's rights).
 */
export async function portalPeople(who: PortalIdentity): Promise<PortalPerson[]> {
    if (who.appPatientId) {
        const p = await db().selectFrom('patients').select(['id', 'first_name', 'last_name']).where('id', '=', who.appPatientId).where('clinic_id', '=', who.clinicId).executeTakeFirst();
        const rights = who.appRights ?? { relation: 'خودم', can_book: true, can_pay: true };
        return p ? [{ patient_id: p.id, name: `${p.first_name} ${p.last_name}`, ...rights }] : [];
    }
    const [own, wards] = await Promise.all([
        db().selectFrom('patients').select(['id', 'first_name', 'last_name']).where('clinic_id', '=', who.clinicId).where('mobile', '=', who.mobile).orderBy('id').execute(),
        db()
            .selectFrom('guardians as g')
            .innerJoin('patients as p', 'p.id', 'g.patient_id')
            .select(['p.id', 'p.first_name', 'p.last_name', 'g.relation', 'g.can_book', 'g.can_pay'])
            .where('g.clinic_id', '=', who.clinicId)
            .where('g.mobile', '=', who.mobile)
            .orderBy('p.id')
            .execute(),
    ]);
    const out = new Map<number, PortalPerson>();
    for (const p of own) out.set(p.id, { patient_id: p.id, name: `${p.first_name} ${p.last_name}`, relation: 'خودم', can_book: true, can_pay: true });
    for (const w of wards) {
        const had = out.get(w.id);
        out.set(w.id, { patient_id: w.id, name: `${w.first_name} ${w.last_name}`, relation: had?.relation ?? (w.relation || 'ولی'), can_book: !!had?.can_book || !!w.can_book, can_pay: !!had?.can_pay || !!w.can_pay });
    }
    return [...out.values()];
}

/**
 * Everyone an app account may act for at this clinic (decisions/0033): first the patient the clinic
 * attached the account to (full rights, decisions/0025), then, as in the web portal, the patients
 * whose record or guardian row carries the account's mobile, with the guardian's rights. The lab
 * vouches for the mobile: it is the account's, proven by its sign-in.
 */
export async function appPeople(clinicId: number, mobile: string, attachedPatientId: number): Promise<Array<PortalPerson & { attached: boolean }>> {
    const [attached] = await portalPeople({ clinicId, mobile, appPatientId: attachedPatientId });
    const others = mobile ? await portalPeople({ clinicId, mobile }) : [];
    return [...(attached ? [{ ...attached, attached: true }] : []), ...others.filter((p) => p.patient_id !== attachedPatientId).map((p) => ({ ...p, attached: false }))];
}

/** The patient, if this person may act for them; otherwise 404 (nothing about other patients leaks). */
export async function requirePerson(who: PortalIdentity, patientId: number, need: 'view' | 'book' | 'pay' = 'view'): Promise<PortalPerson> {
    const p = (await portalPeople(who)).find((x) => x.patient_id === patientId);
    if (!p) throw new HttpError(404);
    if (need === 'book' && !p.can_book) throw new HttpError(403, 'اجازه رزرو برای این بیمار به شما داده نشده است.');
    if (need === 'pay' && !p.can_pay) throw new HttpError(403, 'اجازه پرداخت برای این بیمار به شما داده نشده است.');
    return p;
}

async function appointmentOf(who: PortalIdentity, appointmentId: number, need: 'view' | 'book' | 'pay') {
    const a = await db().selectFrom('appointments').select(['id', 'patient_id']).where('id', '=', appointmentId).where('clinic_id', '=', who.clinicId).executeTakeFirst();
    if (!a) throw new HttpError(404);
    await requirePerson(who, a.patient_id, need);
    return a;
}

/** The clinic's rule for patients changing a visit: until some hours before it, a limited number of moves. */
async function changeRule(clinicId: number, a: { starts_at: Date; appointment_type_id: number }, now = new Date()) {
    const rule = await policy(clinicId, 'cancel.patient', { appointmentTypeId: a.appointment_type_id });
    const open = rule.mode === 'until' && a.starts_at.getTime() - now.getTime() >= rule.hours * 3600_000;
    return { rule, open };
}

async function movesSoFar(tx: Tx, appointmentId: number): Promise<number> {
    let n = 0;
    let id: number | null = appointmentId;
    while (id && n < 25) {
        const row: { rescheduled_from_id: number | null; source: string } | undefined = await tx.selectFrom('appointments').select(['rescheduled_from_id', 'source']).where('id', '=', id).executeTakeFirst();
        if (!row?.rescheduled_from_id) break;
        if (row.source === 'patient') n++;
        id = row.rescheduled_from_id;
    }
    return n;
}

const closedMessage = (rule: { mode: string; hours: number }) =>
    rule.mode === 'off' ? 'تغییر این نوبت فقط از طریق پذیرش مطب ممکن است.' : `تا ${faNum(rule.hours)} ساعت مانده به نوبت می‌توانید آن را تغییر دهید؛ اکنون با پذیرش مطب تماس بگیرید.`;

export async function portalHome(who: PortalIdentity) {
    const people = await portalPeople(who);
    const ids = people.map((p) => p.patient_id);
    if (!ids.length) return { people: [], appointments: [], to_book: [], documents: {}, payments: {}, waitlist: [] };
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .leftJoin('staff as s', 's.id', 'a.clinician_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .select(['a.id', 'a.patient_id', 'a.day', 'a.starts_at', 'a.status', 'a.payment_due_at', 'a.appointment_type_id', 't.name as type_name', 't.fee', 'u.name as clinician'])
        .where('a.clinic_id', '=', who.clinicId)
        .where('a.patient_id', 'in', ids)
        .where((eb) => eb.or([eb('a.status', 'in', [...UPCOMING, 'checked_in']), eb('a.starts_at', '>=', new Date(Date.now() - 90 * 86400_000))]))
        .orderBy('a.starts_at')
        .limit(200)
        .execute();
    const appointments = [];
    for (const a of rows) {
        const upcoming = UPCOMING.includes(a.status as Status);
        const change = upcoming ? await changeRule(who.clinicId, a) : null;
        const b = a.status === 'pending_payment' ? await balance(db(), a.id) : null;
        appointments.push({
            id: a.id,
            patient_id: a.patient_id,
            day: a.day,
            start: hhmm(localMinutes(a.starts_at)),
            status: a.status,
            status_label: STATUSES[a.status as Status] ?? a.status,
            type: a.type_name,
            clinician: a.clinician,
            upcoming,
            can_change: !!change?.open,
            change_note: change && !change.open ? closedMessage(change.rule) : null,
            payment: b ? { due: b.due, submitted: b.submitted, due_at: a.payment_due_at } : null,
        });
    }
    const toBook = (await stagesToBook(who.clinicId, 50, { patientIds: ids })).map((s) => ({ ...s, patient: { id: s.patient.id, name: s.patient.name } }));
    const documents: Record<number, Awaited<ReturnType<typeof listDocuments>>> = {};
    const payments: Record<number, Awaited<ReturnType<typeof patientPayments>>> = {};
    for (const id of ids) {
        documents[id] = await listDocuments(who.clinicId, id, { forPatient: true });
        payments[id] = await patientPayments(who.clinicId, id);
    }
    const waitlist = (await waitlistEntries(who.clinicId, { patientIds: ids })).map((e) => ({ id: e.id, patient_id: e.patient.id, type: e.type, range: e.range.label, status_label: e.status_label, earlier_than_visit: e.earlier_than_visit, stage_instance_id: e.stage_instance_id, offer: e.offer }));
    return { people, appointments, to_book: toBook, documents, payments, waitlist };
}

/** An open stage this person may book online, with its type and the days allowed. */
async function bookableStage(who: PortalIdentity, stageInstanceId: number) {
    const stages = await stagesToBook(who.clinicId, 500, { patientIds: (await portalPeople(who)).map((p) => p.patient_id) });
    const s = stages.find((x) => x.stage_instance_id === stageInstanceId);
    if (!s) throw new HttpError(404);
    await requirePerson(who, s.patient.id, 'book');
    if (!s.self_bookable || !s.type_id) throw ValidationError.of('stage_instance_id', 'این نوبت را باید پذیرش مطب ثبت کند.');
    const horizon = await policy(who.clinicId, 'booking.horizon_days', { appointmentTypeId: s.type_id });
    const today = localDate();
    const from = s.window?.from && s.window.from > today ? s.window.from : today;
    const lastByHorizon = addDays(today, horizon);
    const to = s.window?.to && s.window.to < lastByHorizon ? s.window.to : lastByHorizon;
    return { stage: s, from: from as IsoDate, to: to as IsoDate };
}

/** Free times for one bookable stage, two weeks at a time from `start`. */
export async function portalSlots(who: PortalIdentity, stageInstanceId: number, start?: string) {
    const { stage, from, to } = await bookableStage(who, stageInstanceId);
    const first = start && isIsoDate(start) && start > from ? start : from;
    const last = addDays(first, 13) < to ? addDays(first, 13) : to;
    const days = first > to ? [] : await availability(who.clinicId, stage.type_id!, first, last, { source: 'patient' });
    return {
        stage: { id: stage.stage_instance_id, label: stage.label, type: stage.type_name, fee: stage.fee, patient: stage.patient.name, window: stage.window },
        range: { from, to },
        next: last < to ? addDays(last, 1) : null,
        days: days.filter((d) => d.slots.length).map((d) => ({ day: d.day, label: jalaliLabel(d.day), times: [...new Set(d.slots.map((x) => hhmm(x.start)))] })),
    };
}

/**
 * What `portalBook` checks before it places a visit, without placing it: the stage is this person's to book
 * online and the day is inside its window and the clinic's horizon. Result: the patient and the visit type.
 * Also used by a mirror to check a booking request before queueing it (decisions/0365). Errors: 404, 403, 422.
 */
export async function portalBookable(who: PortalIdentity, input: { stage_instance_id: number; day: string }): Promise<{ patientId: number; typeId: number }> {
    const { stage, from, to } = await bookableStage(who, Number(input.stage_instance_id));
    if (!isIsoDate(input.day) || input.day < from || input.day > to) throw ValidationError.of('day', 'این روز برای رزرو آنلاین باز نیست.');
    return { patientId: stage.patient.id, typeId: stage.type_id! };
}

export async function portalBook(who: PortalIdentity, input: { stage_instance_id: number; day: string; start: string; idempotency_key?: string | null }) {
    const { patientId, typeId } = await portalBookable(who, input);
    return bookAsPatient(
        { kind: 'patient', clinicId: who.clinicId, mobile: who.mobile },
        { patient_id: patientId, appointment_type_id: typeId, stage_instance_id: Number(input.stage_instance_id), day: input.day, start: input.start, idempotency_key: input.idempotency_key ?? null },
    );
}

export async function portalCancel(who: PortalIdentity, appointmentId: number): Promise<void> {
    await appointmentOf(who, appointmentId, 'book');
    await cancelAsPatient({ kind: 'patient', clinicId: who.clinicId, mobile: who.mobile }, appointmentId, async (a) => {
        const { rule, open } = await changeRule(who.clinicId, a);
        if (!open) throw ValidationError.of('status', closedMessage(rule));
    });
}

/** Free times to move a visit to: the same stage's rules, or the type's horizon for a visit without a stage. */
export async function portalMoveSlots(who: PortalIdentity, appointmentId: number, start?: string) {
    await appointmentOf(who, appointmentId, 'book');
    const a = await db().selectFrom('appointments').select(['stage_instance_id', 'appointment_type_id', 'patient_id']).where('id', '=', appointmentId).executeTakeFirstOrThrow();
    const type = await db().selectFrom('appointment_types').select(['name', 'fee', 'self_bookable']).where('id', '=', a.appointment_type_id).executeTakeFirstOrThrow();
    if (!type.self_bookable) throw ValidationError.of('day', 'جابه‌جایی این نوبت فقط از طریق پذیرش مطب ممکن است.');
    const si = a.stage_instance_id ? await db().selectFrom('stage_instances').select(['window_from', 'window_to']).where('id', '=', a.stage_instance_id).executeTakeFirst() : undefined;
    const horizon = await policy(who.clinicId, 'booking.horizon_days', { appointmentTypeId: a.appointment_type_id });
    const today = localDate();
    const from = si?.window_from && si.window_from > today ? si.window_from : today;
    const lastByHorizon = addDays(today, horizon);
    const to = si?.window_to && si.window_to < lastByHorizon ? si.window_to : lastByHorizon;
    const first = start && isIsoDate(start) && start > from ? start : from;
    const last = addDays(first, 13) < to ? addDays(first, 13) : to;
    const days = first > to ? [] : await availability(who.clinicId, a.appointment_type_id, first, last, { source: 'patient', excludeId: appointmentId });
    return {
        stage: { id: appointmentId, label: 'جابه‌جایی نوبت', type: type.name, fee: type.fee, patient: (await requirePerson(who, a.patient_id)).name, window: si?.window_from ? { from: si.window_from, to: si.window_to } : null },
        range: { from, to },
        next: last < to ? addDays(last, 1) : null,
        days: days.filter((d) => d.slots.length).map((d) => ({ day: d.day, label: jalaliLabel(d.day), times: [...new Set(d.slots.map((x) => hhmm(x.start)))] })),
    };
}

export async function portalMove(who: PortalIdentity, appointmentId: number, input: { day: string; start: string }): Promise<number> {
    await appointmentOf(who, appointmentId, 'book');
    const type = await db().selectFrom('appointments as a').innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id').select(['t.self_bookable']).where('a.id', '=', appointmentId).executeTakeFirstOrThrow();
    if (!type.self_bookable) throw ValidationError.of('day', 'جابه‌جایی این نوبت فقط از طریق پذیرش مطب ممکن است.');
    return moveAsPatient({ kind: 'patient', clinicId: who.clinicId, mobile: who.mobile }, appointmentId, input, async (a, tx) => {
        const { rule, open } = await changeRule(who.clinicId, a);
        if (!open) throw ValidationError.of('day', closedMessage(rule));
        if ((await movesSoFar(tx, a.id)) >= rule.max_reschedules) throw ValidationError.of('day', `این نوبت ${faNum(rule.max_reschedules)} بار جابه‌جا شده است؛ برای تغییر دوباره با پذیرش تماس بگیرید.`);
    });
}

/**
 * Join the waitlist from the portal, for an earlier time than a visit already held
 * (`appointment_id`) or for a stage still to book (`stage_instance_id`). The range runs from today
 * to the day before the held visit, or over the days the stage may be booked. Throws ValidationError when the
 * type is booked only by reception. Audited (waitlist.added).
 */
export async function portalJoinWaitlist(who: PortalIdentity, input: { appointment_id?: number | null; stage_instance_id?: number | null }): Promise<number> {
    if (input.appointment_id) {
        await appointmentOf(who, input.appointment_id, 'book');
        const a = await db().selectFrom('appointments as a').innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id').select(['a.id', 'a.patient_id', 'a.day', 'a.status', 'a.appointment_type_id', 'a.stage_instance_id', 't.self_bookable']).where('a.id', '=', input.appointment_id).executeTakeFirstOrThrow();
        if (!a.self_bookable) throw ValidationError.of('waitlist', 'برای نوبت زودتر با پذیرش مطب تماس بگیرید.');
        return joinWaitlistAsPatient(who.clinicId, { patient_id: a.patient_id, appointment_type_id: a.appointment_type_id, stage_instance_id: a.stage_instance_id, replaces_appointment_id: a.id, earliest_day: localDate(), latest_day: addDays(a.day, -1) });
    }
    const { stage, from, to } = await bookableStage(who, Number(input.stage_instance_id));
    return joinWaitlistAsPatient(who.clinicId, { patient_id: stage.patient.id, appointment_type_id: stage.type_id!, stage_instance_id: stage.stage_instance_id, earliest_day: from, latest_day: to });
}

/** Leave the waitlist from the portal. 404 for an entry of someone this person may not book for. */
export async function portalLeaveWaitlist(who: PortalIdentity, entryId: number): Promise<void> {
    const e = await db().selectFrom('waitlist_entries').select('patient_id').where('id', '=', entryId).where('clinic_id', '=', who.clinicId).executeTakeFirst();
    if (!e) throw new HttpError(404);
    await requirePerson(who, e.patient_id, 'book');
    await removeFromWaitlist(who.clinicId, entryId, null);
}

export { appointmentOf };
