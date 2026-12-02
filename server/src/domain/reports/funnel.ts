/**
 * «از متقاضی تا درمان» (phase 2.5, decisions/0138; spend and campaigns, decisions/0302): how the window's enquiries
 * went, by where they came from and by campaign, what they cost, and what the clinic quoted but never started.
 *
 * Rules it guarantees:
 * - a lead counts in the window it was created in, whatever happened to it later; `consulted` is
 *   every lead that reached the consultation (decisions/0137), won ones included;
 * - a rate or a cost with nothing under it is null, never 0;
 * - revenue started is the price of the treatments a won lead's person started from the day the lead was opened
 *   (the quote frozen at the start, else the pinned catalogue's price at its level, as the contract reads it,
 *   patients/contractClauses.ts); each treatment counts for one lead only, the person's latest before it started;
 * - spend is only what the manager wrote on a campaign. A source's spend in the window is the spend of its campaigns
 *   that started in the window; a campaign is judged whole: every lead tied to it and its whole spend, shown while
 *   it overlaps the window (decided by the development team under the owner's go 2026-11-09; to review);
 * - lost revenue is the chosen level's quote, after discount, of offers made in the window that ended
 *   without a treatment (expired, withdrawn, or the person's enquiry was lost) to someone who never
 *   started any treatment but the consultation; nothing is estimated;
 * - «طرح ارائه شد» (decisions/0306) is every treatment file proposed in the window (a proposal replaced by a newer one
 *   of the same file is not counted twice), with its amount and how it ended: accepted, declined, still open, or open
 *   past its validity (expired).
 * Never: read names or sealed fields; every query filters by the clinic.
 */
import { db } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { sourceLabels } from '../crm/sources.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { offerTotal } from '../services/offers.js';
import { levelFor } from '../services/pricing.js';
import { pricedAt } from '../services/unitPrice.js';
import { readDefinition } from '../services/store.js';
import type { FrozenPrice } from '../services/treatmentPrice.js';

/** What a group of enquiries came to and cost. */
export interface GroupCounts {
    leads: number;
    consulted: number;
    won: number;
    lost: number;
    /** Won of all leads, in percent with one decimal; null without leads. */
    rate: number | null;
    /** Rials of the treatments the won leads started. */
    revenue: number;
    /** Rials written on the campaigns behind them. */
    spend: number;
    /** Spend per lead in rials; null without spend or leads. */
    cost_per_lead: number | null;
    /** Spend per started patient in rials; null without spend or a started patient. */
    cost_per_patient: number | null;
}

/** One source's enquiries in the window. */
export interface SourceRow extends GroupCounts {
    source: string;
    label: string;
}

/** One campaign, judged whole. */
export interface CampaignRow extends GroupCounts {
    id: number;
    name: string;
    source: string;
    label: string;
    starts_on: string;
    ends_on: string | null;
}

/** «طرح ارائه شد»: the files proposed in the window and what came of them (rials of the rows' prices). */
export interface ProposalStage {
    proposed: number;
    amount: number;
    accepted: number;
    accepted_amount: number;
    declined: number;
    open: number;
    expired: number;
    /** Accepted of those proposed, in percent with one decimal; null without proposals. */
    rate: number | null;
}

/** The window's funnel. */
export interface Funnel {
    sources: SourceRow[];
    campaigns: CampaignRow[];
    lost_revenue: { offers: number; amount: number };
    proposals: ProposalStage;
}

/** One lead as the funnel reads it. */
export interface LeadFact {
    id: number;
    source: string;
    campaign_id: number | null;
    status: string;
    consulted: boolean;
    patient_id: number | null;
    created_at: Date;
}

/** One started treatment as the funnel reads it. */
export interface StartedFact {
    patient_id: number;
    started_at: Date;
    price: number;
}

const rate = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const per = (spend: number, n: number) => (spend > 0 && n > 0 ? Math.round(spend / n) : null);

/**
 * Which lead each started treatment belongs to: the latest won lead of the same person opened on or before the
 * start. Returns rials by lead id. Pure.
 */
export function revenueByLead(leads: LeadFact[], started: StartedFact[]): Map<number, number> {
    const out = new Map<number, number>();
    const won = leads.filter((l) => l.status === 'won' && l.patient_id).sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    for (const t of started) {
        const lead = won.find((l) => l.patient_id === t.patient_id && l.created_at.getTime() <= t.started_at.getTime());
        if (lead) out.set(lead.id, (out.get(lead.id) ?? 0) + t.price);
    }
    return out;
}

