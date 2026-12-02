/**
 * The worker's step of «باشگاه بیماران» (decisions/0335): points for what happened since the clinic switched its club
 * on: a visit the patient reached on time, an installment paid in full by the end of its due day, a referred friend
 * who started treatment (the points go to the referrer) and an answered survey.
 * Rules it guarantees: only clinics whose club is on; only what happened after `enabled_at` and within the last
 * WINDOW_DAYS (a restart never digs up old events); each event earns once (`club_points` is unique per subject);
 * an event the clinic gave 0 points earns nothing.
 * Never: take points away, or touch the money ledger (rewards go through finance, club.ts).
 */
import { db } from '../../db/index.js';
import { addDays, jalaliLabel, localDate, zonedInstant } from '../../lib/time.js';
import type { ClubEvent } from '../../../../shared/club.js';
import { clubSettings } from './club.js';

/** How far back the worker looks, like «تشویق و جریمه» (decisions/0080). */
const WINDOW_DAYS = 60;

/** A visit counts as on time when the desk checked the patient in at most this long after its start (plan 2026-11-13). */
const ON_TIME_GRACE_MS = 10 * 60_000;

/** One thing that earns: its event, who gets the points, the subject that names it once, and its words. */
interface Earning { event: ClubEvent; patient_id: number; subject: string; detail: string }

/** Visits the patient was checked in for within the grace after their start. */
async function onTimeVisits(clinicId: number, since: Date): Promise<Earning[]> {
    const rows = await db()
        .selectFrom('appointment_events as e')
        .innerJoin('appointments as a', 'a.id', 'e.appointment_id')
        .select(['a.id', 'a.patient_id', 'a.day', 'a.starts_at', 'e.created_at'])
        .where('e.clinic_id', '=', clinicId)
        .where('e.to_status', '=', 'checked_in')
        .where('e.created_at', '>=', since)
        .execute();
    return rows
        .filter((r) => r.created_at.getTime() <= r.starts_at.getTime() + ON_TIME_GRACE_MS)
        .map((r) => ({ event: 'visit_on_time', patient_id: r.patient_id, subject: `visit:${r.id}`, detail: `حضور به‌موقع، نوبت ${jalaliLabel(r.day)}` }));
}

/** Installments due since the club opened, paid lately, whose payments by the end of the due day cover them. */
async function onTimeInstallments(clinicId: number, since: Date, openedOn: string): Promise<Earning[]> {
    const touched = await db()
        .selectFrom('payments as pay')
        .innerJoin('plan_installments as i', 'i.id', 'pay.installment_id')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .select(['i.id', 'i.seq', 'i.due_on', 'i.amount', 'p.patient_id', 'p.title'])
        .distinct()
        .where('pay.clinic_id', '=', clinicId)
        .where('pay.status', '=', 'paid')
        .where('pay.paid_at', '>=', since)
        .where('i.due_on', '>=', openedOn)
        .execute();
    if (!touched.length) return [];
    const paid = await db().selectFrom('payments').select(['installment_id', 'amount', 'paid_at']).where('clinic_id', '=', clinicId).where('status', '=', 'paid').where('installment_id', 'in', touched.map((i) => i.id)).execute();
    const paidByDueDay = (i: (typeof touched)[number]) => paid.filter((p) => p.installment_id === i.id && p.paid_at && p.paid_at < zonedInstant(addDays(i.due_on, 1), 0)).reduce((n, p) => n + Number(p.amount), 0);
    return touched
        .filter((i) => paidByDueDay(i) >= Number(i.amount))
        .map((i) => ({ event: 'installment_on_time', patient_id: i.patient_id, subject: `installment:${i.id}`, detail: `قسط ${i.seq.toLocaleString('fa-IR')} «${i.title}» تا سررسید پرداخت شد` }));
}

/** Leads a patient referred whose patient started a treatment since the club opened; the referrer earns. */
async function startedReferrals(clinicId: number, since: Date): Promise<Earning[]> {
    const rows = await db()
        .selectFrom('leads as l')
        .innerJoin('patient_treatments as t', (j) => j.onRef('t.patient_id', '=', 'l.patient_id').onRef('t.clinic_id', '=', 'l.clinic_id'))
        .select(['l.id', 'l.name', 'l.referred_by_patient_id'])
        .distinct()
        .where('l.clinic_id', '=', clinicId)
        .where('l.referred_by_patient_id', 'is not', null)
        .where('t.started_at', '>=', since)
        .execute();
    return rows.map((r) => ({ event: 'referral_started', patient_id: r.referred_by_patient_id!, subject: `referral:${r.id}`, detail: `معرفی ${r.name} که درمان را شروع کرد` }));
}

/** Surveys answered since the club opened. */
async function answeredSurveys(clinicId: number, since: Date): Promise<Earning[]> {
    const rows = await db().selectFrom('surveys').select(['id', 'patient_id']).where('clinic_id', '=', clinicId).where('answered_at', '>=', since).execute();
    return rows.map((r) => ({ event: 'survey_answered', patient_id: r.patient_id, subject: `survey:${r.id}`, detail: 'پاسخ به نظرسنجی' }));
}

/** One clinic's new points; how many entries were added. */
async function earnFor(clinicId: number, now: Date): Promise<number> {
    const settings = await clubSettings(clinicId);
    if (!settings.enabled || !settings.enabled_at) return 0;
    const windowStart = zonedInstant(addDays(localDate(now), -WINDOW_DAYS), 0);
    const since = settings.enabled_at > windowStart ? settings.enabled_at : windowStart;
    const earnings = [
        ...(await onTimeVisits(clinicId, since)),
        ...(await onTimeInstallments(clinicId, since, localDate(settings.enabled_at))),
        ...(await startedReferrals(clinicId, since)),
        ...(await answeredSurveys(clinicId, since)),
    ].filter((e) => settings.points[e.event] > 0);
    let added = 0;
    for (const e of earnings) {
        const r = await db().insertInto('club_points').ignore().values({ clinic_id: clinicId, patient_id: e.patient_id, delta: settings.points[e.event], subject: e.subject, detail: e.detail }).executeTakeFirst();
        added += Number(r.numInsertedOrUpdatedRows ?? 0);
    }
    return added;
}

/**
 * The worker's step: give each clinic with its club on the points of what happened since. Result: how many entries
 * were added. Safe to repeat (each subject once). Side effect: `club_points` rows.
 */
export async function runClub(now = new Date()): Promise<number> {
    const clinics = await db().selectFrom('club_settings').select('clinic_id').where('enabled', '=', 1).execute();
    let added = 0;
    for (const c of clinics) added += await earnFor(c.clinic_id, now);
    return added;
}
