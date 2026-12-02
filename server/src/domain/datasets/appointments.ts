/**
 * The «نوبت‌ها» dataset (decisions/0341): the clinic's appointments as the calendar lists them (daySchedule:
 * every state but `expired`, by start time), for one day (`day`, the calendar's own parameter), a period
 * (`period_from`/`period_to`), a state, a doctor, and only the visits that did not happen (`missed`).
 *
 * Rules it guarantees: only the given clinic's appointments; the fee is the one quoted at booking, else the
 * type's (decisions/0308), in rials; times are the clinic's wall clock.
 * Never: read patients' sealed fields, or change an appointment.
 */
import { db } from '../../db/index.js';
import { hhmm, localMinutes } from '../../lib/time.js';
import { STATUSES } from '../scheduling/types.js';
import { idFilter, rangeFilter, textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

/** `expired` holds are never shown on the calendar, so they are not exported either. */
const { expired: _expired, ...SHOWN_STATUSES } = STATUSES;
/** «نیامده یا لغوشده» (decisions/0345): the visits that did not happen, for reception's weekly report. */
const MISSED = ['no_show', 'cancelled_by_patient', 'cancelled_by_clinic'];

/**
 * The clinic's appointments the filters choose, joined to their patient, type and doctor, before any column is
 * picked: the export reads its columns from it, and a filtered backup (backup/filtered.ts) the ids, so both
 * choose the same rows. No side effects.
 */
export function appointmentsMatching(clinicId: number, filters: FilterValues) {
    let q = db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .leftJoin('staff as s', 's.id', 'a.clinician_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .where('a.clinic_id', '=', clinicId)
        .where('a.status', '!=', 'expired');
    const day = textFilter(filters, 'day');
    if (day) q = q.where('a.day', '=', day);
    const period = rangeFilter(filters, 'period');
    if (period.from) q = q.where('a.day', '>=', period.from);
    if (period.to) q = q.where('a.day', '<=', period.to);
    const status = textFilter(filters, 'status');
    if (status) q = q.where('a.status', '=', status);
    if (filters.missed === true) q = q.where('a.status', 'in', MISSED);
    const clinician = idFilter(filters, 'clinician');
    if (clinician) q = q.where('a.clinician_id', '=', clinician);
    return q;
}

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const q = appointmentsMatching(clinicId, filters).select(['a.day', 'a.starts_at', 'a.ends_at', 'a.status', 'a.note', 'p.file_no', 'p.first_name', 'p.last_name', 'p.mobile', 't.name as type_name', 'u.name as clinician', (eb) => eb.fn.coalesce('a.fee', 't.fee').as('fee')]);
    const rows = await q.orderBy('a.starts_at').orderBy('a.id').limit(limit).execute();
    return rows.map((r) => ({
        day: String(r.day).slice(0, 10),
        start: hhmm(localMinutes(r.starts_at)),
        end: hhmm(localMinutes(r.ends_at)),
        file_no: r.file_no,
        patient: `${r.first_name} ${r.last_name}`.trim(),
        mobile: r.mobile,
        type: r.type_name,
        clinician: r.clinician,
        status: r.status,
        fee: r.fee === null ? null : Number(r.fee),
        note: r.note,
    }));
}

/** «نوبت‌ها»: who sees the calendar (`appointments.view`), with the full clinic (`clinic` module), like the calendar. */
export const appointmentsDataset: Dataset = {
    key: 'appointments',
    label: 'نوبت‌ها',
    permissions: ['appointments.view'],
    module: 'clinic',
    columns: [
        { key: 'day', label: 'تاریخ', kind: 'date', groupable: true },
        { key: 'start', label: 'ساعت شروع', kind: 'text', width: 10 },
        { key: 'end', label: 'ساعت پایان', kind: 'text', width: 10 },
        { key: 'file_no', label: 'شمارهٔ پرونده', kind: 'number', width: 12 },
        { key: 'patient', label: 'بیمار', kind: 'text', width: 22 },
        { key: 'mobile', label: 'موبایل', kind: 'text' },
        { key: 'type', label: 'نوع نوبت', kind: 'text', groupable: true, width: 20 },
        { key: 'clinician', label: 'پزشک', kind: 'text', groupable: true, width: 18 },
        { key: 'status', label: 'وضعیت', kind: 'enum', labels: SHOWN_STATUSES, groupable: true, width: 16 },
        { key: 'fee', label: 'هزینهٔ ویزیت (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'note', label: 'یادداشت', kind: 'text', width: 30 },
    ],
    filters: [
        { key: 'day', label: 'روز', kind: 'date' },
        { key: 'period', label: 'بازه', kind: 'date_range' },
        { key: 'status', label: 'وضعیت', kind: 'enum', options: SHOWN_STATUSES },
        { key: 'clinician', label: 'پزشک', kind: 'staff' },
        { key: 'missed', label: 'فقط نیامده‌ها و لغوشده‌ها', kind: 'bool' },
    ],
    load,
};
