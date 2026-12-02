/**
 * The clinic's enquiries («متقاضیان», owner's scenario S7, decisions/0023): people who called, came
 * in or wrote about treatment and are not patients yet, with labels, the next follow-up date and a
 * log of what was said, until they become a patient or say no.
 *
 * Guarantees: everything is scoped to the session's clinic; one live enquiry (open or deferred) per
 * mobile; a lead becomes `won` only when the treatment it was about starts (one of its treatments or one
 * of the same category; any treatment for a lead with none listed, decisions/0233);
 * `deferred` and `lost` need a reason from the clinic's list (outcomeReasons.ts, decisions/0232) and a
 * deferred lead needs its return day, on which it comes back to follow-up; every status change is
 * written to the log. Notes are sealed (people describe their teeth and health in them). The follow-up day is a
 * task for the lead's «مسئول پیگیری» (leadFollow.ts, decisions/0300), kept in step by every change here.
 * Never: put names, mobiles or note text in audit data (ids and statuses are enough), or merge two
 * leads by itself.
 */
import { emit } from '../events/events.js';
import { db, sql, transaction, type Tx } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { addDays, isIsoDate, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { closeCallTasks } from '../tasks/callTasks.js';
import { closeTasks } from '../tasks/tasks.js';
import { callsOf } from '../telephony/history.js';
import { createPatient, insertPatient } from '../patients/patients.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { UPCOMING } from '../scheduling/types.js';
import { oncePerRequest, requestKeyField } from '../system/requestKeys.js';
import { followRef, syncLeadFollowTask, syncLeadFollowTasks } from './leadFollow.js';
import { checkedReason, OTHER, reasonLabels, type Outcome } from './outcomeReasons.js';
import { campaignForLead } from './campaigns.js';
import { isConsultCode } from './consultation.js';
import { BASE_SOURCES, checkedSource } from './sources.js';

/**
 * Where an enquiry came from: the base list lives in sources.ts with the clinic's own sources (decisions/0302);
 * kept here under its old name for the readers that only label leads. A lead's source is any clinic source code.
 */
export const LEAD_SOURCES = BASE_SOURCES;
export type LeadSource = string;

/**
 * The path of an enquiry. The four open steps are followed up; the three outcomes end the path
 * (owner 2026-11-03, decisions/0232): `won` «شروع درمان», `deferred` «درمان در آینده» (parked until its
 * return day) and `lost` «انصراف».
 */
export const LEAD_STATUSES = {
    new: 'تازه',
    contacted: 'تماس گرفته شد',
    booked: 'نوبت گرفت',
    // The consultation happened and the person is deciding (owner 2026-11-01, decisions/0137). Short, so the board's
    // column head and the lead page say the same words (decisions/0321).
    consulted: 'مشاوره شد',
    won: 'شروع درمان',
    deferred: 'درمان در آینده',
    lost: 'انصراف',
} as const;
export type LeadStatus = keyof typeof LEAD_STATUSES;
export const OPEN_STATUSES: LeadStatus[] = ['new', 'contacted', 'booked', 'consulted'];

/**
 * Open steps and the deferred outcome: the person may still come. One per mobile, so a deferred person
 * who calls again finds their own lead, and starting a treatment closes it as won.
 */
export const LIVE_STATUSES: LeadStatus[] = [...OPEN_STATUSES, 'deferred'];

/** Statuses before the consultation, which a finished visit moves to `consulted`. */
const BEFORE_CONSULT: LeadStatus[] = ['new', 'contacted', 'booked'];

/** Labels per lead: enough to sort enquiries, few enough to stay readable. */
export const MAX_TAGS = 8;

/** Treatments one consultation may be about, e.g. veneers and bleaching. */
export const MAX_SERVICES = 5;

const mobile = z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v ? normalizeMobile(v) ?? 'invalid' : null))
    .refine((v) => v !== 'invalid', 'شماره موبایل معتبر نیست.');
const day = z.string().nullable().optional().refine((v) => !v || isIsoDate(v), 'تاریخ معتبر نیست.').transform((v) => v || null);
const tags = z
    .array(z.string().trim().min(1).max(40, 'هر برچسب حداکثر ۴۰ نویسه است.'))
    .max(MAX_TAGS, `حداکثر ${MAX_TAGS} برچسب.`)
    .optional()
    .transform((v) => [...new Set(v ?? [])]);

const leadSchema = z.object({
    name: z.string().trim().min(1, 'نام را بنویسید.').max(160),
    mobile,
    source: z.string().trim().min(1).max(20).default('phone'),
    // The campaign it came from (decisions/0302); the lead then takes the campaign's source.
    campaign_id: z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null),
    interest: z.string().trim().max(160).nullable().optional().transform((v) => v || null),
    // The treatments asked about (decisions/0233); a handful is enough for one consultation.
    service_ids: z.array(z.coerce.number().int().positive()).max(MAX_SERVICES, `حداکثر ${MAX_SERVICES} درمان.`).optional().transform((v) => [...new Set(v ?? [])]),
    tags,
    next_follow_up_on: day,
    assigned_to: z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null),
});
const newLeadSchema = leadSchema.extend({ note: z.string().trim().max(4000).nullable().optional() });
const noteSchema = z.object({
    kind: z.enum(['note', 'call']).default('note'),
    body: z.string().trim().min(1, 'متن را بنویسید.').max(4000),
    next_follow_up_on: day,
});
const statusSchema = z.object({
    status: z.enum(['new', 'contacted', 'booked', 'consulted', 'deferred', 'lost']),
    reason: z.string().max(40).nullable().optional(),
    note: z.string().trim().max(200).nullable().optional().transform((v) => v || null),
    revisit_on: day,
});
const convertSchema = z.object({ patient_id: z.coerce.number().int().positive().nullable().optional(), request_key: requestKeyField });

export interface LeadFilters {
    status?: string;
    tag?: string;
    q?: string;
    /** Only open leads whose follow-up day has come. */
    due?: boolean;
    /** Only leads recorded in these days (either end may be open): the reports' period (decisions/0345). */
    created?: { from: IsoDate | null; to: IsoDate | null };
}

export interface LeadRow {
    id: number;
    name: string;
    mobile: string | null;
    source: LeadSource;
    campaign_id: number | null;
    interest: string | null;
    status: LeadStatus;
    next_follow_up_on: string | null;
    assigned_to: number | null;
    assigned_name: string | null;
    patient_id: number | null;
    /** A consultation for someone already a patient of the clinic (decisions/0234). */
    former_patient: boolean;
    tags: string[];
    /** The treatments asked about, by id and name (decisions/0233). */
    services: Array<{ id: number; name: string }>;
    created_at: Date;
    /** The follow-up day has come and the lead is still open. */
    due: boolean;
}

const isDue = (status: string, followUp: string | null, today: string) => OPEN_STATUSES.includes(status as LeadStatus) && !!followUp && followUp <= today;