/** The counts of a group of leads with what they brought and what was spent on them. Pure. */
export function groupCounts(leads: LeadFact[], revenue: Map<number, number>, spend: number): GroupCounts {
    const won = leads.filter((l) => l.status === 'won').length;
    return {
        leads: leads.length,
        consulted: leads.filter((l) => l.consulted || l.status === 'won').length,
        won,
        lost: leads.filter((l) => l.status === 'lost').length,
        rate: rate(won, leads.length),
        revenue: leads.reduce((sum, l) => sum + (revenue.get(l.id) ?? 0), 0),
        spend,
        cost_per_lead: per(spend, leads.length),
        cost_per_patient: per(spend, won),
    };
}

/** The lead columns the funnel reads, as facts. */
function leadFacts(clinicId: number) {
    return db().selectFrom('leads').select(['id', 'source', 'campaign_id', 'status', 'consulted_at', 'patient_id', 'created_at']).where('clinic_id', '=', clinicId);
}
const toFact = (r: { id: number; source: string; campaign_id: number | null; status: string; consulted_at: Date | null; patient_id: number | null; created_at: Date }): LeadFact => ({
    id: r.id,
    source: r.source,
    campaign_id: r.campaign_id,
    status: r.status,
    consulted: !!r.consulted_at,
    patient_id: r.patient_id,
    created_at: r.created_at,
});

/**
 * The treatments (but the consultation) that the won leads' people started, priced as the contract reads them: the
 * frozen quote, else the pinned version's level or base price. No side effects.
 */
