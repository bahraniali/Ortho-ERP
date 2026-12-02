/**
 * «پیش‌بینی‌ها» (phase 10.3, decisions/0115): two forecasts from the clinic's own past, so the
 * schedule and the shelves follow what really happens rather than first guesses.
 *
 * Rules it guarantees:
 * - visit length: the real chair time of each appointment type (a unit seat to its release) over the
 *   last LOOKBACK_DAYS, as a median so one long emergency does not move it; a new length is
 *   suggested only from MIN_VISITS visits and when it differs by at least STEP_MIN minutes, rounded
 *   to STEP_MIN; per doctor too, for a doctor who is faster or slower than the type;
 * - buying: each item's average daily use over the last USE_DAYS (uses minus returns), the day the
 *   shelf runs out at that pace and the order-by day (the supplier's lead days before it, never
 *   before today); it complements the shopping list, which counts only booked visits' kits;
 * - applying a suggested length changes the appointment type (audited), never a booked visit.
 * Never: count another clinic's rows, or estimate where there is too little to count from.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { audit } from '../../domain/audit/audit.js';
import type { AuthUser } from '../../domain/identity/users.js';
import { balances } from '../../domain/inventory/ledger.js';

/** A season: long enough for a steady median, short enough to follow a change in the team. */
export const LOOKBACK_DAYS = 90;
/** Ten visits before a suggestion: fewer is a guess. */
export const MIN_VISITS = 10;
/** The schedule's grain: lengths are suggested in 5 minutes. */
export const STEP_MIN = 5;
/** Two months of use for the pace of an item. */
export const USE_DAYS = 60;