async function assertStaff(clinicId: number, userId: number | null): Promise<void> {
    if (!userId) return;
    const s = await db().selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('user_id', '=', userId).where('is_active', '=', 1).executeTakeFirst();
    if (!s) throw ValidationError.of('assigned_to', 'این شخص در همکاران مطب نیست.');
}

async function assertNoOpenLead(clinicId: number, mobileNo: string | null, exceptId: number | null): Promise<void> {
    if (!mobileNo) return;
    const dup = await db().selectFrom('leads').select('id').where('clinic_id', '=', clinicId).where('mobile', '=', mobileNo).where('status', 'in', LIVE_STATUSES).executeTakeFirst();
    if (dup && dup.id !== exceptId) throw ValidationError.of('mobile', 'متقاضی بازی با این شماره هست.');
}

async function saveTags(clinicId: number, leadId: number, list: string[]): Promise<void> {
    await db().deleteFrom('lead_tags').where('lead_id', '=', leadId).execute();
    if (list.length) await db().insertInto('lead_tags').values(list.map((tag) => ({ lead_id: leadId, clinic_id: clinicId, tag }))).execute();
}

/** The clinic's active, published treatments a consultation may be about, for the lead form. No side effects. */
export async function leadTreatments(clinicId: number): Promise<Array<{ id: number; name: string }>> {
    return db().selectFrom('services').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('current_version_id', 'is not', null).where('code', '!=', CONSULTATION_SERVICE).orderBy('sort').orderBy('id').execute();
}

/** The treatments asked about per lead, in the catalog's order. No side effects. */
async function servicesOf(clinicId: number, leadIds: number[]): Promise<Map<number, Array<{ id: number; name: string }>>> {
    const out = new Map<number, Array<{ id: number; name: string }>>();
    if (!leadIds.length) return out;
    const rows = await db().selectFrom('lead_services as ls').innerJoin('services as s', 's.id', 'ls.service_id').select(['ls.lead_id', 's.id', 's.name']).where('ls.clinic_id', '=', clinicId).where('ls.lead_id', 'in', leadIds).orderBy('s.sort').orderBy('s.id').execute();
    for (const r of rows) out.set(r.lead_id, [...(out.get(r.lead_id) ?? []), { id: r.id, name: r.name }]);
    return out;
}

/**
 * Replace a lead's treatments. Returns their names, for the lead's «درمان مورد نظر» words. Throws
 * ValidationError('service_ids') for another clinic's treatment or the consultation itself, which a
 * consultation is never about.
 */
async function saveServices(clinicId: number, leadId: number, ids: number[]): Promise<string[]> {
    const found = ids.length ? await db().selectFrom('services').select(['id', 'name', 'code']).where('clinic_id', '=', clinicId).where('id', 'in', ids).execute() : [];
    if (found.length !== ids.length || found.some((f) => f.code === CONSULTATION_SERVICE)) throw ValidationError.of('service_ids', 'درمان انتخاب‌شده در فهرست درمان‌های مطب نیست.');
    await db().deleteFrom('lead_services').where('lead_id', '=', leadId).execute();
    if (ids.length) await db().insertInto('lead_services').values(ids.map((service_id) => ({ lead_id: leadId, clinic_id: clinicId, service_id }))).execute();
    return ids.map((id) => found.find((f) => f.id === id)!.name);
}

/** The words shown and sent for a lead's interest: what reception typed, else the treatments' names. */
function interestWords(typed: string | null, names: string[]): string | null {
    return typed ?? (names.length ? names.join('، ').slice(0, 160) : null);
}

async function logNote(clinicId: number, leadId: number, kind: string, body: string | null, by: number | null): Promise<void> {
    await db().insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: leadId, kind, body: seal(body), created_by: by }).execute();
}

async function ownLead(clinicId: number, id: number) {
    const lead = await db().selectFrom('leads').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!lead) throw new HttpError(404);
    return lead;
}

/**
 * The clinic's leads, those due for follow-up first (earliest day first), then the newest.
 * Filters: status (default: every open status), a tag, a name/mobile search, only due ones, or the days recorded.
 * At most `limit` rows (the list's 300; the Excel export asks for more, decisions/0341).
 */
export async function listLeads(clinicId: number, f: LeadFilters = {}, today = localDate(), limit = 300): Promise<LeadRow[]> {
    let q = leadRows(clinicId);
    const status = f.status && f.status in LEAD_STATUSES ? f.status : null;
    q = status ? q.where('l.status', '=', status) : q.where('l.status', 'in', OPEN_STATUSES);
    if (f.due) q = q.where('l.status', 'in', OPEN_STATUSES).where('l.next_follow_up_on', '<=', today);
    if (f.created?.from) q = q.where('l.created_at', '>=', zonedInstant(f.created.from, 0));
    if (f.created?.to) q = q.where('l.created_at', '<', zonedInstant(addDays(f.created.to, 1), 0));
    if (f.tag) q = q.where('l.id', 'in', db().selectFrom('lead_tags').select('lead_id').where('clinic_id', '=', clinicId).where('tag', '=', f.tag));
    const like = likeTerm(f.q);
    if (like) q = q.where((eb) => eb.or([eb('l.name', 'like', like), eb('l.mobile', 'like', like)]));
    const rows = await q
        .orderBy(sql`l.next_follow_up_on IS NULL`)
        .orderBy('l.next_follow_up_on')
        .orderBy('l.id', 'desc')
        .limit(limit)
        .execute();
    return withLabels(clinicId, rows, today);
}

/** A name/mobile search as a LIKE pattern (Persian digits read as Latin, wildcards escaped), or null for none. */
function likeTerm(q: string | undefined): string | null {
    const term = latinDigits((q ?? '').trim());
    return term ? `%${term.replace(/[%_\\]/g, (c) => '\\' + c)}%` : null;
}

/** The columns of the lead query every list shares. */
function leadRows(clinicId: number) {
    return db()
        .selectFrom('leads as l')
        .leftJoin('users as u', 'u.id', 'l.assigned_to')
        .select(['l.id', 'l.name', 'l.mobile', 'l.source', 'l.campaign_id', 'l.interest', 'l.status', 'l.next_follow_up_on', 'l.assigned_to', 'u.name as assigned_name', 'l.patient_id', 'l.former_patient', 'l.created_at'])
        .where('l.clinic_id', '=', clinicId);
}

type RawLead = Awaited<ReturnType<ReturnType<typeof leadRows>['execute']>>[number];

