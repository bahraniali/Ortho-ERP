/**
 * The «طرح‌های درمان ارائه‌شده» dataset (decisions/0345): the treatment plans proposed to patients
 * (plan_proposals, decisions/0306) and how each ended, for «پذیرش طرح درمان». Filters: `period_from`/
 * `period_to` (the day it was proposed) and `status`.
 *
 * Rules it guarantees: a proposal replaced by a newer one is left out, as «از متقاضی تا درمان» leaves it
 * out; an open proposal past its day reads `expired`, so the counts here and the funnel's agree; amounts in
 * rials as proposed (before and after the patient's share).
 * Never: read another clinic's proposals, or change one.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, zonedInstant } from '../../lib/time.js';
import { rangeFilter, textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

const STATES = { open: 'در انتظار پاسخ', accepted: 'پذیرفته شد', declined: 'رد شد', expired: 'منقضی' } as const;

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const today = localDate();
    let q = db()
        .selectFrom('plan_proposals as pp')
        .innerJoin('patients as p', 'p.id', 'pp.patient_id')
        .leftJoin('users as u', 'u.id', 'pp.proposed_by')
        .select(['pp.status', 'pp.valid_until', 'pp.amount', 'pp.payable', 'pp.proposed_at', 'p.file_no', 'p.first_name', 'p.last_name', 'u.name as proposer'])
        .where('pp.clinic_id', '=', clinicId)
        .where('pp.status', '!=', 'superseded');
    const period = rangeFilter(filters, 'period');
    if (period.from) q = q.where('pp.proposed_at', '>=', zonedInstant(period.from, 0));
    if (period.to) q = q.where('pp.proposed_at', '<', zonedInstant(addDays(period.to, 1), 0));
    const status = textFilter(filters, 'status');
    if (status === 'open') q = q.where('pp.status', '=', 'open').where('pp.valid_until', '>=', today);
    else if (status === 'expired') q = q.where('pp.status', '=', 'open').where('pp.valid_until', '<', today);
    else if (status) q = q.where('pp.status', '=', status);
    const rows = await q.orderBy('pp.proposed_at', 'desc').orderBy('pp.id', 'desc').limit(limit).execute();
    return rows.map((r) => ({
        proposed_on: localDate(r.proposed_at),
        file_no: r.file_no,
        patient: `${r.first_name} ${r.last_name}`.trim(),
        status: r.status === 'open' && String(r.valid_until).slice(0, 10) < today ? 'expired' : r.status,
        amount: Number(r.amount),
        payable: Number(r.payable),
        proposer: r.proposer,
    }));
}

/** «طرح‌های ارائه‌شده»: the practice's figures (`reports.view`), with the full clinic, like «از متقاضی تا درمان». */
export const proposalsDataset: Dataset = {
    key: 'proposals',
    label: 'طرح‌های درمان ارائه‌شده',
    permissions: ['reports.view'],
    module: 'clinic',
    columns: [
        { key: 'proposed_on', label: 'تاریخ ارائه', kind: 'date', groupable: true },
        { key: 'file_no', label: 'شمارهٔ پرونده', kind: 'number', width: 12 },
        { key: 'patient', label: 'بیمار', kind: 'text', width: 22 },
        { key: 'status', label: 'نتیجه', kind: 'enum', labels: STATES, groupable: true, width: 16 },
        { key: 'amount', label: 'مبلغ طرح (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'payable', label: 'سهم بیمار (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'proposer', label: 'ارائه‌دهنده', kind: 'text', groupable: true, width: 18 },
    ],
    filters: [
        { key: 'period', label: 'بازه', kind: 'date_range' },
        { key: 'status', label: 'نتیجه', kind: 'enum', options: STATES },
    ],
    load,
};
