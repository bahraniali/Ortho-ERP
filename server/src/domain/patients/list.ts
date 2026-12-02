/**
 * The patients list as reception works it (decisions/0204): ready filters and, per row, the facts
 * that answer the desk's usual questions without opening the file: last visit, next visit, what
 * the patient owes, and their labels.
 *
 * Rules it guarantees:
 * - «عقب‌افتاده» and «گم‌شده» are exactly «پیگیری بیماران»'s lists (followUp.ts, the clinic's
 *   `followup.behind` policy, 45 and 120 days by default), so the two pages never disagree;
 * - «بدهکار» means the patient's ledger sums to more than zero (what they owe now);
 * - every fact is read from the records on each request, never stored.
 * Never: change a record, or read another clinic's patients.
 */
import type { OperandValueExpressionOrList } from 'kysely';
import { db, sql } from '../../db/index.js';
import type { DB } from '../../db/schema.js';
import { localDate } from '../../lib/time.js';
import { behindPatients, BOOKED } from './followUp.js';
import type { PatientNarrowing } from './patients.js';
import { tagsOf } from './tags.js';

/** The list's ready filters. */
export const LIST_FILTERS = { treating: 'در حال درمان', debt: 'بدهکار', behind: 'عقب‌افتاده', lost: 'گم‌شده' } as const;
export type ListFilter = keyof typeof LIST_FILTERS;

/** What each row of the list shows beside the name; amounts in rials, `next_visit` an instant. */
export interface PatientFacts { last_visit: string | null; next_visit: Date | null; balance: number; tags: string[] }

/**
 * The condition for a ready filter and a tag, or undefined when neither is asked. «عقب‌افتاده» and
 * «گم‌شده» read «پیگیری بیماران»'s list first. No side effects.
 */
export async function listNarrowing(clinicId: number, filter: ListFilter | null, tag: string | null): Promise<PatientNarrowing | undefined> {
    const parts: PatientNarrowing[] = [];
    if (filter === 'treating') parts.push((eb) => eb('id', 'in', eb.selectFrom('patient_treatments').select('patient_id').where('clinic_id', '=', clinicId).where('status', '=', 'active')));
    if (filter === 'debt') parts.push((eb) => eb('id', 'in', owingPatients(clinicId)));
    if (filter === 'behind' || filter === 'lost') {
        const ids = (await behindPatients(clinicId)).filter((p) => p.kind === filter).map((p) => p.patient_id);
        // An empty IN list is not valid SQL: no patient matches instead.
        parts.push((eb) => (ids.length ? eb('id', 'in', ids) : eb.val(false)));
    }
    if (tag) parts.push((eb) => eb('id', 'in', eb.selectFrom('patient_tags').select('patient_id').where('clinic_id', '=', clinicId).where('tag', '=', tag)));
    if (!parts.length) return undefined;
    return (eb) => eb.and(parts.map((p) => p(eb)));
}

/**
 * The ids of the clinic's patients whose ledger sums to more than zero («بدهکار»), as a subquery: the list's filter
 * and the morning huddle on «خانه» count the same people. `among`, a subquery of patient ids, sums only those
 * patients' ledgers: the huddle asks about today's few patients, and summing the clinic's whole ledger on every
 * home load took 28 ms at 30k entries (debt review 2026-11-15). No side effects.
 */
export const owingPatients = (clinicId: number, among?: OperandValueExpressionOrList<DB, 'patient_ledger', 'patient_id'>) =>
    db()
        .selectFrom('patient_ledger')
        .select('patient_id')
        .where('clinic_id', '=', clinicId)
        .$if(!!among, (q) => q.where('patient_id', 'in', among!))
        .groupBy('patient_id')
        .having((h) => h.fn.sum('effect'), '>', 0);

/** The facts of the given patients of a clinic, by patient id. No side effects. */
export async function patientFacts(clinicId: number, ids: number[]): Promise<Map<number, PatientFacts>> {
    const out = new Map<number, PatientFacts>();
    if (!ids.length) return out;
    const today = localDate();
    const [last, next, balances, tags] = await Promise.all([
        db().selectFrom('appointments').select(['patient_id', sql<string>`MAX(day)`.as('day')]).where('clinic_id', '=', clinicId).where('patient_id', 'in', ids).where('status', '=', 'completed').groupBy('patient_id').execute(),
        db().selectFrom('appointments').select(['patient_id', (eb) => eb.fn.min('starts_at').as('at')]).where('clinic_id', '=', clinicId).where('patient_id', 'in', ids).where('status', 'in', [...BOOKED]).where('day', '>=', today).groupBy('patient_id').execute(),
        db().selectFrom('patient_ledger').select(['patient_id', (eb) => eb.fn.sum<number>('effect').as('s')]).where('clinic_id', '=', clinicId).where('patient_id', 'in', ids).groupBy('patient_id').execute(),
        tagsOf(clinicId, ids),
    ]);
    // By patient first: the Excel export reads thousands of patients, where a scan per row would be quadratic.
    const lastDay = new Map(last.map((r) => [r.patient_id, r.day]));
    const nextAt = new Map(next.map((r) => [r.patient_id, r.at as Date]));
    const owed = new Map(balances.map((r) => [r.patient_id, Number(r.s ?? 0)]));
    for (const id of ids) {
        const day = lastDay.get(id);
        out.set(id, { last_visit: day ? String(day).slice(0, 10) : null, next_visit: nextAt.get(id) ?? null, balance: owed.get(id) ?? 0, tags: tags.get(id) ?? [] });
    }
    return out;
}
