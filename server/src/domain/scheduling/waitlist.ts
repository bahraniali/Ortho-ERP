/**
 * The waitlist (roadmap phase 1.5, decisions/0009): patients who want a visit, or an earlier one,
 * and the freed times offered to them one at a time.
 *
 * Responsible for: entries added by reception or by the patient in the portal; turning each
 * cancelled or expired visit (a waitlist_openings row, written by setStatus) into an offer to the
 * next matching entry, as the clinic's waitlist.strategy says; and the patient's answer from the
 * signed offer link.
 *
 * Rules it guarantees:
 * - an opening has at most one open offer at a time, and is never offered twice to one entry;
 * - an offer stands for the policy's offer_hours, never past an hour before the visit; when it
 *   lapses or is declined, the next tick offers the time to the next entry;
 * - accepting books through the normal booking path (patient rules, payment gate, day locks), so
 *   a time someone else took meanwhile is refused, never double-booked; an entry that holds a
 *   later visit gets that visit moved instead of a second one;
 * - mode 'manual' or 'off' sends no offers: reception books from the list by hand.
 *
 * Never: show the waitlisted patient who gave the time up, or offer a time the patient could not
 * book themselves (the patient's lead time applies).
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { linkSignatureValid, signLink } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { hhmm, isIsoDate, jalaliLabel, localDate, localMinutes, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { patientLink } from '../portal/patientLinks.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { queueOfferNotice } from '../messaging/notices.js';
import { recipientOf, visitTimeLabel } from '../messaging/visitText.js';
import { policy } from '../policies/policies.js';
import { loadDay, loadType } from './availability.js';
import { bookAsPatient, moveAsPatient } from './booking.js';
import { checkPlacement } from './slots.js';
import { UPCOMING, type Status } from './types.js';

export const ENTRY_STATUSES = { waiting: 'در انتظار', offered: 'پیشنهاد فرستاده شد', booked: 'نوبت گرفت', removed: 'حذف شد' } as const;
export const PRIORITIES = { 0: 'عادی', 1: 'زود', 2: 'فوری' } as const;

/** An offer must leave the patient this long before the visit to come. */
const LAST_OFFER_BEFORE_MS = 3600_000;
/** An offer shorter than this is not worth sending. */
const SHORTEST_OFFER_MS = 15 * 60_000;
const BATCH = 50;

const entrySchema = z.object({
    patient_id: z.coerce.number().int().positive(),
    appointment_type_id: z.coerce.number().int().positive(),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
    earliest_day: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    latest_day: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    priority: z.coerce.number().int().min(0).max(2).default(0),
    note: z.string().trim().max(300).nullable().optional(),
    replaces_appointment_id: z.coerce.number().int().positive().nullable().optional(),
    stage_instance_id: z.coerce.number().int().positive().nullable().optional(),
});
type EntryInput = z.infer<typeof entrySchema>;