/** Add each lead's labels and treatments, and whether its follow-up day has come. No side effects. */
async function withLabels(clinicId: number, rows: RawLead[], today: string): Promise<LeadRow[]> {
    const tagRows = rows.length ? await db().selectFrom('lead_tags').select(['lead_id', 'tag']).where('lead_id', 'in', rows.map((r) => r.id)).orderBy('tag').execute() : [];
    // By lead first: the Excel export reads thousands of leads, where a scan per row would be quadratic.
    const tags = new Map<number, string[]>();
    for (const t of tagRows) tags.set(t.lead_id, [...(tags.get(t.lead_id) ?? []), t.tag]);
    const services = await servicesOf(clinicId, rows.map((r) => r.id));
    return rows.map((r) => ({
        ...r,
        former_patient: !!r.former_patient,
        services: services.get(r.id) ?? [],
        source: r.source as LeadSource,
        status: r.status as LeadStatus,
        tags: tags.get(r.id) ?? [],
        due: isDue(r.status, r.next_follow_up_on, today),
    }));
}

/** The columns of the CRM board (decisions/0234): the four open steps, then the three outcomes. */
export const BOARD_COLUMNS: LeadStatus[] = [...OPEN_STATUSES, 'won', 'deferred', 'lost'];

/** How far back the board shows finished consultations (`won`, `lost`): the rest are in the lists and the report. */
export const BOARD_RECENT_DAYS = 30;

/** One card of the board: a lead and the time of its upcoming consultation visit, if one is booked. */
export interface BoardCard extends LeadRow {
    consult_at: Date | null;
}

/**
 * The CRM board (decisions/0234): every open and deferred consultation, and those started or given up
 * in the last {@link BOARD_RECENT_DAYS} days, by column; due ones first in each column. Filters: a tag
 * and a name/mobile search. At most 200 cards a column. No side effects.
 */
export async function leadBoard(clinicId: number, f: Pick<LeadFilters, 'tag' | 'q'> = {}, today = localDate()): Promise<Record<LeadStatus, BoardCard[]>> {
    const since = new Date(Date.now() - BOARD_RECENT_DAYS * 86_400_000);
    let q = leadRows(clinicId).where((eb) => eb.or([eb('l.status', 'in', LIVE_STATUSES), eb.and([eb('l.status', 'in', ['won', 'lost']), eb('l.updated_at', '>=', since)])]));
    if (f.tag) q = q.where('l.id', 'in', db().selectFrom('lead_tags').select('lead_id').where('clinic_id', '=', clinicId).where('tag', '=', f.tag));
    const like = likeTerm(f.q);
    if (like) q = q.where((eb) => eb.or([eb('l.name', 'like', like), eb('l.mobile', 'like', like)]));
    const rows = await withLabels(clinicId, await q.orderBy(sql`l.next_follow_up_on IS NULL`).orderBy('l.next_follow_up_on').orderBy('l.id', 'desc').limit(1000).execute(), today);
    const visits = rows.length
        ? await db().selectFrom('appointments').select(['lead_id', (eb) => eb.fn.min('starts_at').as('at')]).where('clinic_id', '=', clinicId).where('lead_id', 'in', rows.map((r) => r.id)).where('status', 'in', UPCOMING).groupBy('lead_id').execute()
        : [];
    const board = Object.fromEntries(BOARD_COLUMNS.map((c) => [c, [] as BoardCard[]])) as Record<LeadStatus, BoardCard[]>;
    for (const r of rows) {
        const column = board[r.status];
        if (column.length < 200) column.push({ ...r, consult_at: (visits.find((v) => v.lead_id === r.id)?.at as Date | undefined) ?? null });
    }
    return board;
}

/** How many leads are in each status, how many are due today, and every tag in use (for the filters). */
export async function leadSummary(clinicId: number, today = localDate()) {
    const [byStatus, due, tagList] = await Promise.all([
        db().selectFrom('leads').select(['status', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).groupBy('status').execute(),
        db().selectFrom('leads').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', 'in', OPEN_STATUSES).where('next_follow_up_on', '<=', today).executeTakeFirst(),
        db().selectFrom('lead_tags').select('tag').distinct().where('clinic_id', '=', clinicId).orderBy('tag').execute(),
    ]);
    const counts = Object.fromEntries(Object.keys(LEAD_STATUSES).map((s) => [s, 0])) as Record<LeadStatus, number>;
    for (const r of byStatus) if (r.status in counts) counts[r.status as LeadStatus] = Number(r.n);
    return { counts, due: Number(due?.n ?? 0), tags: tagList.map((t) => t.tag) };
}

/**
 * Add an enquiry, with an optional first note. Errors: 422 for a bad field, a mobile that already
 * has an open lead, or a person not on the staff. Side effect: audit `lead.created` (source only).
 */
export async function createLead(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(newLeadSchema, input);
    await assertNoOpenLead(clinicId, v.mobile, null);
    await assertStaff(clinicId, v.assigned_to);
    const origin = await leadOrigin(clinicId, v.source, v.campaign_id, null);
    const r = await db()
        .insertInto('leads')
        .values({ clinic_id: clinicId, name: v.name, mobile: v.mobile, ...origin, interest: v.interest, next_follow_up_on: v.next_follow_up_on, assigned_to: v.assigned_to, created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    const names = await saveServices(clinicId, id, v.service_ids);
    if (!v.interest && names.length) await db().updateTable('leads').set({ interest: interestWords(null, names) }).where('id', '=', id).execute();
    await saveTags(clinicId, id, v.tags);
    if (v.note) await logNote(clinicId, id, 'note', v.note, user.id);
    await syncLeadFollowTask(db(), clinicId, id);
    await audit('lead.created', { type: 'lead', id }, { source: origin.source, campaign: origin.campaign_id });
    return id;
}

/**
 * Where a lead came from, checked (decisions/0302): a campaign gives its own source; otherwise the source must be one
 * the clinic offers, or the lead's saved one (`current`), which it may keep. Errors: 422 on `source` or `campaign_id`.
 */
async function leadOrigin(clinicId: number, source: string, campaignId: number | null, current: { source: string; campaign_id: number | null } | null): Promise<{ source: string; campaign_id: number | null }> {
    const campaign = await campaignForLead(db(), clinicId, campaignId, current?.campaign_id ?? null);
    if (campaign) return { source: campaign.source, campaign_id: campaign.id };
    return { source: await checkedSource(clinicId, source, current?.source ?? null), campaign_id: null };
}

/**
 * Change a lead's details, labels and follow-up day; the follow-up task moves with the day and the «مسئول پیگیری».
 * Errors as `createLead`, 404 for another clinic's lead.
 */
export async function updateLead(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const lead = await ownLead(clinicId, id);
    const v = parse(leadSchema, input);
    await assertNoOpenLead(clinicId, v.mobile, id);
    await assertStaff(clinicId, v.assigned_to);
    const origin = await leadOrigin(clinicId, v.source, v.campaign_id, lead);
    const names = await saveServices(clinicId, id, v.service_ids);
    await db()
        .updateTable('leads')
        .set({ name: v.name, mobile: v.mobile, ...origin, interest: interestWords(v.interest, names), next_follow_up_on: v.next_follow_up_on, assigned_to: v.assigned_to, updated_at: new Date() })
        .where('id', '=', id)
        .where('clinic_id', '=', clinicId)
        .execute();
    await saveTags(clinicId, id, v.tags);
    await syncLeadFollowTask(db(), clinicId, id);
    await audit('lead.updated', { type: 'lead', id });
}

/**
 * Log a note or a call, and set the next follow-up day (empty clears it). A call on a new lead marks it
 * `contacted`. The note is the follow-up's work (decisions/0300): today's follow-up task closes as done by this
 * person, a call also closes the lead's other call tasks («تماس اول با متقاضی»…), and the next day's task comes on
 * that day. A day of today or earlier left in the form was the one just worked, so it is cleared rather than
 * making the same task again. Errors: 404, 422 for an empty note.
 */
export async function addLeadNote(user: AuthUser, id: number, input: unknown, today = localDate()): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const lead = await ownLead(clinicId, id);
    const v = parse(noteSchema, input);
    const next = v.next_follow_up_on && v.next_follow_up_on > today ? v.next_follow_up_on : null;
    await transaction(async (tx) => {
        await tx.insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: id, kind: v.kind, body: seal(v.body), created_by: user.id }).execute();
        const contacted = v.kind === 'call' && lead.status === 'new';
        await tx
            .updateTable('leads')
            .set({ next_follow_up_on: next, ...(contacted ? { status: 'contacted' } : {}), updated_at: new Date() })
            .where('id', '=', id)
            .execute();
        if (contacted) await tx.insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: id, kind: 'status', body: seal('contacted'), created_by: user.id }).execute();
        await closeTasks(tx, { clinicId, sourceRef: followRef(id), doneBy: user.id });
        if (v.kind === 'call') await closeCallTasks(tx, { clinicId, leadId: id, patientId: lead.patient_id }, user.id);
        await syncLeadFollowTask(tx, clinicId, id, today);
    });
}

