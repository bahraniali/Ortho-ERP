/**
 * «عملکرد مطب» (phase 10.1, decisions/0113): five numbers a practice owner watches, computed from
 * the clinic's own records for a window of days and the same length just before it, plus the same
 * numbers per doctor where a doctor owns them.
 *
 * Rules it guarantees:
 * - every figure is counted from rows that exist (treatments, appointments, signed sessions,
 *   installments, payments); nothing is estimated, and a rate with nothing under it is null, never 0;
 * - consultation conversion: consultations started in the window whose patient later started any
 *   other treatment (whenever), so a consultation late in the window may still convert;
 * - treatment length: non-consultation treatments completed in the window, start to end;
 * - no-show: visits of the window that are past, no-shows among no-shows plus attended;
 * - bracket breakage: brackets re-bonded because they came off (signed sessions) per 100 finished
 *   visits; a reposition is not a breakage;
 * - collection: what was paid on installments due in the window, against what was due.
 * Never: read patient names, or any sealed field but a re-bond's reason and teeth; every query
 *   filters by the clinic.
 */
import { db } from '../../db/index.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { open } from '../../lib/crypto.js';
import { addDays, daysBetween, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';

/** The windows the page offers: a month, a season and a year. */
export const KPI_WINDOWS = [30, 90, 365] as const;
export type KpiWindow = (typeof KPI_WINDOWS)[number];

/** The catalogue's re-bond (catalogue.ts): a bracket bonded again, because it came off or to move it. */
const REBOND = 'rebond';

const ATTENDED = ['checked_in', 'completed'];

const rate = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/** One window's figures for the clinic, and per doctor where it applies. */
export interface KpiSet {
    from: IsoDate;
    to: IsoDate;
    consultation: { started: number; converted: number; rate: number | null };
    treatment_length: { completed: number; average_months: number | null };
    no_show: { attended: number; missed: number; rate: number | null };
    breakage: { brackets: number; visits: number; per_100_visits: number | null };
    collection: { due: number; paid: number; rate: number | null; received: number };
    doctors: Array<{ id: number; name: string; visits: number; brackets: number; per_100_visits: number | null; missed: number; no_show_rate: number | null; consultations: number; converted: number }>;
}

async function consultations(clinicId: number, start: Date, end: Date) {
    return db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select((eb) => [
            't.clinician_id',
            eb
                .exists(
                    eb
                        .selectFrom('patient_treatments as n')
                        .innerJoin('services as ns', 'ns.id', 'n.service_id')
                        .select('n.id')
                        .whereRef('n.patient_id', '=', 't.patient_id')
                        .whereRef('n.started_at', '>=', 't.started_at')
                        .where('ns.code', '!=', CONSULTATION_SERVICE),
                )
                .as('converted'),
        ])
        .where('t.clinic_id', '=', clinicId)
        .where('s.code', '=', CONSULTATION_SERVICE)
        .where('t.started_at', '>=', start)
        .where('t.started_at', '<', end)
        .execute();
}

async function treatmentLength(clinicId: number, start: Date, end: Date) {
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['t.started_at', 't.ended_at'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'completed')
        .where('s.code', '!=', CONSULTATION_SERVICE)
        .where('t.ended_at', '>=', start)
        .where('t.ended_at', '<', end)
        .execute();
    const days = rows.map((r) => daysBetween(localDate(r.started_at), localDate(r.ended_at!)));
    // 30.44 days a month on average: a length in months reads the way patients are told it.
    const average = days.length ? Math.round((days.reduce((a, d) => a + d, 0) / days.length / 30.44) * 10) / 10 : null;
    return { completed: rows.length, average_months: average };
}

async function attendance(clinicId: number, from: IsoDate, to: IsoDate) {
    return db()
        .selectFrom('appointments')
        .select(['clinician_id', 'status', (eb) => eb.fn.countAll<number>().as('n')])
        .where('clinic_id', '=', clinicId)
        .where('day', '>=', from)
        .where('day', '<=', to)
        .where('status', 'in', [...ATTENDED, 'no_show'])
        .groupBy(['clinician_id', 'status'])
        .execute();
}

async function finishedVisits(clinicId: number, from: IsoDate, to: IsoDate) {
    return db().selectFrom('visits').select(['clinician_id', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).where('status', '=', 'done').where('day', '>=', from).where('day', '<=', to).groupBy('clinician_id').execute();
}

/**
 * Brackets that came off: each «باند مجدد» whose reason is «براکت افتاده» counts its teeth (a
 * reposition is the doctor's choice, not a breakage). The details are sealed, so each is opened here
 * and only the reason and the number of teeth are read.
 */
async function breakages(clinicId: number, from: IsoDate, to: IsoDate) {
    const rows = await db()
        .selectFrom('clinical_actions as ca')
        .innerJoin('clinical_sessions as s', 's.id', 'ca.session_id')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .select(['s.clinician_id', 'ca.details'])
        .where('ca.clinic_id', '=', clinicId)
        .where('ca.code', '=', REBOND)
        .where('ca.status', '=', 'performed')
        .where('ca.removed_at', 'is', null)
        .where('s.status', '=', 'signed')
        .where('v.day', '>=', from)
        .where('v.day', '<=', to)
        .execute();
    return rows.map((r) => ({ clinician_id: r.clinician_id, n: bracketsOff(r.details) }));
}

function bracketsOff(sealed: string | null): number {
    let d: { reason?: unknown; teeth?: unknown } = {};
    try {
        d = JSON.parse(open(sealed) ?? '{}');
    } catch {
        return 0;
    }
    if (d.reason !== 'debonded') return 0;
    return Array.isArray(d.teeth) && d.teeth.length ? d.teeth.length : 1;
}

async function collection(clinicId: number, from: IsoDate, to: IsoDate, start: Date, end: Date) {
    const due = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .leftJoin((eb) => eb.selectFrom('payments').select(['installment_id', (x) => x.fn.sum<number>('amount').as('paid')]).where('status', '=', 'paid').where('installment_id', 'is not', null).groupBy('installment_id').as('pay'), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['i.amount', 'pay.paid'])
        .where('i.clinic_id', '=', clinicId)
        // Cancelled plans are not owed; plans waiting for their contract are not owed yet (decisions/0171).
        .where('p.status', 'not in', ['cancelled', 'awaiting_contract'])
        .where('i.due_on', '>=', from)
        .where('i.due_on', '<=', to)
        .execute();
    const dueSum = due.reduce((a, r) => a + Number(r.amount), 0);
    // Paid beyond an installment's amount belongs to the next one; it is not this window's collection.
    const paidSum = due.reduce((a, r) => a + Math.min(Number(r.paid ?? 0), Number(r.amount)), 0);
    const received = await db().selectFrom('payments').select((eb) => eb.fn.sum<number>('amount').as('sum')).where('clinic_id', '=', clinicId).where('status', '=', 'paid').where('paid_at', '>=', start).where('paid_at', '<', end).executeTakeFirst();
    return { due: dueSum, paid: paidSum, rate: rate(paidSum, dueSum), received: Number(received?.sum ?? 0) };
}

async function doctorNames(clinicId: number) {
    return db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).orderBy('u.name').execute();
}

/** The figures for the clinic's days [from, to]. */
export async function kpisBetween(clinicId: number, from: IsoDate, to: IsoDate): Promise<KpiSet> {
    const [start, end] = [zonedInstant(from, 0), zonedInstant(addDays(to, 1), 0)];
    const [consults, length, attend, visits, broken, money, doctors] = await Promise.all([
        consultations(clinicId, start, end),
        treatmentLength(clinicId, start, end),
        attendance(clinicId, from, to),
        finishedVisits(clinicId, from, to),
        breakages(clinicId, from, to),
        collection(clinicId, from, to, start, end),
        doctorNames(clinicId),
    ]);
    const sum = <T extends { n: number | string }>(rows: T[], keep: (r: T) => boolean = () => true) => rows.filter(keep).reduce((a, r) => a + Number(r.n), 0);
    const attended = sum(attend, (r) => ATTENDED.includes(r.status));
    const missed = sum(attend, (r) => r.status === 'no_show');
    const visitCount = sum(visits);
    const bracketCount = sum(broken);
    const converted = consults.filter((c) => Number(c.converted) === 1).length;
    return {
        from,
        to,
        consultation: { started: consults.length, converted, rate: rate(converted, consults.length) },
        treatment_length: length,
        no_show: { attended, missed, rate: rate(missed, attended + missed) },
        breakage: { brackets: bracketCount, visits: visitCount, per_100_visits: rate(bracketCount, visitCount) },
        collection: money,
        doctors: doctors
            .map((d) => {
                const mine = <T extends { clinician_id: number | null }>(r: T) => r.clinician_id === d.id;
                const v = sum(visits, mine);
                const rb = sum(broken, mine);
                const m = sum(attend, (r) => mine(r) && r.status === 'no_show');
                const a = sum(attend, (r) => mine(r) && ATTENDED.includes(r.status));
                const c = consults.filter(mine);
                const cv = c.filter((x) => Number(x.converted) === 1).length;
                return { id: d.id, name: d.name, visits: v, brackets: rb, per_100_visits: rate(rb, v), missed: m, no_show_rate: rate(m, a + m), consultations: c.length, converted: cv };
            })
            .filter((d) => d.visits || d.missed || d.consultations),
    };
}

/**
 * The page's figures: the last `days` days up to today and the same length just before, so each
 * number has the one to compare with.
 */
export async function clinicKpis(clinicId: number, days: KpiWindow, today: IsoDate = localDate()) {
    const from = addDays(today, -(days - 1));
    const [current, previous] = await Promise.all([kpisBetween(clinicId, from, today), kpisBetween(clinicId, addDays(from, -days), addDays(from, -1))]);
    return { days, current, previous };
}