/** The middle value; the mean of the middle two for an even count. Pure. */
export function median(values: number[]): number {
    const v = [...values].sort((a, b) => a - b);
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** The suggested length, or null when the measured one is too close to the set one or too few. Pure. */
export function suggestedLength(setMinutes: number, measured: number[]): number | null {
    if (measured.length < MIN_VISITS) return null;
    const rounded = Math.max(STEP_MIN, Math.round(median(measured) / STEP_MIN) * STEP_MIN);
    return Math.abs(rounded - setMinutes) >= STEP_MIN ? rounded : null;
}

/** Chair minutes per finished visit of the window: one seat (the longest, if moved between units). */
async function chairTimes(clinicId: number, today: IsoDate) {
    const rows = await db()
        .selectFrom('unit_assignments as u')
        .innerJoin('visits as v', 'v.id', 'u.visit_id')
        .innerJoin('appointments as a', 'a.id', 'v.appointment_id')
        .select(['v.id as visit', 'a.appointment_type_id as type', 'v.clinician_id as doctor', 'u.seated_at', 'u.released_at'])
        .where('u.clinic_id', '=', clinicId)
        .where('u.released_at', 'is not', null)
        .where('v.status', '=', 'done')
        .where('v.day', '>=', addDays(today, -LOOKBACK_DAYS))
        .execute();
    const byVisit = new Map<number, { type: number; doctor: number | null; minutes: number }>();
    for (const r of rows) {
        const minutes = (new Date(r.released_at!).getTime() - new Date(r.seated_at).getTime()) / 60_000;
        // A seat under a minute was a mis-tap; one over four hours was left open by mistake.
        if (minutes < 1 || minutes > 240) continue;
        const had = byVisit.get(r.visit);
        if (!had || had.minutes < minutes) byVisit.set(r.visit, { type: r.type, doctor: r.doctor, minutes });
    }
    return [...byVisit.values()];
}

/** Each appointment type's set and measured length, with a suggestion; per doctor below it. */
export async function visitLengths(clinicId: number, today: IsoDate = localDate()) {
    const [types, times, doctors] = await Promise.all([
        db().selectFrom('appointment_types').select(['id', 'name', 'duration_min']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').orderBy('id').execute(),
        chairTimes(clinicId, today),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).execute(),
    ]);
    const name = new Map(doctors.map((d) => [d.id, d.name]));
    const round = (n: number) => Math.round(n);
    return types
        .map((t) => {
            const mine = times.filter((x) => x.type === t.id);
            const perDoctor = [...new Set(mine.map((x) => x.doctor).filter((d): d is number => d !== null))].map((d) => {
                const m = mine.filter((x) => x.doctor === d).map((x) => x.minutes);
                return { id: d, name: name.get(d) ?? '—', visits: m.length, median: round(median(m)), suggested: suggestedLength(t.duration_min, m) };
            });
            const all = mine.map((x) => x.minutes);
            return { id: t.id, name: t.name, set: t.duration_min, visits: all.length, median: all.length ? round(median(all)) : null, suggested: suggestedLength(t.duration_min, all), doctors: perDoctor.sort((a, b) => b.visits - a.visits) };
        })
        .filter((t) => t.visits > 0);
}

/**
 * Set an appointment type's length to the suggested one. Throws 404 (another clinic's type) and
 * ValidationError 'minutes' (out of 5..240 or not on the 5-minute grain). Audited
 * `forecast.length_applied`. Booked visits keep their times.
 */
export async function applyLength(user: AuthUser, typeId: number, minutes: unknown): Promise<void> {
    if (!user.clinic) throw new HttpError(403);
    const t = await db().selectFrom('appointment_types').select(['id', 'duration_min']).where('id', '=', typeId).where('clinic_id', '=', user.clinic.clinicId).executeTakeFirst();
    if (!t) throw new HttpError(404);
    const m = Number(minutes);
    if (!Number.isInteger(m) || m < STEP_MIN || m > 240 || m % STEP_MIN) throw ValidationError.of('minutes', 'مدت باید مضرب ۵ دقیقه و حداکثر ۲۴۰ باشد.');
    await db().updateTable('appointment_types').set({ duration_min: m }).where('id', '=', t.id).execute();
    await audit('forecast.length_applied', { type: 'appointment_type', id: t.id }, { from: t.duration_min, to: m });
}

/** Each used item's pace, on hand, run-out and order-by days, soonest order-by first. */
export async function buyingForecast(clinicId: number, today: IsoDate = localDate()) {
    const since = zonedInstant(addDays(today, -(USE_DAYS - 1)), 0);
    const used = await db()
        .selectFrom('stock_moves as m')
        .innerJoin('inventory_items as i', 'i.id', 'm.item_id')
        .leftJoin('suppliers as s', 's.id', 'i.supplier_id')
        .select(['i.id', 'i.name', 'i.usage_unit', 's.name as supplier', 's.lead_days', (eb) => eb.fn.sum<number>('m.qty').as('net')])
        .where('m.clinic_id', '=', clinicId)
        .where('m.kind', 'in', ['use', 'use_return'])
        .where('m.created_at', '>=', since)
        .where('i.is_active', '=', 1)
        .groupBy(['i.id', 'i.name', 'i.usage_unit', 's.name', 's.lead_days'])
        .execute();
    const rows = used.map((u) => ({ ...u, perDay: -Number(u.net) / USE_DAYS })).filter((u) => u.perDay > 0);
    const stock = await balances(clinicId, rows.map((r) => r.id));
    return rows
        .map((r) => {
            const onHand = stock.get(r.id)?.on_hand ?? 0;
            const daysLeft = Math.max(Math.floor(onHand / r.perDay), 0);
            const runsOut = addDays(today, daysLeft);
            const orderBy = addDays(runsOut, -Number(r.lead_days ?? 0));
            return { id: r.id, name: r.name, unit: r.usage_unit, supplier: r.supplier, per_day: Math.round(r.perDay * 100) / 100, on_hand: onHand, days_left: daysLeft, runs_out: runsOut, order_by: orderBy < today ? today : orderBy };
        })
        .sort((a, b) => a.order_by.localeCompare(b.order_by) || a.days_left - b.days_left);
}