/**
 * A phone call with the lead finished (decisions/0139): its result goes into the lead's log as a
 * call and a new lead becomes «تماس گرفته شد». The result «نوبت گرفت» is kept in the log only: the
 * lead reaches «نوبت گرفت» when the visit is booked (linkConsultVisit), since a booking is an event of
 * the calendar, not a label (owner 2026-11-10, decisions/0303); the call sheet opens the booking form.
 * The follow-up day and the lead's tasks are left to the call's result (telephony/callOutcome.ts),
 * which knows whether the call reached them. Side effects: log entries.
 */
export async function logLeadCall(clinicId: number, leadId: number, body: string, userId: number): Promise<void> {
    const lead = await db().selectFrom('leads').select('status').where('id', '=', leadId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!lead) return;
    await logNote(clinicId, leadId, 'call', body, userId);
    const next: LeadStatus | null = lead.status === 'new' ? 'contacted' : null;
    if (!next) return;
    await db().updateTable('leads').set({ status: next, updated_at: new Date() }).where('id', '=', leadId).execute();
    await logNote(clinicId, leadId, 'status', next, userId);
}

/**
 * An enquiry made from a call with a number the clinic does not know, once the desk's call result says
 * «درمان می‌خواهد» (decisions/0300; until then a missed call is only a «تماس برگشتی» task, so couriers and wrong
 * numbers stay out of the funnel). Named after Telefonchy's phone book when it had the number. A number that is
 * not a mobile is still kept, since the desk calls it back. Returns the new lead's id, or the live lead that
 * already has that number. Side effects: a `call` entry in its log, audit `lead.created` (source only).
 */
export async function leadFromCall(clinicId: number, number: string, name: string | null, userId: number | null): Promise<number> {
    const live = await db().selectFrom('leads').select('id').where('clinic_id', '=', clinicId).where('mobile', '=', number).where('status', 'in', LIVE_STATUSES).executeTakeFirst();
    if (live) return live.id;
    const r = await db()
        .insertInto('leads')
        .values({ clinic_id: clinicId, name: (name || `تماس ${number}`).slice(0, 120), mobile: number, source: 'phone', status: 'contacted', created_by: userId })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await logNote(clinicId, id, 'call', 'درمان می‌خواهد', userId);
    await audit('lead.created', { type: 'lead', id }, { source: 'phone' });
    return id;
}

/**
 * Move a lead along (or back) its path. `won` is reached only through a treatment start. `deferred`
 * and `lost` need a reason from the clinic's list (and a note for «سایر»); `deferred` also needs a
 * return day after today, kept as the follow-up day, and `lost` clears the follow-up day. Moving to an
 * open step clears the outcome. «نوبت گرفت» and «مشاوره شد» are never set by hand: they come from the
 * calendar (linkConsultVisit when the consultation is booked, markConsulted when it is done), so the
 * funnel counts only visits that exist (owner 2026-11-10: «نوبت گرفتن یک event مهمه», decisions/0303).
 * Errors: 404, 422 (also on `status` for those two). Side effects: a `status` entry in the log, audit
 * `lead.status` (statuses and the reason code only).
 */
export async function setLeadStatus(user: AuthUser, id: number, input: unknown, today = localDate()): Promise<LeadStep> {
    const clinicId = user.clinic!.clinicId;
    const lead = await ownLead(clinicId, id);
    const v = parse(statusSchema, input);
    if (lead.status === 'won') throw ValidationError.of('status', 'درمان این متقاضی شروع شده است.');
    if (v.status === 'booked') throw ValidationError.of('status', '«نوبت گرفت» با ثبت نوبت مشاوره در تقویم می‌آید؛ «نوبت مشاوره» را بزنید.');
    if (v.status === 'consulted') throw ValidationError.of('status', '«مشاوره شد» با انجام ویزیت مشاوره در تقویم می‌آید.');
    const outcome = v.status === 'lost' || v.status === 'deferred' ? (v.status as Outcome) : null;
    const label = outcome ? await checkedReason(clinicId, outcome, v.reason, v.note) : null;
    if (outcome === 'deferred' && (!v.revisit_on || v.revisit_on <= today)) throw ValidationError.of('revisit_on', 'روز برگشت را بعد از امروز بگذارید.');
    const followUp = outcome === 'deferred' ? { next_follow_up_on: v.revisit_on } : outcome === 'lost' ? { next_follow_up_on: null } : {};
    await db()
        .updateTable('leads')
        .set({
            status: v.status,
            outcome_reason: outcome ? v.reason! : null,
            outcome_note: outcome ? v.note : null,
            ...followUp,
            updated_at: new Date(),
        })
        .where('id', '=', id)
        .execute();
    await logNote(clinicId, id, 'status', outcome ? outcomeLine(outcome, label!, v.note) : v.status, user.id);
    await syncLeadFollowTask(db(), clinicId, id, today);
    await audit('lead.status', { type: 'lead', id }, { from: lead.status, to: v.status, ...(outcome ? { reason: v.reason } : {}) });
    return { leadId: id, from: lead.status as LeadStatus, followUpOn: lead.next_follow_up_on, to: v.status };
}

