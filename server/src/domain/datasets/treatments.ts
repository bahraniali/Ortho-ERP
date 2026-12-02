/**
 * The «درمان‌ها» dataset (decisions/0341): the clinic's treatments as finance's list «سود هر درمان»
 * (TreatmentProfit, earnings.treatments) shows them, through its own treatmentProfits with its `status`
 * parameter: each treatment's billed, collected, material and lab cost and margin, in rials.
 *
 * Rules it guarantees: the same rows, order and figures as the page (newest first).
 * Never: read another clinic's treatments, or change one. The money columns are why it needs
 * `payments.adjust` like the page; a money-free treatments list for doctors is phase 4's to add.
 */
import { treatmentProfits } from '../payments/treatmentProfit.js';
import { TREATMENT_STATUS } from '../patients/generated.js';
import { localDate } from '../../lib/time.js';
import { textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const rows = await treatmentProfits(clinicId, textFilter(filters, 'status'), limit);
    return rows.map((t) => ({
        patient: t.patient.name,
        service: t.service,
        doctor: t.doctor,
        status: t.status,
        started_at: localDate(t.started_at),
        billed: t.billed,
        collected: t.collected,
        materials: t.materials,
        lab: t.lab,
        margin: t.margin,
    }));
}

/** «درمان‌ها»: finance's (`payments.adjust`), with the full clinic, like «سود هر درمان». */
export const treatmentsDataset: Dataset = {
    key: 'treatments',
    label: 'درمان‌ها',
    permissions: ['payments.adjust'],
    module: 'clinic',
    columns: [
        { key: 'patient', label: 'بیمار', kind: 'text', width: 22 },
        { key: 'service', label: 'درمان', kind: 'text', groupable: true, width: 24 },
        { key: 'doctor', label: 'پزشک', kind: 'text', groupable: true, width: 18 },
        { key: 'status', label: 'وضعیت', kind: 'enum', labels: TREATMENT_STATUS, groupable: true },
        { key: 'started_at', label: 'تاریخ شروع', kind: 'date', groupable: true },
        { key: 'billed', label: 'صورت‌حساب‌شده (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'collected', label: 'دریافت‌شده (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'materials', label: 'هزینهٔ مواد (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'lab', label: 'هزینهٔ لابراتوار (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'margin', label: 'حاشیهٔ سود (ریال)', kind: 'money', summable: true, width: 18 },
    ],
    filters: [{ key: 'status', label: 'وضعیت', kind: 'enum', options: TREATMENT_STATUS }],
    load,
};
