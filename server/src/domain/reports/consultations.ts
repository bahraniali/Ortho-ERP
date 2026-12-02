/**
 * «گزارش مشاوره‌ها» (decisions/0236, owner's ask 2026-11-03: «دلایل از دست رفتن فروش گزارش‌پذیر باشد»):
 * how the window's consultations went and why sales were lost.
 * - the funnel: new, reached the consultation, started, deferred, withdrew, still open;
 * - the reasons of withdrawals and deferrals, with the revenue each withdrawal reason lost;
 * - the same counts by source, treatment, consultation doctor and follow-up owner;
 * - timing: days from the enquiry to the consultation and from the consultation to the decision;
 * - deferred consultations: who returns in the next 30 days, and how many returned ones started.
 *
 * Rules it guarantees:
 * - a consultation counts in the window it was opened in, whatever happened to it later (as «از متقاضی تا
 *   درمان», decisions/0138); `kind` narrows to newcomers or former patients (`former_patient`, decisions/0234);
 * - lost revenue is only real offers: the chosen level's quote, after discount, of offers made to the person
 *   since the consultation opened that never became a treatment; nothing is estimated (owner's rule);
 * - a rate or an average with nothing under it is null, never 0.
 * Never: read sealed fields (notes); show names except in the deferred list, which reception works from.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { sourceLabels } from '../crm/sources.js';
import { reasonLabels } from '../crm/outcomeReasons.js';
import { offerTotal } from '../services/offers.js';

/** Which consultations the report reads. */
export const CONSULTATION_KINDS = { all: 'همه', new: 'بیمار جدید', former: 'بیمار قبلی' } as const;
export type ConsultationKind = keyof typeof CONSULTATION_KINDS;

/** Counts of one group of consultations. */
export interface Counts {
    leads: number;
    consulted: number;
    won: number;
    deferred: number;
    lost: number;
    /** Started of all, percent with one decimal; null without consultations. */
    rate: number | null;
}

/** One row of a breakdown. */
export interface GroupRow extends Counts {
    key: string;
    label: string;
}

/** One reason with how often it was given and, for withdrawals, the revenue it lost. */
export interface ReasonRow {
    code: string;
    label: string;
    count: number;
    /** Of all consultations closed with this outcome, percent with one decimal. */
    share: number;
    /** Rials of real offers that never became treatments; 0 for deferrals. */
    lost_revenue: number;
}

type Row = {
    id: number;
    name: string;
    source: string;
    status: string;
    outcome_reason: string | null;
    assigned_to: number | null;
    patient_id: number | null;
    created_at: Date;
    consulted_at: Date | null;
    next_follow_up_on: string | null;
    returned_on: string | null;
};

const rate = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const DAY = 86_400_000;

/** Count one group: «reached the consultation» includes the started ones, as the funnel does. */
function count(rows: Row[]): Counts {
    const won = rows.filter((r) => r.status === 'won').length;
    return {
        leads: rows.length,
        consulted: rows.filter((r) => r.consulted_at || r.status === 'won').length,
        won,
        deferred: rows.filter((r) => r.status === 'deferred').length,
        lost: rows.filter((r) => r.status === 'lost').length,
        rate: rate(won, rows.length),
    };
}

/** Rows grouped by a key (a consultation may sit in several groups, e.g. two treatments), largest first. */
function groupBy(rows: Row[], keysOf: (r: Row) => Array<{ key: string; label: string }>): GroupRow[] {
    const groups = new Map<string, { label: string; rows: Row[] }>();
    for (const r of rows) for (const k of keysOf(r)) groups.set(k.key, { label: k.label, rows: [...(groups.get(k.key)?.rows ?? []), r] });
    return [...groups.entries()].map(([key, g]) => ({ key, label: g.label, ...count(g.rows) })).sort((a, b) => b.leads - a.leads);
}

/** Average of whole days, one decimal, or null. */
const average = (days: number[]) => (days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null);

/**
 * The report for consultations opened from `from` to `to` (Tehran days, inclusive), of one kind. Inputs: the
 * clinic, the window, the kind, and today (for the deferred list). No side effects.
 */