/**
 * One move of a lead, as «برگرداندن» needs it (decisions/0321): where it was (status and follow-up day) and where it
 * went. Kept by the server in the session, never taken from the browser, so an undo can only go back to a step the
 * lead really was on, «نوبت گرفت» and «مشاوره شد» included (they are set only by the calendar, decisions/0303).
 */
export interface LeadStep { leadId: number; from: LeadStatus; followUpOn: string | null; to: string }

/** How long a move can be taken back (as tasks/undo.ts UNDO_MINUTES): long enough to notice a slip. */
const LEAD_UNDO_MINUTES = 5;

/**
 * «برگرداندن» after a move on the board or the lead page (decisions/0321, owner's go 2026-11-13): the lead goes back
 * to the step and follow-up day it had, its outcome cleared. Only the person who moved it, within LEAD_UNDO_MINUTES,
 * and only while the move is still the lead's last log line. Errors: 404; 422 on `status` when it is too late or the
 * lead moved on. Side effects: the lead, a `status` log line (the history keeps both moves), its follow-up task,
 * audit `lead.status_undone`.
 */
export async function undoLeadStep(user: AuthUser, step: LeadStep, now: Date = new Date(), today = localDate()): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const lead = await ownLead(clinicId, step.leadId);
    const last = await db().selectFrom('lead_notes').select(['kind', 'created_by', 'created_at']).where('clinic_id', '=', clinicId).where('lead_id', '=', step.leadId).orderBy('id', 'desc').executeTakeFirst();
    const fresh = !!last && last.kind === 'status' && last.created_by === user.id && now.getTime() - new Date(last.created_at).getTime() <= LEAD_UNDO_MINUTES * 60_000;
    if (lead.status !== step.to || !fresh) throw ValidationError.of('status', 'دیگر نمی‌شود برگرداند؛ وضعیت را از صفحهٔ متقاضی درست کنید.');
    await db().updateTable('leads').set({ status: step.from, outcome_reason: null, outcome_note: null, next_follow_up_on: step.followUpOn, updated_at: new Date() }).where('id', '=', step.leadId).execute();
    await logNote(clinicId, step.leadId, 'status', step.from, user.id);
    await syncLeadFollowTask(db(), clinicId, step.leadId, today);
    await audit('lead.status_undone', { type: 'lead', id: step.leadId }, { from: step.to, to: step.from });
}

/** The log line of an outcome: `<status>: <reason>` and the note in brackets, as the lead page reads it. */
function outcomeLine(outcome: Outcome, label: string, note: string | null): string {
    return `${outcome}: ${label}${note ? ` (${note})` : ''}`;
}

/**
 * The worker's step for one clinic (decisions/0232): deferred leads whose return day has come go back
 * to «تماس گرفته شد», so they are on today's follow-up list again and their follow-up task is made.
 * Their reason stays in the log, and `returned_on` says the day, for the clinic's `lead_returned` rules
 * (decisions/0236). Returns how many came back. Side effects: `status` log entries, audit `lead.status` per lead.
 */
export async function reopenDeferredLeads(clinicId: number, today = localDate()): Promise<number> {
    const due = await db().selectFrom('leads').select('id').where('clinic_id', '=', clinicId).where('status', '=', 'deferred').where('next_follow_up_on', '<=', today).execute();
    for (const l of due) {
        await db().updateTable('leads').set({ status: 'contacted', outcome_reason: null, outcome_note: null, returned_on: today, updated_at: new Date() }).where('id', '=', l.id).execute();
        await logNote(clinicId, l.id, 'status', 'contacted', null);
        await audit('lead.status', { type: 'lead', id: l.id }, { from: 'deferred', to: 'contacted', by: 'return_day' });
    }
    return due.length;
}

/** First and last name from one «نام» field: the last word is the family name. */
function splitName(full: string): { first_name: string; last_name: string } {
    const parts = full.trim().split(/\s+/);
    if (parts.length < 2) return { first_name: parts[0], last_name: parts[0] };
    return { first_name: parts.slice(0, -1).join(' '), last_name: parts[parts.length - 1] };
}

/**
 * Give a lead its record («تشکیل پروندهٔ سبک»): link an existing patient of this clinic (`patient_id`),
 * or create one from the lead's name and mobile. The new record is a consultee (decisions/0135) and the
 * lead stays open: it is `won` only when a treatment starts (closeLeadsOnTreatment), so follow-up goes
 * on while the person decides (owner 2026-11-01, decisions/0137). Result: the patient's id.
 * Atomic (decisions/0261): the record, the link and the log entry are one transaction under the lead's row
 * lock, so a second click never makes a second patient; with the form's `request_key` it returns the first
 * click's patient instead of the 422.
 * Errors: 404, 422 when the lead is closed or already has a record.
 * Side effects: `patient.created` when new, a `note` log entry, audit `lead.converted`, the `lead.converted` event.
 */
export async function convertLead(user: AuthUser, id: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await ownLead(clinicId, id);
    const v = parse(convertSchema, input);
    return oncePerRequest(clinicId, 'lead.convert', v.request_key, async (tx) => {
        const lead = await tx.selectFrom('leads').select(['name', 'mobile', 'status', 'patient_id']).where('id', '=', id).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirstOrThrow();
        if (lead.status === 'won' || lead.status === 'lost') throw ValidationError.of('status', 'این متقاضی بسته شده است.');
        if (lead.patient_id) throw ValidationError.of('patient_id', 'این متقاضی پرونده دارد.');
        const patientId = v.patient_id ? await linkedPatient(tx, clinicId, id, v.patient_id) : await createPatient(user, { ...splitName(lead.name), mobile: lead.mobile }, tx);
        await linkRecord(tx, clinicId, id, patientId, !v.patient_id, user.id);
        return patientId;
    });
}

/** The lead has its record now: the link, its log entry, audit `lead.converted` and the `lead.converted` event. */
async function linkRecord(tx: Tx, clinicId: number, leadId: number, patientId: number, newPatient: boolean, userId: number | null): Promise<void> {
    await tx.updateTable('leads').set({ patient_id: patientId, updated_at: new Date() }).where('id', '=', leadId).execute();
    await tx.insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: leadId, kind: 'note', body: seal('پرونده تشکیل شد.'), created_by: userId }).execute();
    await audit('lead.converted', { type: 'lead', id: leadId }, { patient: patientId, new_patient: newPatient }, tx);
    await emit(tx, { clinicId, type: 'lead.converted', subjectId: leadId, patientId, payload: { new_patient: newPatient }, actorId: userId });
}

/**
 * The record a lead's visit is booked for when nobody at the desk is there to press «تشکیل پرونده»: an Ortho.ir
 * booking (decisions/0309). A lead that has a record keeps it; otherwise a consultee is made from the lead's name
 * and mobile, as «تشکیل پرونده» does with «پروندهٔ تازه», never matched to an existing patient by mobile alone
 * (decisions/0264: a shared family phone is not the same person). Called in the booking's transaction, so a booking
 * that fails leaves no record behind. Result: the patient's id.
 * Side effects (new record only): `patient.created`, a `note` log entry, audit and event `lead.converted`.
 */