/** Check and insert one entry. Throws ValidationError for a patient, type or visit not of this clinic, or a wrong range. */
async function addEntry(clinicId: number, i: EntryInput, by: { source: 'staff' | 'patient'; userId: number | null }): Promise<number> {
    const today = localDate();
    const earliest = i.earliest_day < today ? today : i.earliest_day;
    if (i.latest_day < earliest) throw ValidationError.of('latest_day', 'بازهٔ روزها درست نیست.');
    const patient = await db().selectFrom('patients').select('id').where('id', '=', i.patient_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw ValidationError.of('patient_id', 'بیمار پیدا نشد.');
    const type = await db().selectFrom('appointment_types').select(['id', 'is_active']).where('id', '=', i.appointment_type_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!type?.is_active) throw ValidationError.of('appointment_type_id', 'نوع نوبت معتبر نیست.');
    if (i.replaces_appointment_id) {
        const held = await db().selectFrom('appointments').select(['patient_id', 'status', 'day', 'appointment_type_id']).where('id', '=', i.replaces_appointment_id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!held || held.patient_id !== i.patient_id || !UPCOMING.includes(held.status as Status)) throw ValidationError.of('replaces_appointment_id', 'نوبت فعلی بیمار پیدا نشد.');
        if (i.latest_day >= held.day) throw ValidationError.of('latest_day', 'بازه باید پیش از نوبت فعلی بیمار باشد.');
    }
    const dup = await db()
        .selectFrom('waitlist_entries')
        .select('id')
        .where('clinic_id', '=', clinicId)
        .where('patient_id', '=', i.patient_id)
        .where('appointment_type_id', '=', i.appointment_type_id)
        .where('status', 'in', ['waiting', 'offered'])
        .executeTakeFirst();
    if (dup) throw ValidationError.of('patient_id', 'این بیمار برای همین نوع نوبت در فهرست انتظار هست.');
    const r = await db()
        .insertInto('waitlist_entries')
        .values({
            clinic_id: clinicId,
            patient_id: i.patient_id,
            appointment_type_id: i.appointment_type_id,
            clinician_id: i.clinician_id ?? null,
            stage_instance_id: i.stage_instance_id ?? null,
            replaces_appointment_id: i.replaces_appointment_id ?? null,
            earliest_day: earliest,
            latest_day: i.latest_day,
            priority: by.source === 'staff' ? i.priority : 0,
            note: i.note ?? null,
            source: by.source,
            created_by: by.userId,
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('waitlist.added', { type: 'patient', id: i.patient_id }, { entry: id, source: by.source });
    return id;
}

/** Reception adds a patient to the waitlist. Returns the entry id. Audited. */
export async function addToWaitlist(user: AuthUser, input: unknown): Promise<number> {
    return addEntry(user.clinic!.clinicId, parse(entrySchema, input), { source: 'staff', userId: user.id });
}

/** The patient (or a guardian) joins from the portal: priority stays normal, the rest as reception would. */
export async function joinWaitlistAsPatient(clinicId: number, input: Omit<EntryInput, 'priority' | 'note'>): Promise<number> {
    return addEntry(clinicId, { ...input, priority: 0, note: null }, { source: 'patient', userId: null });
}

/** Take an entry off the list; an open offer to it is withdrawn. Throws 404 for another clinic's entry. Audited. */
export async function removeFromWaitlist(clinicId: number, entryId: number, by: number | null): Promise<void> {
    await transaction(async (tx) => {
        const e = await tx.selectFrom('waitlist_entries').select(['id', 'patient_id', 'status']).where('id', '=', entryId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!e) throw new HttpError(404);
        if (e.status !== 'waiting' && e.status !== 'offered') return;
        await tx.updateTable('waitlist_entries').set({ status: 'removed' }).where('id', '=', e.id).execute();
        await tx.updateTable('waitlist_offers').set({ status: 'withdrawn', answered_at: new Date() }).where('entry_id', '=', e.id).where('status', '=', 'open').execute();
        await audit('waitlist.removed', { type: 'patient', id: e.patient_id }, { entry: e.id, by: by ? 'staff' : 'patient' }, tx);
    });
}

/**
 * The desk booked a waiting patient by hand from the list («نوبت بده», decisions/0321, owner's go 2026-11-13): the entry
 * ends as `booked`, as an accepted offer does, so the list never keeps someone who already has the visit. Only when the
 * patient now holds an upcoming visit of the entry's type; an open offer to the entry is withdrawn. Errors: 404 for
 * another clinic's entry; 422 on `entry` when no such visit is booked. Side effects: the entry, the offer, audit
 * `waitlist.booked`.
 */
export async function markWaitlistBooked(clinicId: number, entryId: number): Promise<void> {
    await transaction(async (tx) => {
        const e = await tx.selectFrom('waitlist_entries').select(['id', 'patient_id', 'appointment_type_id', 'status']).where('id', '=', entryId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!e) throw new HttpError(404);
        if (e.status !== 'waiting' && e.status !== 'offered') return;
        const visit = await tx.selectFrom('appointments').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', e.patient_id).where('appointment_type_id', '=', e.appointment_type_id).where('status', 'in', UPCOMING).where('starts_at', '>', new Date()).executeTakeFirst();
        if (!visit) throw ValidationError.of('entry', 'برای این بیمار نوبتی از همین نوع ثبت نشده است.');
        await tx.updateTable('waitlist_entries').set({ status: 'booked' }).where('id', '=', e.id).execute();
        await tx.updateTable('waitlist_offers').set({ status: 'withdrawn', answered_at: new Date() }).where('entry_id', '=', e.id).where('status', '=', 'open').execute();
        await audit('waitlist.booked', { type: 'patient', id: e.patient_id }, { entry: e.id, appointment: visit.id }, tx);
    });
}

/** Open entries of a clinic (or of some patients), with their open offer, best first. */
export async function waitlistEntries(clinicId: number, opts: { patientIds?: number[] } = {}) {
    if (opts.patientIds && !opts.patientIds.length) return [];
    let q = db()
        .selectFrom('waitlist_entries as e')
        .innerJoin('patients as p', 'p.id', 'e.patient_id')
        .innerJoin('appointment_types as t', 't.id', 'e.appointment_type_id')
        .leftJoin('staff as s', 's.id', 'e.clinician_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .leftJoin('waitlist_offers as o', (j) => j.onRef('o.entry_id', '=', 'e.id').on('o.status', '=', 'open'))
        .select(['e.id', 'e.patient_id', 'e.appointment_type_id', 'e.earliest_day', 'e.latest_day', 'e.priority', 'e.note', 'e.source', 'e.status', 'e.replaces_appointment_id', 'e.stage_instance_id', 'e.created_at', 'p.first_name', 'p.last_name', 'p.mobile', 't.name as type_name', 'u.name as clinician', 'o.starts_at as offer_starts_at', 'o.expires_at as offer_expires_at'])
        .where('e.clinic_id', '=', clinicId)
        .where('e.status', 'in', ['waiting', 'offered'])
        .orderBy('e.priority', 'desc')
        .orderBy('e.created_at')
        .orderBy('e.id');
    if (opts.patientIds) q = q.where('e.patient_id', 'in', opts.patientIds);
    const rows = await q.limit(500).execute();
    return rows.map((r) => ({
        id: r.id,
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`, mobile: r.mobile },
        type: r.type_name,
        type_id: r.appointment_type_id,
        clinician: r.clinician,
        range: { from: r.earliest_day, to: r.latest_day, label: `${jalaliLabel(r.earliest_day)} تا ${jalaliLabel(r.latest_day)}` },
        priority: r.priority,
        priority_label: PRIORITIES[r.priority as 0 | 1 | 2] ?? String(r.priority),
        note: r.note,
        source: r.source,
        status: r.status,
        status_label: ENTRY_STATUSES[r.status as keyof typeof ENTRY_STATUSES] ?? r.status,
        earlier_than_visit: r.replaces_appointment_id,
        stage_instance_id: r.stage_instance_id,
        offer: r.offer_starts_at ? { when: visitTimeLabel(r.offer_starts_at), until: visitTimeLabel(r.offer_expires_at!) } : null,
    }));
}

/** An offer's signed token: <offer id>.<signature>. */
export function offerToken(offerId: number): string {
    return `${offerId}.${signLink(`waitlist.${offerId}`)}`;
}

/** The link in an offer message: the clinic's /w/<token>, or the app's once the switch is on (decisions/0033). */
export function offerLink(clinicId: number, offerId: number): string {
    return patientLink('w', clinicId, offerToken(offerId));
}

/** Whether the freed time can still take a visit of its type, as the patient would book it. */
async function timeStillFree(clinicId: number, a: { appointment_type_id: number; day: IsoDate; starts_at: Date; clinician_id: number | null }, now: Date, conn: Conn = db()): Promise<boolean> {
    const type = await loadType(clinicId, a.appointment_type_id, conn);
    const input = await loadDay(clinicId, type, a.day, { source: 'patient', clinicianId: a.clinician_id ?? null, now }, conn);
    const start = localMinutes(a.starts_at);
    const clinicians = type.needs_clinician ? (a.clinician_id ? [a.clinician_id] : [...input.clinicians.keys()]) : [null];
    const resources = type.resource_kind ? input.resources.map((r) => r.id) : [null];
    return clinicians.some((c) => resources.some((r) => checkPlacement(input, { start, end: start + type.duration_min, clinicianId: c, resourceId: r }) === null));
}

/** The next entry this opening should go to, by the clinic's strategy; null when nobody matches. */
async function nextEntry(o: { appointment_id: number; clinic_id: number }, a: { appointment_type_id: number; day: IsoDate; starts_at: Date; clinician_id: number | null; patient_id: number }, byPriority: boolean) {
    let q = db()
        .selectFrom('waitlist_entries as e')
        .leftJoin('appointments as held', 'held.id', 'e.replaces_appointment_id')
        .select(['e.id', 'e.patient_id'])
        .where('e.clinic_id', '=', o.clinic_id)
        .where('e.status', '=', 'waiting')
        .where('e.appointment_type_id', '=', a.appointment_type_id)
        .where('e.earliest_day', '<=', a.day)
        .where('e.latest_day', '>=', a.day)
        .where('e.patient_id', '!=', a.patient_id)
        .where((eb) => eb.or([eb('e.clinician_id', 'is', null), eb('e.clinician_id', '=', a.clinician_id)]))
        .where((eb) => eb.or([eb('e.replaces_appointment_id', 'is', null), eb('held.starts_at', '>', a.starts_at)]))
        .where((eb) => eb.not(eb.exists(eb.selectFrom('waitlist_offers as x').select('x.id').where('x.opening_id', '=', o.appointment_id).whereRef('x.entry_id', '=', 'e.id'))));
    if (byPriority) q = q.orderBy('e.priority', 'desc');
    return (await q.orderBy('e.created_at').orderBy('e.id').limit(1).executeTakeFirst()) ?? null;
}

/**
 * Offer one opening to its next entry, if the clinic sends offers and the time is still free.
 * Returns whether an offer went out. Side effects: an offer row, the entry marked offered and a
 * queued notice (sent by the worker through Core).
 */
async function fillOpening(o: { appointment_id: number; clinic_id: number }, now: Date): Promise<boolean> {
    const strategy = await policy(o.clinic_id, 'waitlist.strategy');
    if (strategy.mode === 'off' || strategy.mode === 'manual') return false;
    const busy = await db().selectFrom('waitlist_offers').select('id').where('opening_id', '=', o.appointment_id).where('status', 'in', ['open', 'accepting']).executeTakeFirst();
    if (busy) return false;
    const a = await db().selectFrom('appointments').select(['appointment_type_id', 'day', 'starts_at', 'clinician_id', 'patient_id']).where('id', '=', o.appointment_id).executeTakeFirstOrThrow();
    const lastAnswer = a.starts_at.getTime() - LAST_OFFER_BEFORE_MS;
    const expires = new Date(Math.min(now.getTime() + strategy.offer_hours * 3600_000, lastAnswer));
    if (expires.getTime() - now.getTime() < SHORTEST_OFFER_MS || !(await timeStillFree(o.clinic_id, a, now))) {
        await db().updateTable('waitlist_openings').set({ status: 'gone' }).where('appointment_id', '=', o.appointment_id).execute();
        return false;
    }
    const entry = await nextEntry(o, a, strategy.mode === 'priority_then_fifo');
    if (!entry) return false;
    await transaction(async (tx) => {
        const r = await tx.insertInto('waitlist_offers').values({ clinic_id: o.clinic_id, opening_id: o.appointment_id, entry_id: entry.id, starts_at: a.starts_at, expires_at: expires }).executeTakeFirstOrThrow();
        const offerId = Number(r.insertId);
        await tx.updateTable('waitlist_entries').set({ status: 'offered' }).where('id', '=', entry.id).execute();
        await queueOfferNotice(tx, { id: offerId, clinicId: o.clinic_id, patientId: entry.patient_id, startsAt: a.starts_at, expiresAt: expires, link: offerLink(o.clinic_id, offerId) });
    });
    return true;
}

/**
 * The worker's waitlist step: lapse old offers (their entries wait again), close openings whose
 * time has come, then offer each open opening to its next entry. Safe to repeat. Returns how
 * many offers went out and how many lapsed.
 */
export async function runWaitlist(now = new Date()): Promise<{ offered: number; lapsed: number }> {
    const lapsed = await db().selectFrom('waitlist_offers').select(['id', 'entry_id']).where('status', '=', 'open').where('expires_at', '<=', now).limit(500).execute();
    for (const x of lapsed) {
        await transaction(async (tx) => {
            const done = await tx.updateTable('waitlist_offers').set({ status: 'expired', answered_at: now }).where('id', '=', x.id).where('status', '=', 'open').executeTakeFirst();
            if (Number(done.numUpdatedRows)) await tx.updateTable('waitlist_entries').set({ status: 'waiting' }).where('id', '=', x.entry_id).where('status', '=', 'offered').execute();
        });
    }
    await db()
        .updateTable('waitlist_openings')
        .set({ status: 'gone' })
        .where('status', '=', 'open')
        .where('appointment_id', 'in', (eb) => eb.selectFrom('appointments').select('id').where('starts_at', '<=', new Date(now.getTime() + LAST_OFFER_BEFORE_MS)))
        .execute();
    const openings = await db().selectFrom('waitlist_openings').select(['appointment_id', 'clinic_id']).where('status', '=', 'open').orderBy('created_at').limit(BATCH).execute();
    let offered = 0;
    for (const o of openings) if (await fillOpening(o, now)) offered++;
    return { offered, lapsed: lapsed.length };
}

/** The offer a link names, with its entry; 404 for a forged or unknown link. */
async function offerOfLink(token: string) {
    const m = /^(\d+)\.([\w-]{22})$/.exec(token);
    if (!m || !linkSignatureValid(`waitlist.${m[1]}`, m[2])) throw new HttpError(404);
    const o = await db()
        .selectFrom('waitlist_offers as o')
        .innerJoin('waitlist_entries as e', 'e.id', 'o.entry_id')
        .innerJoin('appointments as a', 'a.id', 'o.opening_id')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .innerJoin('patients as p', 'p.id', 'e.patient_id')
        .innerJoin('clinics as c', 'c.id', 'o.clinic_id')
        .select([
            'o.id', 'o.clinic_id', 'o.opening_id', 'o.entry_id', 'o.starts_at', 'o.expires_at', 'o.status', 'o.appointment_id',
            'e.patient_id', 'e.stage_instance_id', 'e.replaces_appointment_id',
            'a.appointment_type_id', 'a.day', 'a.clinician_id',
            't.name as type_name', 'p.first_name', 'c.name as clinic_name', 'c.phone as clinic_phone',
        ])
        .where('o.id', '=', Number(m[1]))
        .executeTakeFirst();
    if (!o) throw new HttpError(404);
    return o;
}

/** The clinic an offer link belongs to; 404 for a forged or unknown link. Lets the app's bridge check the link is this clinic's. */
export async function offerClinicId(token: string): Promise<number> {
    return (await offerOfLink(token)).clinic_id;
}

const OFFER_STATUSES: Record<string, string> = { open: 'منتظر پاسخ شما', accepting: 'در حال ثبت', accepted: 'قبول شد', declined: 'رد شد', expired: 'مهلت تمام شد', gone: 'این زمان دیگر خالی نیست', withdrawn: 'لغو شد' };

/** What the offer page shows: the one time offered, and whether the patient can still answer. */
export async function offerView(token: string, now = new Date()) {
    const o = await offerOfLink(token);
    return {
        clinic: { name: o.clinic_name, phone: o.clinic_phone },
        offer: { first_name: o.first_name, type: o.type_name, when: visitTimeLabel(o.starts_at), until: visitTimeLabel(o.expires_at), status: o.status, status_label: OFFER_STATUSES[o.status] ?? o.status, replaces: !!o.replaces_appointment_id },
        can_answer: o.status === 'open' && o.expires_at > now,
    };
}

/**
 * The patient takes the offered time: booked (or their later visit moved) through the normal
 * booking path. Throws ValidationError when the offer is over or the time was taken meanwhile;
 * the opening then goes to nobody else. Audited.
 */
export async function acceptOffer(token: string, now = new Date()): Promise<void> {
    const o = await offerOfLink(token);
    if (o.status === 'accepted') return;
    if (o.status !== 'open' || o.expires_at <= now) throw ValidationError.of('offer', 'این پیشنهاد دیگر معتبر نیست.');
    const claim = await db().updateTable('waitlist_offers').set({ status: 'accepting' }).where('id', '=', o.id).where('status', '=', 'open').executeTakeFirst();
    if (!Number(claim.numUpdatedRows)) return;
    const actor = { kind: 'patient' as const, clinicId: o.clinic_id, mobile: (await recipientOf(o.patient_id)) ?? '' };
    const slot = { day: o.day, start: hhmm(localMinutes(o.starts_at)) };
    let appointmentId: number;
    try {
        const held = o.replaces_appointment_id ? await db().selectFrom('appointments').select('status').where('id', '=', o.replaces_appointment_id).executeTakeFirst() : undefined;
        appointmentId = held && UPCOMING.includes(held.status as Status)
            ? await moveAsPatient(actor, o.replaces_appointment_id!, slot, async () => {})
            : (await bookAsPatient(actor, { patient_id: o.patient_id, appointment_type_id: o.appointment_type_id, clinician_id: o.clinician_id, stage_instance_id: o.stage_instance_id, ...slot, idempotency_key: `waitlist-offer-${o.id}` })).id;
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        await transaction(async (tx) => {
            await tx.updateTable('waitlist_offers').set({ status: 'gone', answered_at: now }).where('id', '=', o.id).execute();
            await tx.updateTable('waitlist_openings').set({ status: 'gone' }).where('appointment_id', '=', o.opening_id).execute();
            await tx.updateTable('waitlist_entries').set({ status: 'waiting' }).where('id', '=', o.entry_id).where('status', '=', 'offered').execute();
        });
        throw ValidationError.of('offer', 'متأسفانه این زمان دیگر خالی نیست. در فهرست انتظار می‌مانید.');
    }
    await transaction(async (tx) => {
        await tx.updateTable('waitlist_offers').set({ status: 'accepted', answered_at: now, appointment_id: appointmentId }).where('id', '=', o.id).execute();
        await tx.updateTable('waitlist_openings').set({ status: 'filled' }).where('appointment_id', '=', o.opening_id).execute();
        await tx.updateTable('waitlist_entries').set({ status: 'booked' }).where('id', '=', o.entry_id).execute();
        await audit('waitlist.accepted', { type: 'appointment', id: appointmentId }, { offer: o.id }, tx);
    });
}

/** The patient passes on this time and stays on the list; the next tick offers it to the next entry. */
export async function declineOffer(token: string, now = new Date()): Promise<void> {
    const o = await offerOfLink(token);
    if (o.status !== 'open') return;
    await transaction(async (tx) => {
        const done = await tx.updateTable('waitlist_offers').set({ status: 'declined', answered_at: now }).where('id', '=', o.id).where('status', '=', 'open').executeTakeFirst();
        if (Number(done.numUpdatedRows)) await tx.updateTable('waitlist_entries').set({ status: 'waiting' }).where('id', '=', o.entry_id).where('status', '=', 'offered').execute();
    });
}
