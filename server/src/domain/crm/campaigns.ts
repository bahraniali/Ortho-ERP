/**
 * Advertising campaigns («کمپین‌ها», decisions/0302, owner's go 2026-11-09): what the clinic ran (a Divar ad, an
 * Instagram page, a billboard), on which source, between which days and for how much, so the report can say what a
 * lead and a started patient cost (reports/funnel.ts).
 *
 * Rules it guarantees:
 * - a campaign belongs to one clinic and runs on one of its sources; its spend is whole rials, written by the
 *   manager (`settings.manage`) and audited with the amounts (no names of people are involved);
 * - a lead tied to a campaign takes the campaign's source, so the per-source and per-campaign counts never disagree;
 * - a finished campaign is switched off, never deleted: leads point at it and the report reads it.
 * Never: estimate a spend, or let one clinic see or use another's campaigns.
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { clinicSources } from './sources.js';

/** One campaign as the screens show it. */
export interface CampaignView {
    id: number;
    name: string;
    source: string;
    starts_on: string;
    ends_on: string | null;
    spend_rials: number;
    is_active: boolean;
    /** Leads tied to it, whenever they came. */
    leads: number;
}

const day = z.string().refine(isIsoDate, 'تاریخ معتبر نیست.');
const campaignSchema = z
    .object({
        name: z.string().trim().min(2, 'نام کمپین را بنویسید.').max(120),
        source: z.string().trim().min(1, 'منبع را انتخاب کنید.').max(20),
        starts_on: day,
        ends_on: day.nullable().optional().transform((v) => v || null),
        spend_rials: z.coerce.number().int('مبلغ را به ریال و بدون اعشار بنویسید.').min(0).max(MAX_AMOUNT_RIALS).default(0),
        is_active: z.boolean().default(true),
    })
    .refine((v) => !v.ends_on || v.ends_on >= v.starts_on, { path: ['ends_on'], message: 'پایان کمپین پیش از شروع آن است.' });

const dayText = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

/** The clinic's campaigns, the running ones first, then the newest. No side effects. */
export async function listCampaigns(clinicId: number): Promise<CampaignView[]> {
    const rows = await db()
        .selectFrom('lead_campaigns as c')
        .leftJoin((eb) => eb.selectFrom('leads').select(['campaign_id', (x) => x.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).where('campaign_id', 'is not', null).groupBy('campaign_id').as('l'), (j) => j.onRef('l.campaign_id', '=', 'c.id'))
        .select(['c.id', 'c.name', 'c.source', 'c.starts_on', 'c.ends_on', 'c.spend_rials', 'c.is_active', 'l.n'])
        .where('c.clinic_id', '=', clinicId)
        .orderBy('c.is_active', 'desc')
        .orderBy('c.starts_on', 'desc')
        .orderBy('c.id', 'desc')
        .execute();
    return rows.map((r) => ({ id: r.id, name: r.name, source: r.source, starts_on: dayText(r.starts_on), ends_on: r.ends_on ? dayText(r.ends_on) : null, spend_rials: Number(r.spend_rials), is_active: !!r.is_active, leads: Number(r.n ?? 0) }));
}

/** The campaigns a lead may be tied to now (switched on), for the lead form. No side effects. */
export async function activeCampaigns(clinicId: number): Promise<Array<{ id: number; name: string; source: string }>> {
    return db().selectFrom('lead_campaigns').select(['id', 'name', 'source']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('starts_on', 'desc').orderBy('id', 'desc').execute();
}

/** Throws ValidationError('source') when the source is not one of the clinic's. */
async function assertSource(clinicId: number, code: string): Promise<void> {
    if (!(await clinicSources(clinicId)).some((s) => s.code === code)) throw ValidationError.of('source', 'این منبع در فهرست مطب نیست.');
}

/**
 * Add a campaign. Errors: 422 for a bad field or a source the clinic does not have. Result: its id.
 * Side effects: audit `campaign.created` (source and spend).
 */
export async function createCampaign(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(campaignSchema, input);
    await assertSource(clinicId, v.source);
    const r = await db()
        .insertInto('lead_campaigns')
        .values({ clinic_id: clinicId, name: v.name, source: v.source, starts_on: v.starts_on, ends_on: v.ends_on, spend_rials: v.spend_rials, is_active: v.is_active ? 1 : 0, created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('campaign.created', { type: 'lead_campaign', id }, { source: v.source, spend_rials: v.spend_rials });
    return id;
}

/**
 * Change a campaign: its words, days, spend or switch. Changing the source moves its leads with it, so they keep
 * the campaign's source. Errors: 404, 422 as `createCampaign`. Side effects: audit `campaign.updated` (old and new
 * spend), the leads' source.
 */
export async function updateCampaign(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const before = await db().selectFrom('lead_campaigns').select(['source', 'spend_rials']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!before) throw new HttpError(404);
    const v = parse(campaignSchema, input);
    await assertSource(clinicId, v.source);
    await db().updateTable('lead_campaigns').set({ name: v.name, source: v.source, starts_on: v.starts_on, ends_on: v.ends_on, spend_rials: v.spend_rials, is_active: v.is_active ? 1 : 0 }).where('id', '=', id).execute();
    if (v.source !== before.source) await db().updateTable('leads').set({ source: v.source }).where('clinic_id', '=', clinicId).where('campaign_id', '=', id).execute();
    await audit('campaign.updated', { type: 'lead_campaign', id }, { spend_before: Number(before.spend_rials), spend_rials: v.spend_rials, source: v.source, active: v.is_active });
}

/**
 * The campaign a lead is being tied to: one of this clinic's. `current` is the lead's saved campaign, which it may
 * keep after the campaign was switched off. Returns its id and source, or null for none. Throws
 * ValidationError('campaign_id') for another clinic's, an unknown or a switched-off campaign.
 */
export async function campaignForLead(conn: Conn, clinicId: number, id: number | null, current: number | null = null): Promise<{ id: number; source: string } | null> {
    if (!id) return null;
    const c = await conn.selectFrom('lead_campaigns').select(['id', 'source', 'is_active']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!c || (!c.is_active && c.id !== current)) throw ValidationError.of('campaign_id', 'این کمپین در کمپین‌های فعال مطب نیست.');
    return { id: c.id, source: c.source };
}