export async function recordOfLead(tx: Tx, clinicId: number, leadId: number): Promise<number> {
    const lead = await tx.selectFrom('leads').select(['name', 'mobile', 'patient_id']).where('id', '=', leadId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirstOrThrow();
    if (lead.patient_id) return lead.patient_id;
    const patientId = await insertPatient(clinicId, null, { ...splitName(lead.name), mobile: lead.mobile }, tx);
    await linkRecord(tx, clinicId, leadId, patientId, true, null);
    return patientId;
}

/** The existing patient a lead is linked to; one with a file number makes it a former patient's consultation (decisions/0234). */
async function linkedPatient(tx: Tx, clinicId: number, leadId: number, patientId: number): Promise<number> {
    const p = await tx.selectFrom('patients').select(['id', 'file_no']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw ValidationError.of('patient_id', 'این بیمار در مطب شما نیست.');
    if (p.file_no) await tx.updateTable('leads').set({ former_patient: 1 }).where('id', '=', leadId).execute();
    return p.id;
}

const consultationSchema = z.object({
    source: leadSchema.shape.source,
    service_ids: leadSchema.shape.service_ids,
    note: z.string().trim().max(4000).nullable().optional().transform((v) => v || null),
});

/**
 * The patient's live consultation (open or deferred), linked to the record, or null. A lead is the patient's only
 * by its `patient_id` (owner's decision 2026-11-08, decisions/0264): the same mobile is a family's shared phone as
 * often as the same person, so it only suggests (`unlinkedLeadByMobile`). No side effects.
 */
export async function liveConsultationOf(clinicId: number, patientId: number): Promise<{ id: number; status: LeadStatus } | null> {
    const lead = await db().selectFrom('leads').select(['id', 'status']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('status', 'in', LIVE_STATUSES).orderBy('id', 'desc').executeTakeFirst();
    return lead ? { id: lead.id, status: lead.status as LeadStatus } : null;
}

/**
 * A live lead with no record yet that has the patient's mobile: a suggestion for the desk to link it on the lead's
 * page («تشکیل پرونده» → this patient), never linked by itself (decisions/0264). Null when none. No side effects.
 */
export async function unlinkedLeadByMobile(clinicId: number, patientId: number): Promise<{ id: number; name: string } | null> {
    const p = await db().selectFrom('patients').select('mobile').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p?.mobile) return null;
    const lead = await db().selectFrom('leads').select(['id', 'name']).where('clinic_id', '=', clinicId).where('mobile', '=', p.mobile).where('patient_id', 'is', null).where('status', 'in', LIVE_STATUSES).orderBy('id', 'desc').executeTakeFirst();
    return lead ?? null;
}

/**
 * Where a record opens (decisions/0235): a consultee (no file number yet) with a consultation opens on that
 * consultation's page, the newest one, whatever its status. Returns the lead's id, or null for a patient or a
 * consultee without one, who open their record as before. No side effects.
 */
export async function consultationHome(clinicId: number, patientId: number): Promise<number | null> {
    const p = await db().selectFrom('patients').select('file_no').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p || p.file_no) return null;
    return latestConsultation(clinicId, patientId);
}

/** The person's newest consultation linked to their record, whatever its status, or null. No side effects. */
export async function latestConsultation(clinicId: number, patientId: number): Promise<number | null> {
    const lead = await db().selectFrom('leads').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).orderBy('id', 'desc').executeTakeFirst();
    return lead?.id ?? null;
}

/**
 * «مشاورهٔ تازه» from a patient's record (decisions/0234): a consultation for someone the clinic already
 * knows, e.g. orthodontics done and now asking about cosmetic work. It is a lead linked to the record from
 * the start, named and numbered from it, and marked `former_patient` when the record has a file number, so it
 * runs on the board like any other and the report can tell former patients apart. Result: the lead's id.
 * Errors: 404 for another clinic's patient; 422 (`patient`) when the patient already has a live consultation,
 * or for a bad treatment. Side effects: `note` log entries, audit `lead.created` (source and kind only).
 */
