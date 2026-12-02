/**
 * The «بیماران» dataset (decisions/0341): the patients list (Patients/Index) as rows, with the same search
 * (`q`), ready filter (`filter`) and label (`tag`), and the same facts beside each name.
 *
 * Rules it guarantees: the rows are exactly the list's (patientListQuery and listNarrowing, kind
 * «بیمار», newest first), read in chunks so a clinic of tens of thousands stays a few queries per chunk.
 * Never: read the national code, medical alerts or notes (sealed fields stay out of Excel, owner's go
 * 2026-11-15), or another clinic's patients.
 */
import { LIST_FILTERS, listNarrowing, patientFacts, type ListFilter } from '../patients/list.js';
import { activeTreatmentNames, patientListQuery } from '../patients/patients.js';
import { localDate } from '../../lib/time.js';
import { textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

/** IN lists stay this short, so the facts' queries stay quick on a large clinic. */
const CHUNK = 1000;

const GENDERS = { female: 'زن', male: 'مرد' } as const;

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const filter = (textFilter(filters, 'filter') || null) as ListFilter | null;
    const narrow = await listNarrowing(clinicId, filter, textFilter(filters, 'tag') || null);
    const rows = await patientListQuery(clinicId, textFilter(filters, 'q'), 'patients', narrow)
        .select(['id', 'file_no', 'first_name', 'last_name', 'mobile', 'gender', 'birth_date', 'created_at'])
        .orderBy('id', 'desc')
        .limit(limit)
        .execute();
    const out: DatasetRow[] = [];
    for (let i = 0; i < rows.length; i += CHUNK) {
        const part = rows.slice(i, i + CHUNK);
        const ids = part.map((r) => r.id);
        const [facts, treatments] = await Promise.all([patientFacts(clinicId, ids), activeTreatmentNames(clinicId, ids)]);
        for (const r of part) {
            const f = facts.get(r.id);
            out.push({
                file_no: r.file_no,
                first_name: r.first_name,
                last_name: r.last_name,
                mobile: r.mobile,
                gender: r.gender,
                birth_date: r.birth_date ? String(r.birth_date).slice(0, 10) : null,
                treatments: (treatments.get(r.id) ?? []).join('، ') || null,
                last_visit: f?.last_visit ?? null,
                next_visit: f?.next_visit ?? null,
                balance: f?.balance ?? 0,
                tags: f?.tags.join('، ') || null,
                created_at: localDate(r.created_at),
            });
        }
    }
    return out;
}

/** «بیماران»: who sees the patients list (`patients.view`) sees it; no module needed, like the list. */
export const patientsDataset: Dataset = {
    key: 'patients',
    label: 'بیماران',
    permissions: ['patients.view'],
    module: null,
    columns: [
        { key: 'file_no', label: 'شمارهٔ پرونده', kind: 'number', width: 12 },
        { key: 'first_name', label: 'نام', kind: 'text' },
        { key: 'last_name', label: 'نام خانوادگی', kind: 'text', width: 18 },
        { key: 'mobile', label: 'موبایل', kind: 'text' },
        { key: 'gender', label: 'جنسیت', kind: 'enum', labels: GENDERS, groupable: true, width: 8 },
        { key: 'birth_date', label: 'تاریخ تولد', kind: 'date' },
        { key: 'treatments', label: 'درمان‌های جاری', kind: 'text', width: 28 },
        { key: 'last_visit', label: 'آخرین مراجعه', kind: 'date' },
        { key: 'next_visit', label: 'نوبت بعدی', kind: 'datetime', width: 18 },
        { key: 'balance', label: 'مانده حساب (ریال)', kind: 'money', summable: true, width: 18 },
        { key: 'tags', label: 'برچسب‌ها', kind: 'text', width: 20 },
        { key: 'created_at', label: 'تاریخ ثبت', kind: 'date', groupable: true },
    ],
    filters: [
        { key: 'q', label: 'جستجو', kind: 'text' },
        { key: 'filter', label: 'فیلتر', kind: 'enum', options: LIST_FILTERS },
        { key: 'tag', label: 'برچسب', kind: 'text' },
    ],
    load,
};
