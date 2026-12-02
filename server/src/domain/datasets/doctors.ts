/**
 * The «کارکرد پزشکان» dataset (decisions/0345): one row per doctor for a period (`period_from`/`period_to`,
 * the last 30 days when none is given): finished visits, no-shows, treatments started and consultations,
 * what their work collected and what they earned by their rule. The owner's «عملکرد هر پزشک» and finance's
 * «کارکرد و تسویهٔ پزشکان» read it.
 *
 * Rules it guarantees: counted in SQL per doctor (one query per figure, never a row per visit in memory);
 * the money is «کارکرد پزشکان»'s own earningsBoard for the same period, so the report and that page always
 * agree; every active doctor of the clinic has a row, with zeros when they did nothing; `doctor` keeps one.
 * Never: read another clinic's records, or show money to anyone without `payments.adjust` (its permission).
 */
import { db } from '../../db/index.js';
import { addDays, dayRange, localDate, type IsoDate } from '../../lib/time.js';
import { earningsBoard } from '../payments/earnings.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { idFilter, rangeFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

/** The period when none is asked: the same 30 days as «خانه» and «کارکرد من» open with. */
const DEFAULT_DAYS = 30;

type Counts = Map<number, number>;

async function visitCounts(clinicId: number, from: IsoDate, to: IsoDate, status: string): Promise<Counts> {
    const rows = await db()
        .selectFrom('appointments')
        .select(['clinician_id', (eb) => eb.fn.countAll<number>().as('n')])
        .where('clinic_id', '=', clinicId)
        .where('status', '=', status)
        .where('day', '>=', from)
        .where('day', '<=', to)
        .where('clinician_id', 'is not', null)
        .groupBy('clinician_id')
        .execute();
    return new Map(rows.map((r) => [Number(r.clinician_id), Number(r.n)]));
}

async function treatmentCounts(clinicId: number, from: IsoDate, to: IsoDate, consultation: boolean): Promise<Counts> {
    const [start, end] = dayRange(from, to);
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['t.clinician_id', (eb) => eb.fn.countAll<number>().as('n')])
        .where('t.clinic_id', '=', clinicId)
        .where('t.started_at', '>=', start)
        .where('t.started_at', '<', end)
        .where('t.clinician_id', 'is not', null)
        .where('s.code', consultation ? '=' : '!=', CONSULTATION_SERVICE)
        .groupBy('t.clinician_id')
        .execute();
    return new Map(rows.map((r) => [Number(r.clinician_id), Number(r.n)]));
}

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const period = rangeFilter(filters, 'period');
    const to = period.to ?? localDate();
    const from = period.from ?? addDays(to, -(DEFAULT_DAYS - 1));
    if (to < from) return [];
    const only = idFilter(filters, 'doctor') ?? undefined;
    const [board, visits, missed, started, consultations] = await Promise.all([
        earningsBoard(clinicId, from, to, only),
        visitCounts(clinicId, from, to, 'completed'),
        visitCounts(clinicId, from, to, 'no_show'),
        treatmentCounts(clinicId, from, to, false),
        treatmentCounts(clinicId, from, to, true),
    ]);
    return board.doctors.slice(0, limit).map((d) => ({
        doctor: d.name,
        visits: visits.get(d.staff_id) ?? 0,
        no_shows: missed.get(d.staff_id) ?? 0,
        started: started.get(d.staff_id) ?? 0,
        consultations: consultations.get(d.staff_id) ?? 0,
        collected: d.work.collected,
        earning: d.earning.total,
    }));
}

/** «کارکرد پزشکان»: money per doctor, so finance's and the owner's (`payments.adjust`, like «کارکرد پزشکان»). */
export const doctorsDataset: Dataset = {
    key: 'doctors',
    label: 'کارکرد پزشکان',
    permissions: ['payments.adjust'],
    module: 'clinic',
    columns: [
        { key: 'doctor', label: 'پزشک', kind: 'text', groupable: true, width: 20 },
        { key: 'visits', label: 'ویزیت انجام‌شده', kind: 'number', summable: true, width: 14 },
        { key: 'no_shows', label: 'عدم حضور', kind: 'number', summable: true },
        { key: 'started', label: 'درمان شروع‌شده', kind: 'number', summable: true, width: 14 },
        { key: 'consultations', label: 'مشاوره', kind: 'number', summable: true },
        { key: 'collected', label: 'دریافتی کار پزشک (ریال)', kind: 'money', summable: true, width: 20 },
        { key: 'earning', label: 'سهم پزشک (ریال)', kind: 'money', summable: true, width: 18 },
    ],
    filters: [
        { key: 'period', label: 'بازه', kind: 'date_range' },
        { key: 'doctor', label: 'پزشک', kind: 'staff' },
    ],
    load,
};