export async function startConsultation(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('patients').select(['first_name', 'last_name', 'mobile', 'file_no']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const v = parse(consultationSchema, input);
    if (await liveConsultationOf(clinicId, patientId)) throw ValidationError.of('patient', 'این بیمار مشاورهٔ باز دارد.');
    // One open lead per mobile stays true: a lead with this mobile and no record is linked first, by a person (decisions/0264).
    const suggested = await unlinkedLeadByMobile(clinicId, patientId);
    if (suggested) throw ValidationError.of('patient', `متقاضی بازی با همین موبایل هست («${suggested.name}»). اگر همین شخص است، از صفحهٔ آن متقاضی به این پرونده وصلش کنید.`);
    const formerPatient = p.file_no ? 1 : 0;
    await checkedSource(clinicId, v.source);
    const r = await db()
        .insertInto('leads')
        .values({ clinic_id: clinicId, name: `${p.first_name} ${p.last_name}`.slice(0, 160), mobile: p.mobile, source: v.source, patient_id: patientId, former_patient: formerPatient, created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    const names = await saveServices(clinicId, id, v.service_ids);
    if (names.length) await db().updateTable('leads').set({ interest: interestWords(null, names) }).where('id', '=', id).execute();
    await logNote(clinicId, id, 'note', 'مشاورهٔ تازه از پروندهٔ بیمار باز شد.', user.id);
    if (v.note) await logNote(clinicId, id, 'note', v.note, user.id);
    await audit('lead.created', { type: 'lead', id }, { source: v.source, former_patient: !!formerPatient });
    return id;
}

/** One lead with its labels, the follow-up log (opened, newest first) and patients of this clinic with the same mobile. */
export async function leadDetail(clinicId: number, id: number) {
    const lead = await ownLead(clinicId, id);
    const [assigned, tagRows, notes, matches] = await Promise.all([
        lead.assigned_to ? db().selectFrom('users').select('name').where('id', '=', lead.assigned_to).executeTakeFirst() : Promise.resolve(undefined),
        db().selectFrom('lead_tags').select('tag').where('lead_id', '=', id).orderBy('tag').execute(),
        db()
            .selectFrom('lead_notes as n')
            .leftJoin('users as u', 'u.id', 'n.created_by')
            // A message's line shows whether it went (decisions/0302).
            .leftJoin('crm_messages as m', 'm.id', 'n.message_id')
            .select(['n.id', 'n.kind', 'n.body', 'n.created_at', 'u.name as by', 'm.status as message_status', 'm.channel as message_channel', 'm.source as message_source'])
            .where('n.lead_id', '=', id)
            .where('n.clinic_id', '=', clinicId)
            .orderBy('n.id', 'desc')
            .execute(),
        lead.mobile
            ? db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'mobile']).where('clinic_id', '=', clinicId).where('mobile', '=', lead.mobile).limit(5).execute()
            : Promise.resolve([]),
    ]);
    return {
        lead: {
            ...lead,
            source: lead.source as LeadSource,
            status: lead.status as LeadStatus,
            former_patient: !!lead.former_patient,
            tags: tagRows.map((t) => t.tag),
            assigned_name: assigned?.name ?? null,
            due: isDue(lead.status, lead.next_follow_up_on, localDate()),
            services: (await servicesOf(clinicId, [id])).get(id) ?? [],
            outcome_label: lead.outcome_reason ? (await reasonLabels(clinicId))[lead.outcome_reason] ?? lead.outcome_reason : null,
        },
        notes: notes.map((n) => ({ ...n, body: open(n.body) })),
        // The upcoming consultation visit booked for it (decisions/0233), shown instead of «نوبت مشاوره».
        consult_visit: (await db().selectFrom('appointments').select(['id', 'starts_at']).where('clinic_id', '=', clinicId).where('lead_id', '=', id).where('status', 'in', UPCOMING).orderBy('starts_at').executeTakeFirst()) ?? null,
        calls: await callsOf(clinicId, { leadId: id }, 50),
        matching_patients: matches.map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}`, mobile: p.mobile })),
    };
}

/** An enquiry that arrived from another app (S8): who, from where, and where it stands there. */
export interface ExternalEnquiry {
    /** Unique per clinic, e.g. `ortho-ir:<visit id>`: a repeated delivery is the same lead. */
    ref: string;
    /**
     * Other references of the same enquiry, looked up before the mobile: Ortho.ir's lead and the
     * visit booked from it are one enquiry (decisions/0032), whichever arrived first.
     */
    sameAs?: string[];
    /** A lead already known to be this enquiry (found by the caller, e.g. through a visit's lead code). */
    leadId?: number | null;
    name: string;
    mobile: string | null;
    source: LeadSource;
    interest: string;
    /** `booked` while the visit stands, `lost` with a reason when it was cancelled there; `new`/`contacted` for a plain enquiry. */
    status: Exclude<LeadStatus, 'won'>;
    lostReason?: string;
    /**
     * False when the other app's status only seeds a new lead: an enquiry brought over by hand
     * must not undo what reception already did with it here. Default true (webhooks follow the visit).
     */
    followStatus?: boolean;
}

/**
 * Create or update the lead of an enquiry from another app. The lead is found by `leadId`, then by
 * `ref` or `sameAs`, then an open lead with the same mobile takes the reference instead of a
 * second lead; a lead that already became a patient is left as it is.
 * Result: the lead's id. Side effects: `status` log entries, audit `lead.created` (source only).
 */
export async function recordExternalLead(clinicId: number, e: ExternalEnquiry): Promise<number> {
    const mobileNo = e.mobile ? normalizeMobile(e.mobile) : null;
    let lead = await findExternalLead(clinicId, e);
    if (!lead && mobileNo) {
        lead = await db().selectFrom('leads').select(['id', 'status']).where('clinic_id', '=', clinicId).where('mobile', '=', mobileNo).where('status', 'in', LIVE_STATUSES).where('external_ref', 'is', null).executeTakeFirst();
        if (lead) await db().updateTable('leads').set({ external_ref: e.ref }).where('id', '=', lead.id).execute();
    }
    if (!lead) {
        const r = await db().insertInto('leads').values({ clinic_id: clinicId, name: e.name.slice(0, 160), mobile: mobileNo, source: e.source, interest: e.interest, status: e.status, ...externalOutcome(e), external_ref: e.ref }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await logNote(clinicId, id, 'status', e.status === 'lost' ? `lost: ${e.lostReason ?? ''}` : e.status, null);
        await audit('lead.created', { type: 'lead', id }, { source: e.source });
        return id;
    }
    if ((e.followStatus ?? true) && lead.status !== 'won' && lead.status !== e.status) {
        await db().updateTable('leads').set({ status: e.status, ...externalOutcome(e), updated_at: new Date() }).where('id', '=', lead.id).execute();
        await logNote(clinicId, lead.id, 'status', e.status === 'lost' ? `lost: ${e.lostReason ?? ''}` : e.status, null);
    }
    return lead.id;
}

/** The outcome columns for an enquiry's status there: the other app's words are the note of «سایر», since it has no reason list. */
function externalOutcome(e: ExternalEnquiry): { outcome_reason: string | null; outcome_note: string | null } {
    return e.status === 'lost' ? { outcome_reason: OTHER, outcome_note: e.lostReason ?? null } : { outcome_reason: null, outcome_note: null };
}

/** The clinic's lead for this enquiry by id or by one of its references, if any. */
async function findExternalLead(clinicId: number, e: ExternalEnquiry): Promise<{ id: number; status: string } | undefined> {
    const base = db().selectFrom('leads').select(['id', 'status']).where('clinic_id', '=', clinicId);
    if (e.leadId) {
        const known = await base.where('id', '=', e.leadId).executeTakeFirst();
        if (known) return known;
    }
    return base.where('external_ref', 'in', [e.ref, ...(e.sameAs ?? [])]).orderBy('id').executeTakeFirst();
}

/**
 * A visit is over (decisions/0137, 0233): the leads it consulted for move from before the consultation to
 * «مشاوره شد» and get the record linked, so the clinic's `lead_consulted` rules start
 * following up. Those leads are the one the visit was booked for (any patient, a former patient too) and,
 * for a consultee, their open leads linked to the record (never by mobile alone, decisions/0264). A patient's other visits move
 * nothing. Called in the visit's transaction. Side effects: `status` log entries, audit `lead.status` per lead.
 */
export async function markConsulted(tx: Tx, clinicId: number, patientId: number, userId: number | null, appointmentId: number | null = null): Promise<number> {
    const p = await tx.selectFrom('patients').select('file_no').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) return 0;
    const booked = appointmentId ? (await tx.selectFrom('appointments').select('lead_id').where('id', '=', appointmentId).executeTakeFirst())?.lead_id ?? null : null;
    if (p.file_no && !booked) return 0;
    const leads = await tx
        .selectFrom('leads')
        .select(['id', 'status'])
        .where('clinic_id', '=', clinicId)
        .where('status', 'in', BEFORE_CONSULT)
        .where((eb) => {
            const ofVisit = booked ? [eb('id', '=', booked)] : [];
            if (p.file_no) return eb.or(ofVisit);
            return eb.or([...ofVisit, eb('patient_id', '=', patientId)]);
        })
        .execute();
    for (const l of leads) {
        await tx.updateTable('leads').set({ status: 'consulted', consulted_at: new Date(), patient_id: patientId, updated_at: new Date() }).where('id', '=', l.id).execute();
        await tx.insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: l.id, kind: 'status', body: seal('consulted'), created_by: userId }).execute();
        await audit('lead.status', { type: 'lead', id: l.id }, { from: l.status, to: 'consulted', by: 'visit' }, tx);
    }
    return leads.length;
}

/**
 * A consultation visit was booked (decisions/0233): it belongs to the patient's lead from before the
 * consultation, linked to the record (never by mobile alone, decisions/0264), which moves to «نوبت گرفت»
 * and gets the record linked. Other visit types, and patients without such a lead, change nothing.
 * Called in the booking's transaction. Side effects: `appointments.lead_id`, a `status` log entry.
 */
export async function linkConsultVisit(tx: Tx, clinicId: number, appointmentId: number, patientId: number, typeCode: string, userId: number | null): Promise<void> {
    // A treatment's own consultation visit counts too (decisions/0308).
    if (!(await isConsultCode(tx, clinicId, typeCode))) return;
    const lead = await tx
        .selectFrom('leads')
        .select(['id', 'status'])
        .where('clinic_id', '=', clinicId)
        .where('status', 'in', BEFORE_CONSULT)
        .where('patient_id', '=', patientId)
        .orderBy('id', 'desc')
        .executeTakeFirst();
    if (!lead) return;
    await tx.updateTable('appointments').set({ lead_id: lead.id }).where('id', '=', appointmentId).execute();
    await tx.updateTable('leads').set({ status: 'booked', updated_at: new Date() }).where('id', '=', lead.id).execute();
    if (lead.status !== 'booked') await tx.insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: lead.id, kind: 'status', body: seal('booked'), created_by: userId }).execute();
}

/**
 * A lead's consultation visit was cancelled or missed (decisions/0233): a lead still at «نوبت گرفت» with no
 * other upcoming consultation visit goes back to «تماس گرفته شد», with the reason in its log, so reception
 * calls again. Called in the status change's transaction. Side effects: `status` and `note` log entries.
 */
export async function releaseConsultVisit(tx: Tx, appointment: { id: number; clinic_id: number; lead_id: number | null }, why: string, userId: number | null): Promise<void> {
    if (!appointment.lead_id) return;
    const lead = await tx.selectFrom('leads').select('status').where('id', '=', appointment.lead_id).executeTakeFirst();
    if (lead?.status !== 'booked') return;
    const other = await tx.selectFrom('appointments').select('id').where('lead_id', '=', appointment.lead_id).where('id', '!=', appointment.id).where('status', 'in', UPCOMING).executeTakeFirst();
    if (other) return;
    await tx.updateTable('leads').set({ status: 'contacted', updated_at: new Date() }).where('id', '=', appointment.lead_id).execute();
    await tx.insertInto('lead_notes').values({ clinic_id: appointment.clinic_id, lead_id: appointment.lead_id, kind: 'note', body: seal(why), created_by: userId }).execute();
    await tx.insertInto('lead_notes').values({ clinic_id: appointment.clinic_id, lead_id: appointment.lead_id, kind: 'status', body: seal('contacted'), created_by: userId }).execute();
}

/**
 * The reverse of releaseConsultVisit, for «برگرداندن» of a cancellation or no-show (scheduling/undo.ts, owner's
 * decisions 2026-11-15): a lead this person's release just put back at «تماس گرفته شد» (its last log line is theirs)
 * is «نوبت گرفت» again. Called in the undo's transaction. Side effect: a `status` log entry.
 */
export async function restoreConsultVisit(tx: Tx, appointment: { clinic_id: number; lead_id: number | null }, userId: number): Promise<void> {
    if (!appointment.lead_id) return;
    const lead = await tx.selectFrom('leads').select('status').where('id', '=', appointment.lead_id).where('clinic_id', '=', appointment.clinic_id).executeTakeFirst();
    if (lead?.status !== 'contacted') return;
    const last = await tx.selectFrom('lead_notes').select(['kind', 'created_by']).where('lead_id', '=', appointment.lead_id).orderBy('id', 'desc').executeTakeFirst();
    if (last?.kind !== 'status' || last.created_by !== userId) return;
    await tx.updateTable('leads').set({ status: 'booked', updated_at: new Date() }).where('id', '=', appointment.lead_id).execute();
    await tx.insertInto('lead_notes').values({ clinic_id: appointment.clinic_id, lead_id: appointment.lead_id, kind: 'status', body: seal('booked'), created_by: userId }).execute();
}

/**
 * A patient started a treatment (phase 9.7, decisions/0112): their open and deferred leads about it, linked to
 * the record (never another person's lead with the same mobile, decisions/0264), are «شروع درمان», so follow-up stops the day the work starts. A lead is about
 * it when it lists this treatment or one of the same category, or lists none (leads from before
 * decisions/0233); a cosmetic consultation stays open when a retainer starts (owner's card 2026-11-03).
 * Called in the treatment's transaction. Side effects: `status` log entries, audit `lead.converted` per lead.
 */
export async function closeLeadsOnTreatment(tx: Tx, clinicId: number, patientId: number, serviceId: number, userId: number | null): Promise<number> {
    const started = await tx.selectFrom('services').select('category_id').where('id', '=', serviceId).executeTakeFirstOrThrow();
    const leads = await tx
        .selectFrom('leads as l')
        .select('l.id')
        .where('l.clinic_id', '=', clinicId)
        .where('l.status', 'in', LIVE_STATUSES)
        .where('l.patient_id', '=', patientId)
        .where((eb) =>
            eb.or([
                eb.not(eb.exists(eb.selectFrom('lead_services as a').select('a.lead_id').whereRef('a.lead_id', '=', 'l.id'))),
                eb.exists(
                    eb
                        .selectFrom('lead_services as b')
                        .innerJoin('services as s', 's.id', 'b.service_id')
                        .select('b.lead_id')
                        .whereRef('b.lead_id', '=', 'l.id')
                        .where((w) => (started.category_id ? w.or([w('s.id', '=', serviceId), w('s.category_id', '=', started.category_id)]) : w('s.id', '=', serviceId))),
                ),
            ]),
        )
        .execute();
    for (const l of leads) {
        await tx.updateTable('leads').set({ status: 'won', patient_id: patientId, next_follow_up_on: null, outcome_reason: null, outcome_note: null, updated_at: new Date() }).where('id', '=', l.id).execute();
        await tx.insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: l.id, kind: 'status', body: seal('won'), created_by: userId }).execute();
        await closeTasks(tx, { clinicId, sourceRef: followRef(l.id), doneBy: userId });
        await audit('lead.converted', { type: 'lead', id: l.id }, { patient: patientId, by: 'treatment' }, tx);
    }
    return leads.length;
}

/**
 * The worker's step for one clinic: bring back deferred leads whose return day has come, then make the
 * follow-up task of each open lead whose day has come and close those whose lead moved on (leadFollow.ts,
 * decisions/0300). Result: tasks made. Side effects: as `reopenDeferredLeads`, tasks.
 */
export async function runLeadFollowUps(clinicId: number, today = localDate()): Promise<number> {
    await reopenDeferredLeads(clinicId, today);
    return syncLeadFollowTasks(clinicId, today);
}
