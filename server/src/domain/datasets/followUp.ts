/**
 * The «پیگیری بیماران» dataset (decisions/0345): patients in treatment with nothing booked and a gap past the
 * clinic's rule, longest gap first, as «پیگیری بیماران» (behindPatients) lists them, with the doctor of their
 * running treatment. Filters: `kind` (behind or lost) and `doctor` (a doctor's own patients).
 *
 * Rules it guarantees: the same patients and order as the page, through its own behindPatients; a patient
 * whose running treatments have several doctors names them all and is kept for each of them.
 * Never: read another clinic's patients, a sealed field, or send the reminders (the page does that).
 */
import { db } from '../../db/index.js';
import { behindPatients } from '../patients/followUp.js';
import { idFilter, textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

const KINDS = { behind: 'عقب‌افتاده', lost: 'گم‌شده' } as const;

/** Each patient's running treatments' doctors: ids and names. */
async function doctorsOf(clinicId: number, patientIds: number[]): Promise<Map<number, { ids: number[]; names: string[] }>> {
    const out = new Map<number, { ids: number[]; names: string[] }>();
    if (!patientIds.length) return out;
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('staff as s', 's.id', 't.clinician_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['t.patient_id', 't.clinician_id', 'u.name'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'active')
        .where('t.patient_id', 'in', patientIds)
        .orderBy('t.id')
        .execute();
    for (const r of rows) {
        const d = out.get(r.patient_id) ?? { ids: [], names: [] };
        if (!d.ids.includes(Number(r.clinician_id))) {
            d.ids.push(Number(r.clinician_id));
            d.names.push(r.name);
        }
        out.set(r.patient_id, d);
    }
    return out;
}

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const kind = textFilter(filters, 'kind');
    const doctor = idFilter(filters, 'doctor');
    const patients = (await behindPatients(clinicId)).filter((p) => !kind || p.kind === kind);
    const doctors = await doctorsOf(clinicId, patients.map((p) => p.patient_id));
    return patients
        .filter((p) => !doctor || doctors.get(p.patient_id)?.ids.includes(doctor))
        .slice(0, limit)
        .map((p) => ({
            patient: p.name,
            mobile: p.mobile,
            treatment: p.treatment,
            doctor: doctors.get(p.patient_id)?.names.join('، ') || null,
            last_visit: p.last_visit,
            days: p.days,
            kind: p.kind,
            no_shows: p.no_shows,
        }));
}

/** «پیگیری بیماران»: whoever books the patients back (`appointments.manage`), with the full clinic, like the page. */
export const followUpDataset: Dataset = {
    key: 'follow_up',
    label: 'پیگیری بیماران',
    permissions: ['appointments.manage'],
    module: 'clinic',
    columns: [
        { key: 'patient', label: 'بیمار', kind: 'text', width: 22 },
        { key: 'mobile', label: 'موبایل', kind: 'text' },
        { key: 'treatment', label: 'درمان', kind: 'text', groupable: true, width: 22 },
        { key: 'doctor', label: 'پزشک', kind: 'text', groupable: true, width: 18 },
        { key: 'last_visit', label: 'آخرین مراجعه', kind: 'date' },
        { key: 'days', label: 'روز بی‌نوبت', kind: 'number', width: 10 },
        { key: 'kind', label: 'وضعیت', kind: 'enum', labels: KINDS, groupable: true },
        { key: 'no_shows', label: 'عدم حضور', kind: 'number', summable: true },
    ],
    filters: [
        { key: 'kind', label: 'وضعیت', kind: 'enum', options: KINDS },
        { key: 'doctor', label: 'پزشک', kind: 'staff' },
    ],
    load,
};
