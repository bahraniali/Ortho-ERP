/**
 * The «پرداخت‌ها» dataset (decisions/0341): money patients paid or sent, as the finance page lists it
 * («پرداخت‌های اخیر» and the transfers waiting for review), newest first, over a period (`period_from`/
 * `period_to`, by the day it was paid, else recorded), a method and a state.
 *
 * Rules it guarantees: without a state asked, only payments that are or were money (paid, a cheque waiting
 * to clear, a transfer waiting for review, a rejected transfer); gateway attempts that never paid
 * (pending, failed, cancelled) are noise to finance and left out, as on the page. Amounts in rials.
 * Never: read another clinic's payments, or change one.
 */
import { db, sql } from '../../db/index.js';
import { addDays, localDate, zonedInstant } from '../../lib/time.js';
import { METHOD_LABELS, OUTSIDE_METHOD_LABELS, PAYMENT_STATUSES } from '../payments/payments.js';
import { rangeFilter, textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

const METHODS = { ...METHOD_LABELS, ...OUTSIDE_METHOD_LABELS };
const RECORDED = ['paid', 'held', 'submitted', 'rejected'];
/** The day a payment counts on: when it was paid, else when it was recorded (a transfer still under review). */
const PAID_OR_RECORDED = sql<Date>`COALESCE(p.paid_at, p.created_at)`;

/**
 * The clinic's payments the filters choose, joined to their patient, before any column is picked: the export reads
 * its columns from it, and a filtered backup (backup/filtered.ts) the ids, so both choose the same rows.
 */
export function paymentsMatching(clinicId: number, filters: FilterValues) {
    let q = db().selectFrom('payments as p').innerJoin('patients as pt', 'pt.id', 'p.patient_id').where('p.clinic_id', '=', clinicId);
    const status = textFilter(filters, 'status');
    q = status ? q.where('p.status', '=', status) : q.where('p.status', 'in', RECORDED);
    const method = textFilter(filters, 'method');
    if (method) q = q.where('p.method', '=', method);
    const period = rangeFilter(filters, 'period');
    if (period.from) q = q.where(PAID_OR_RECORDED, '>=', zonedInstant(period.from, 0));
    if (period.to) q = q.where(PAID_OR_RECORDED, '<', zonedInstant(addDays(period.to, 1), 0));
    return q;
}

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const q = paymentsMatching(clinicId, filters).select(['p.id', 'p.amount', 'p.method', 'p.status', 'p.ref_id', 'p.tracking_code', 'p.reference', 'p.note', 'p.paid_at', 'p.created_at', 'pt.file_no', 'pt.first_name', 'pt.last_name', 'pt.mobile']);
    const rows = await q.orderBy('p.id', 'desc').limit(limit).execute();
    return rows.map((r) => ({
        day: localDate(r.paid_at ?? r.created_at),
        paid_at: r.paid_at,
        file_no: r.file_no,
        patient: `${r.first_name} ${r.last_name}`.trim(),
        mobile: r.mobile,
        amount: Number(r.amount),
        method: r.method,
        status: r.status,
        reference: r.ref_id ?? r.tracking_code ?? r.reference,
        note: r.note,
    }));
}

/** «پرداخت‌ها»: who opens the finance page (`payments.record` or `payments.review`), with the full clinic. */
export const paymentsDataset: Dataset = {
    key: 'payments',
    label: 'پرداخت‌ها',
    permissions: ['payments.record', 'payments.review'],
    module: 'clinic',
    columns: [
        { key: 'day', label: 'تاریخ', kind: 'date', groupable: true },
        { key: 'paid_at', label: 'زمان پرداخت', kind: 'datetime', width: 18 },
        { key: 'file_no', label: 'شمارهٔ پرونده', kind: 'number', width: 12 },
        { key: 'patient', label: 'بیمار', kind: 'text', width: 22 },
        { key: 'mobile', label: 'موبایل', kind: 'text' },
        { key: 'amount', label: 'مبلغ (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'method', label: 'روش', kind: 'enum', labels: METHODS, groupable: true, width: 20 },
        { key: 'status', label: 'وضعیت', kind: 'enum', labels: PAYMENT_STATUSES, groupable: true, width: 18 },
        { key: 'reference', label: 'شمارهٔ پیگیری', kind: 'text', width: 18 },
        { key: 'note', label: 'یادداشت', kind: 'text', width: 30 },
    ],
    filters: [
        { key: 'period', label: 'بازه', kind: 'date_range' },
        { key: 'method', label: 'روش', kind: 'enum', options: METHODS },
        { key: 'status', label: 'وضعیت', kind: 'enum', options: PAYMENT_STATUSES },
    ],
    load,
};
