/**
 * The small tags on a dashboard's row of a patient of today (decisions/0239, the «Morning Huddle»
 * pattern): an overdue installment, lab work not yet back or already back, a medical alert, a first
 * visit. Each one tells the person at the desk or the chair what to raise before the patient leaves.
 *
 * Rules: a tag is computed only for whoever holds the permission of its subject (money for those who
 * take payments, lab for those who handle lab work, alerts for those who see patients), so a row never
 * shows more than the person's own pages would. Only this clinic's records are read.
 * Never: change a record, decrypt notes or the national code (an alert is read as the calendar reads
 * it, through `alertsFor`), or name an amount.
 */
import { db } from '../../db/index.js';
import { localDate, type IsoDate } from '../../lib/time.js';
import type { AuthUser } from '../identity/users.js';
import { OPEN_STATUSES } from '../labwork/jobs.js';
import { alertsFor } from '../medical/medical.js';
import { installmentsCovered } from '../payments/plans.js';

/** What a tag is about; the client picks the icon by it. */
export type PatientTagKey = 'alert' | 'debt' | 'lab_out' | 'lab_back' | 'first_visit';

/** One tag on a patient's row. */
export interface PatientTag {
    key: PatientTagKey;
    label: string;
    tone: 'bad' | 'warn' | 'brand' | 'ok';
}

/** Tags per patient id; a patient without any has no entry. */
export type TagsByPatient = Record<number, PatientTag[]>;

const LAB_OUT: string[] = ['ready', 'sent'];

/**
 * The tags of the given patients for this person. Inputs: the signed-in person (their clinic and
 * permissions), the patient ids (repeats are fine) and the day. Result: tags per patient, most
 * urgent first. No side effects.
 */
export async function patientTags(user: AuthUser, patientIds: number[], today: IsoDate = localDate()): Promise<TagsByPatient> {
    const ids = [...new Set(patientIds)];
    const out: TagsByPatient = {};
    if (!ids.length || !user.clinic) return out;
    const clinicId = user.clinic.clinicId;
    const add = (id: number, tag: PatientTag) => (out[id] ??= []).push(tag);
    const takesMoney = user.can('payments.record') || user.can('payments.review') || user.can('payments.adjust');
    const [alerts, debtors, lab, returning] = await Promise.all([
        user.can('patients.view') ? alertsFor(clinicId, ids) : new Map(),
        takesMoney ? patientsWithOverdueInstallments(clinicId, ids, today) : new Set<number>(),
        user.can('labwork.manage') ? openLabWork(clinicId, ids) : new Map<number, string[]>(),
        user.can('appointments.view') ? patientsSeenBefore(clinicId, ids, today) : null,
    ]);
    for (const id of ids) {
        const alert = alerts.get(id)?.[0];
        if (alert) add(id, { key: 'alert', label: alert.label, tone: alert.severity === 'critical' ? 'bad' : 'warn' });
        if (debtors.has(id)) add(id, { key: 'debt', label: 'قسط عقب‌افتاده', tone: 'bad' });
        const jobs = lab.get(id) ?? [];
        if (jobs.some((s) => LAB_OUT.includes(s))) add(id, { key: 'lab_out', label: 'لابراتوار نرسیده', tone: 'warn' });
        if (jobs.some((s) => !LAB_OUT.includes(s))) add(id, { key: 'lab_back', label: 'کار لابراتوار رسیده', tone: 'ok' });
        if (returning && !returning.has(id)) add(id, { key: 'first_visit', label: 'اولین مراجعه', tone: 'brand' });
    }
    return out;
}

/** Patients with an installment of an active plan past its day and money still owed on it. */
async function patientsWithOverdueInstallments(clinicId: number, ids: number[], today: IsoDate): Promise<Set<number>> {
    const rows = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .leftJoin(installmentsCovered(), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['p.patient_id', 'i.amount', 'pay.paid'])
        .where('i.clinic_id', '=', clinicId)
        .where('p.status', '=', 'active')
        .where('p.patient_id', 'in', ids)
        .where('i.due_on', '<', today)
        .execute();
    return new Set(rows.filter((r) => r.amount - Number(r.paid ?? 0) > 0).map((r) => r.patient_id));
}

/** Each patient's open lab jobs, by status. */
async function openLabWork(clinicId: number, ids: number[]): Promise<Map<number, string[]>> {
    const rows = await db().selectFrom('lab_jobs').select(['patient_id', 'status']).where('clinic_id', '=', clinicId).where('patient_id', 'in', ids).where('status', 'in', OPEN_STATUSES).execute();
    const out = new Map<number, string[]>();
    for (const r of rows) out.set(r.patient_id, [...(out.get(r.patient_id) ?? []), r.status]);
    return out;
}

/** The patients who had a visit before today. */
async function patientsSeenBefore(clinicId: number, ids: number[], today: IsoDate): Promise<Set<number>> {
    const rows = await db().selectFrom('visits').select('patient_id').distinct().where('clinic_id', '=', clinicId).where('patient_id', 'in', ids).where('day', '<', today).where('status', '!=', 'cancelled').execute();
    return new Set(rows.map((r) => r.patient_id));
}