export async function consultationReport(clinicId: number, from: IsoDate, to: IsoDate, kind: ConsultationKind = 'all', today: IsoDate = localDate()) {
    let q = db()
        .selectFrom('leads')
        .select(['id', 'name', 'source', 'status', 'outcome_reason', 'assigned_to', 'patient_id', 'created_at', 'consulted_at', 'next_follow_up_on', 'returned_on'])
        .where('clinic_id', '=', clinicId)
        .where('created_at', '>=', zonedInstant(from, 0))
        .where('created_at', '<', zonedInstant(addDays(to, 1), 0));
    if (kind !== 'all') q = q.where('former_patient', '=', kind === 'former' ? 1 : 0);
    const rows: Row[] = await q.execute();
    const ids = rows.length ? rows.map((r) => r.id) : [0];
    const [services, doctors, owners, decided, labels, sources] = await Promise.all([
        db().selectFrom('lead_services as ls').innerJoin('services as s', 's.id', 'ls.service_id').select(['ls.lead_id', 's.id', 's.name']).where('ls.clinic_id', '=', clinicId).where('ls.lead_id', 'in', ids).execute(),
        // The doctor of each consultation's latest visit (decisions/0233).
        db()
            .selectFrom('appointments as a')
            .innerJoin('staff as st', 'st.id', 'a.clinician_id')
            .innerJoin('users as u', 'u.id', 'st.user_id')
            .select(['a.lead_id', 'a.starts_at', 'st.id as staff_id', 'u.name'])
            .where('a.clinic_id', '=', clinicId)
            .where('a.lead_id', 'in', ids)
            .orderBy('a.starts_at')
            .execute(),
        db().selectFrom('users').select(['id', 'name']).where('id', 'in', [0, ...rows.map((r) => r.assigned_to ?? 0)]).execute(),
        // When each decided consultation was decided: its latest status change.
        db().selectFrom('lead_notes').select(['lead_id', (eb) => eb.fn.max('created_at').as('at')]).where('clinic_id', '=', clinicId).where('kind', '=', 'status').where('lead_id', 'in', ids).groupBy('lead_id').execute(),
        reasonLabels(clinicId),
        sourceLabels(clinicId),
    ]);
    const doctorOf = new Map(doctors.map((d) => [d.lead_id!, { key: `d${d.staff_id}`, label: d.name }]));
    const decidedAt = new Map(decided.map((d) => [d.lead_id, new Date(d.at as Date)]));

    return {
        funnel: { ...count(rows), open: rows.filter((r) => ['new', 'contacted', 'booked', 'consulted'].includes(r.status)).length },
        reasons: {
            lost: await reasonRows(clinicId, rows.filter((r) => r.status === 'lost'), labels, true),
            deferred: await reasonRows(clinicId, rows.filter((r) => r.status === 'deferred'), labels, false),
        },
        by: {
            source: groupBy(rows, (r) => [{ key: r.source, label: sources[r.source] ?? r.source }]),
            treatment: groupBy(rows, (r) => {
                const mine = services.filter((s) => s.lead_id === r.id);
                return mine.length ? mine.map((s) => ({ key: `s${s.id}`, label: s.name })) : [{ key: 'none', label: 'درمان انتخاب نشده' }];
            }),
            doctor: groupBy(rows, (r) => [doctorOf.get(r.id) ?? { key: 'none', label: 'بدون ویزیت مشاوره' }]),
            owner: groupBy(rows, (r) => [r.assigned_to ? { key: `u${r.assigned_to}`, label: owners.find((o) => o.id === r.assigned_to)?.name ?? '—' } : { key: 'none', label: 'بدون مسئول' }]),
        },
        timing: {
            to_consultation: average(rows.filter((r) => r.consulted_at).map((r) => (r.consulted_at!.getTime() - r.created_at.getTime()) / DAY)),
            to_decision: average(rows.filter((r) => r.consulted_at && ['won', 'deferred', 'lost'].includes(r.status) && decidedAt.has(r.id)).map((r) => Math.max(0, decidedAt.get(r.id)!.getTime() - r.consulted_at!.getTime()) / DAY)),
        },
        deferred: await deferredView(clinicId, today, labels),
    };
}

/** The reasons of one outcome, most given first; withdrawals with the revenue their offers lost. */
async function reasonRows(clinicId: number, rows: Row[], labels: Record<string, string>, withRevenue: boolean): Promise<ReasonRow[]> {
    const groups = new Map<string, Row[]>();
    for (const r of rows) groups.set(r.outcome_reason ?? 'other', [...(groups.get(r.outcome_reason ?? 'other') ?? []), r]);
    const out: ReasonRow[] = [];
    for (const [code, list] of groups) {
        out.push({ code, label: labels[code] ?? code, count: list.length, share: rate(list.length, rows.length) ?? 0, lost_revenue: withRevenue ? await lostRevenue(clinicId, list) : 0 });
    }
    return out.sort((a, b) => b.count - a.count);
}

/** The quotes of offers made to these people since their consultation opened that never became a treatment. */
async function lostRevenue(clinicId: number, rows: Row[]): Promise<number> {
    let total = 0;
    for (const r of rows.filter((x) => x.patient_id)) {
        const offers = await db()
            .selectFrom('treatment_offers')
            .select(['service_version_id', 'choice', 'discount'])
            .where('clinic_id', '=', clinicId)
            .where('patient_id', '=', r.patient_id!)
            .where('treatment_id', 'is', null)
            .where('created_at', '>=', r.created_at)
            .execute();
        for (const o of offers) total += await offerTotal(clinicId, { ...o, discount: Number(o.discount) }).catch(() => 0);
    }
    return total;
}

/** Who returns in the next 30 days, and how many came back on their return day and then started. */
async function deferredView(clinicId: number, today: IsoDate, labels: Record<string, string>) {
    const [upcoming, returned] = await Promise.all([
        db()
            .selectFrom('leads')
            .select(['id', 'name', 'next_follow_up_on', 'outcome_reason', 'interest'])
            .where('clinic_id', '=', clinicId)
            .where('status', '=', 'deferred')
            .where('next_follow_up_on', '<=', addDays(today, 30))
            .orderBy('next_follow_up_on')
            .limit(100)
            .execute(),
        db().selectFrom('leads').select(['status']).where('clinic_id', '=', clinicId).where('returned_on', 'is not', null).execute(),
    ]);
    return {
        upcoming: upcoming.map((l) => ({ id: l.id, name: l.name, return_on: l.next_follow_up_on, reason: l.outcome_reason ? labels[l.outcome_reason] ?? l.outcome_reason : null, interest: l.interest })),
        returned: returned.length,
        returned_won: returned.filter((r) => r.status === 'won').length,
    };
}
