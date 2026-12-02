/**
 * The «درمان‌ها» dataset without money (decisions/0345): every treatment the clinic started, as the chair sees
 * it (patient, treatment, its branch of dentistry, doctor, state, start and end), for the doctors' and the
 * manager's reports: «بیماران در حال درمان من», new treatments month by month, the branches side by side and
 * returning patients. Filters: `status`, `doctor`, `started_from`/`started_to` and `branch`.
 *
 * Rules it guarantees: only the given clinic's treatments; the consultation is left out (it is not a
 * treatment started, and «گزارش مشاوره‌ها» counts it); `returning` is true when the same patient had started
 * another treatment before this one, so a returning patient is counted from records, never guessed.
 * Never: hold a price, a payment or a margin (finance's «درمان‌ها» in treatments.ts has those), a sealed
 * field, or another clinic's rows.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, zonedInstant } from '../../lib/time.js';
import { TREATMENT_STATUS } from '../patients/generated.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { BRANCHES } from '../services/branches.js';
import { idFilter, rangeFilter, textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

const BRANCH_LABELS: Record<string, string> = Object.fromEntries(Object.entries(BRANCHES).map(([k, b]) => [k, b.label]));

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    let q = db()
        .selectFrom('patient_treatments as t')
        .innerJoin('patients as p', 'p.id', 't.patient_id')
        .innerJoin('services as s', 's.id', 't.service_id')
        .leftJoin('staff as st', 'st.id', 't.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .select(['t.id', 't.status', 't.started_at', 't.ended_at', 'p.file_no', 'p.first_name', 'p.last_name', 's.name as service', 's.category as branch', 'u.name as doctor'])
        .select((eb) =>
            eb
                .exists(
                    eb
                        .selectFrom('patient_treatments as e')
                        .innerJoin('services as es', 'es.id', 'e.service_id')
                        .select('e.id')
                        .whereRef('e.patient_id', '=', 't.patient_id')
                        .whereRef('e.started_at', '<', 't.started_at')
                        .where('es.code', '!=', CONSULTATION_SERVICE),
                )
                .as('returning'),
        )
        .where('t.clinic_id', '=', clinicId)
        .where('s.code', '!=', CONSULTATION_SERVICE);
    const status = textFilter(filters, 'status');
    if (status) q = q.where('t.status', '=', status);
    const doctor = idFilter(filters, 'doctor');
    if (doctor) q = q.where('t.clinician_id', '=', doctor);
    const branch = textFilter(filters, 'branch');
    if (branch) q = q.where('s.category', '=', branch);
    const started = rangeFilter(filters, 'started');
    if (started.from) q = q.where('t.started_at', '>=', zonedInstant(started.from, 0));
    if (started.to) q = q.where('t.started_at', '<', zonedInstant(addDays(started.to, 1), 0));
    const rows = await q.orderBy('t.started_at', 'desc').orderBy('t.id', 'desc').limit(limit).execute();
    return rows.map((r) => ({
        file_no: r.file_no,
        patient: `${r.first_name} ${r.last_name}`.trim(),
        service: r.service,
        branch: r.branch,
        doctor: r.doctor,
        status: r.status,
        started_at: localDate(r.started_at),
        ended_at: r.ended_at ? localDate(r.ended_at) : null,
        returning: !!Number(r.returning),
    }));
}

/** «درمان‌ها» for whoever sees the patients (`patients.view`), with the full clinic: nothing in it is money. */
export const careDataset: Dataset = {
    key: 'care',
    label: 'درمان‌ها',
    permissions: ['patients.view'],
    module: 'clinic',
    columns: [
        { key: 'file_no', label: 'شمارهٔ پرونده', kind: 'number', width: 12 },
        { key: 'patient', label: 'بیمار', kind: 'text', width: 22 },
        { key: 'service', label: 'درمان', kind: 'text', groupable: true, width: 24 },
        { key: 'branch', label: 'بخش درمانی', kind: 'enum', labels: BRANCH_LABELS, groupable: true },
        { key: 'doctor', label: 'پزشک', kind: 'text', groupable: true, width: 18 },
        { key: 'status', label: 'وضعیت', kind: 'enum', labels: TREATMENT_STATUS, groupable: true },
        { key: 'started_at', label: 'تاریخ شروع', kind: 'date', groupable: true },
        { key: 'ended_at', label: 'تاریخ پایان', kind: 'date' },
        { key: 'returning', label: 'بیمار بازگشته', kind: 'bool', groupable: true, width: 12 },
    ],
    filters: [
        { key: 'started', label: 'تاریخ شروع', kind: 'date_range' },
        { key: 'status', label: 'وضعیت', kind: 'enum', options: TREATMENT_STATUS },
        { key: 'doctor', label: 'پزشک', kind: 'staff' },
        { key: 'branch', label: 'بخش درمانی', kind: 'enum', options: BRANCH_LABELS },
    ],
    load,
};