async function startedTreatments(clinicId: number, leads: LeadFact[]): Promise<StartedFact[]> {
    const patients = [...new Set(leads.flatMap((l) => (l.status === 'won' && l.patient_id ? [l.patient_id] : [])))];
    if (!patients.length) return [];
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select(['t.patient_id', 't.started_at', 't.price', 't.form_data', 't.quantity', 'v.definition'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', 'in', patients)
        .where('s.code', '!=', CONSULTATION_SERVICE)
        .execute();
    return rows.map((t) => {
        const frozen = readJson<FrozenPrice | null>(t.price, null);
        const pricing = readDefinition(t.definition).pricing;
        // Unit price × units (decisions/0304), as the treatment was priced when it started.
        const price = frozen?.total ?? pricedAt(pricing, levelFor(pricing, readJson<Record<string, unknown>>(t.form_data, {})), t.quantity).amount;
        return { patient_id: t.patient_id, started_at: t.started_at, price: Number(price) || 0 };
    });
}

/** The enquiries created in the window, by source, with the spend of the source's campaigns that started in it. */
async function bySource(clinicId: number, from: IsoDate, to: IsoDate, labels: Record<string, string>): Promise<SourceRow[]> {
    const leads = (await leadFacts(clinicId).where('created_at', '>=', zonedInstant(from, 0)).where('created_at', '<', zonedInstant(addDays(to, 1), 0)).execute()).map(toFact);
    const spendRows = await db()
        .selectFrom('lead_campaigns')
        .select(['source', (eb) => eb.fn.sum<number>('spend_rials').as('spend')])
        .where('clinic_id', '=', clinicId)
        .where('starts_on', '>=', from)
        .where('starts_on', '<=', to)
        .groupBy('source')
        .execute();
    const spend = new Map(spendRows.map((r) => [r.source, Number(r.spend ?? 0)]));
    const revenue = revenueByLead(leads, await startedTreatments(clinicId, leads));
    const codes = [...new Set([...leads.map((l) => l.source), ...[...spend.entries()].filter(([, v]) => v > 0).map(([k]) => k)])];
    return codes
        .map((code) => ({ source: code, label: labels[code] ?? code, ...groupCounts(leads.filter((l) => l.source === code), revenue, spend.get(code) ?? 0) }))
        .sort((a, b) => b.leads - a.leads || b.spend - a.spend);
}

const dayText = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

/** The campaigns that overlap the window, each with every lead tied to it and its whole spend. */
async function byCampaign(clinicId: number, from: IsoDate, to: IsoDate, labels: Record<string, string>): Promise<CampaignRow[]> {
    const campaigns = await db()
        .selectFrom('lead_campaigns')
        .select(['id', 'name', 'source', 'starts_on', 'ends_on', 'spend_rials'])
        .where('clinic_id', '=', clinicId)
        .where('starts_on', '<=', to)
        .where((eb) => eb.or([eb('ends_on', 'is', null), eb('ends_on', '>=', from)]))
        .orderBy('starts_on', 'desc')
        .orderBy('id', 'desc')
        .execute();
    if (!campaigns.length) return [];
    const leads = (await leadFacts(clinicId).where('campaign_id', 'in', campaigns.map((c) => c.id)).execute()).map(toFact);
    const revenue = revenueByLead(leads, await startedTreatments(clinicId, leads));
    return campaigns.map((c) => ({
        id: c.id,
        name: c.name,
        source: c.source,
        label: labels[c.source] ?? c.source,
        starts_on: dayText(c.starts_on),
        ends_on: c.ends_on ? dayText(c.ends_on) : null,
        ...groupCounts(leads.filter((l) => l.campaign_id === c.id), revenue, Number(c.spend_rials)),
    }));
}

/** Offers of the window that ended without a treatment, priced as quoted. */
async function lostRevenue(clinicId: number, start: Date, end: Date, today: IsoDate): Promise<Funnel['lost_revenue']> {
    const rows = await db()
        .selectFrom('treatment_offers as o')
        .select(['o.service_version_id', 'o.choice', 'o.discount'])
        .where('o.clinic_id', '=', clinicId)
        .where('o.created_at', '>=', start)
        .where('o.created_at', '<', end)
        .where('o.treatment_id', 'is', null)
        .where((eb) =>
            eb.or([
                eb('o.status', '=', 'withdrawn'),
                eb.and([eb('o.status', 'in', ['open', 'awaiting_approval']), eb('o.valid_until', '<', today)]),
                eb.exists(eb.selectFrom('leads as l').select('l.id').whereRef('l.patient_id', '=', 'o.patient_id').where('l.status', '=', 'lost')),
            ]),
        )
        .where((eb) =>
            eb.not(
                eb.exists(
                    eb
                        .selectFrom('patient_treatments as t')
                        .innerJoin('services as s', 's.id', 't.service_id')
                        .select('t.id')
                        .whereRef('t.patient_id', '=', 'o.patient_id')
                        .where('s.code', '!=', CONSULTATION_SERVICE),
                ),
            ),
        )
        .execute();
    let amount = 0;
    for (const r of rows) amount += await offerTotal(clinicId, { ...r, discount: Number(r.discount) }).catch(() => 0);
    return { offers: rows.length, amount };
}

/** «طرح ارائه شد» in the window: proposals not replaced, by how they ended (decisions/0306). No side effects. */
async function proposalStage(clinicId: number, start: Date, end: Date, today: IsoDate): Promise<ProposalStage> {
    const rows = await db().selectFrom('plan_proposals').select(['status', 'valid_until', 'amount']).where('clinic_id', '=', clinicId).where('proposed_at', '>=', start).where('proposed_at', '<', end).where('status', '!=', 'superseded').execute();
    const open = rows.filter((r) => r.status === 'open');
    const expired = open.filter((r) => dayText(r.valid_until) < today).length;
    const accepted = rows.filter((r) => r.status === 'accepted');
    const sum = (list: typeof rows) => list.reduce((s, r) => s + Number(r.amount), 0);
    return { proposed: rows.length, amount: sum(rows), accepted: accepted.length, accepted_amount: sum(accepted), declined: rows.filter((r) => r.status === 'declined').length, open: open.length - expired, expired, rate: rate(accepted.length, rows.length) };
}

/**
 * The funnel of the window from `from` to `to` (Tehran days, inclusive). No side effects.
 */
export async function leadFunnel(clinicId: number, from: IsoDate, to: IsoDate, today: IsoDate = localDate()): Promise<Funnel> {
    const start = zonedInstant(from, 0);
    const end = zonedInstant(addDays(to, 1), 0);
    const labels = await sourceLabels(clinicId);
    const [sources, campaigns, lost_revenue, proposals] = await Promise.all([bySource(clinicId, from, to, labels), byCampaign(clinicId, from, to, labels), lostRevenue(clinicId, start, end, today), proposalStage(clinicId, start, end, today)]);
    return { sources, campaigns, lost_revenue, proposals };
}

