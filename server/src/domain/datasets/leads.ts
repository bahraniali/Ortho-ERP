/**
 * The «متقاضیان» dataset (decisions/0341): reception's list of enquiries (Leads/Index, list view) as rows,
 * through the list's own listLeads with its parameters: `status` (default every open step), `tag`, `q`
 * and `due`, and the day it was recorded (`created_from`/`created_to`, for the reports, decisions/0345).
 *
 * Rules it guarantees: the same rows and order as the list (due follow-ups first, then the newest); the
 * source is written with the clinic's own label (sources.ts).
 * Never: read another clinic's leads, or change a lead.
 */
import { LEAD_STATUSES, listLeads } from '../crm/leads.js';
import { sourceLabels } from '../crm/sources.js';
import { localDate } from '../../lib/time.js';
import { rangeFilter, textFilter } from './filters.js';
import type { Dataset, DatasetRow, FilterValues } from './types.js';

async function load(clinicId: number, filters: FilterValues, limit: number): Promise<DatasetRow[]> {
    const [rows, sources] = await Promise.all([
        listLeads(clinicId, { status: textFilter(filters, 'status'), tag: textFilter(filters, 'tag'), q: textFilter(filters, 'q'), due: filters.due === true, created: rangeFilter(filters, 'created') }, localDate(), limit),
        sourceLabels(clinicId),
    ]);
    return rows.map((r) => ({
        name: r.name,
        mobile: r.mobile,
        status: r.status,
        source: sources[r.source] ?? r.source,
        services: r.services.map((s) => s.name).join('، ') || null,
        interest: r.interest,
        next_follow_up_on: r.next_follow_up_on ? String(r.next_follow_up_on).slice(0, 10) : null,
        assigned: r.assigned_name,
        former_patient: r.former_patient,
        tags: r.tags.join('، ') || null,
        created_at: localDate(r.created_at),
    }));
}

/** «متقاضیان»: who sees the leads list (`patients.view`), with the full clinic (`clinic` module), like the list. */
export const leadsDataset: Dataset = {
    key: 'leads',
    label: 'متقاضیان',
    permissions: ['patients.view'],
    module: 'clinic',
    columns: [
        { key: 'name', label: 'نام', kind: 'text', width: 22 },
        { key: 'mobile', label: 'موبایل', kind: 'text' },
        { key: 'status', label: 'وضعیت', kind: 'enum', labels: LEAD_STATUSES, groupable: true, width: 16 },
        { key: 'source', label: 'منبع', kind: 'text', groupable: true, width: 18 },
        { key: 'services', label: 'درمان مورد نظر', kind: 'text', width: 24 },
        { key: 'interest', label: 'توضیح', kind: 'text', width: 28 },
        { key: 'next_follow_up_on', label: 'پیگیری بعدی', kind: 'date' },
        { key: 'assigned', label: 'مسئول پیگیری', kind: 'text', groupable: true, width: 18 },
        { key: 'former_patient', label: 'بیمار قبلی', kind: 'bool', groupable: true, width: 10 },
        { key: 'tags', label: 'برچسب‌ها', kind: 'text', width: 20 },
        { key: 'created_at', label: 'تاریخ ثبت', kind: 'date', groupable: true },
    ],
    filters: [
        { key: 'status', label: 'وضعیت', kind: 'enum', options: LEAD_STATUSES },
        { key: 'tag', label: 'برچسب', kind: 'text' },
        { key: 'q', label: 'جستجو', kind: 'text' },
        { key: 'due', label: 'فقط پیگیری‌های امروز', kind: 'bool' },
        { key: 'created', label: 'تاریخ ثبت', kind: 'date_range' },
    ],
    load,
};
