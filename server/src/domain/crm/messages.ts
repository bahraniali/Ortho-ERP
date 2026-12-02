/**
 * Messages to an enquiry («پیام به متقاضی», decisions/0302, owner's go 2026-11-09): an SMS or Bale message sent by
 * hand from the lead's page, with the clinic's saved wordings, or by an automation rule's `send_message` action
 * (automation/runner.ts), e.g. a welcome after the first enquiry or a win-back months after «هزینه زیاد است».
 *
 * Responsible for: the saved wordings, queueing a message with its line in the lead's log (an outbox, written in the
 * caller's transaction), and sending queued messages through the clinic's wallet in Ortho Core (messaging/core.ts).
 *
 * Rules it guarantees:
 * - the same limits as every other message to a patient (notifications/delivery.ts, policy `notifications.limits`,
 *   decisions/0103): nothing leaves during the clinic's quiet hours (it waits for the morning), and a rule's message
 *   to someone who already had the day's cap waits for the next day; a message typed by a person passes the cap,
 *   since someone chose to send it now (decided by the development team under the owner's go 2026-11-09; to review);
 * - each message is charged once: its key is unique per clinic and Core's idempotency key covers a retry; a Core
 *   outage leaves it queued, up to MAX_ATTEMPTS, and one still unsent after STALE_HOURS is dropped, since a late
 *   «we'll call you» would mislead;
 * - every message to a lead is a line of kind `message` in its log, pointing at the message, so the page shows
 *   whether it went; the text is sealed (it can name a treatment);
 * - words in braces are only the known ones ({name}, {clinic}, {clinic_phone}); {name} is the first word of the
 *   name, as every message to a patient (messaging/visitText.ts).
 * Never: call Core inside a transaction, send without a connected wallet, or put message text in logs or audit.
 */
import { randomUUID } from 'node:crypto';
import { db, sql, transaction, type Conn, type Tx } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { localDate, localMinutes, zonedInstant } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { CoreApiError, sendClinicMessage, worthRetrying } from '../messaging/core.js';
import { recipientOf } from '../messaging/visitText.js';
import { inQuietHours, messagesToday } from '../notifications/delivery.js';
import { policy } from '../policies/policies.js';

/** How a message travels, as Core's /messages takes it. */
export const MESSAGE_CHANNELS = { auto: 'بله، وگرنه پیامک', sms: 'پیامک', bale: 'بله' } as const;
export type MessageChannel = keyof typeof MESSAGE_CHANNELS;
const CHANNEL_KEYS = Object.keys(MESSAGE_CHANNELS) as [MessageChannel, ...MessageChannel[]];

/** The words a message may hold, filled when it is queued. */
export const MESSAGE_WORDS = { name: 'نام', clinic: 'نام مطب', clinic_phone: 'تلفن مطب' } as const;

/** Longest text: three SMS parts in Persian, enough for a short note and a phone number. */
export const MAX_MESSAGE_LENGTH = 500;

const BATCH = 100;
const STALE_HOURS = 24;
const MAX_ATTEMPTS = 20;

/** The words in braces that are not ones a message may hold. Pure. */
export function unknownWords(text: string): string[] {
    return [...text.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).filter((w) => !(w in MESSAGE_WORDS));
}

/** The text with its words filled; line breaks are kept, since a message reads them. Pure. */
export function fillMessage(text: string, words: Record<keyof typeof MESSAGE_WORDS, string>): string {
    return text.replace(/\{([a-z_]+)\}/g, (m, w: string) => (w in words ? words[w as keyof typeof MESSAGE_WORDS] : m)).trim();
}

const firstWord = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

const textField = z
    .string()
    .trim()
    .min(1, 'متن پیام را بنویسید.')
    .max(MAX_MESSAGE_LENGTH, `پیام حداکثر ${MAX_MESSAGE_LENGTH} نویسه است.`)
    .refine((t) => !unknownWords(t).length, (t) => ({ message: `این کلمه‌ها در پیام شناخته نیستند: ${unknownWords(t).map((w) => `{${w}}`).join('، ')}` }));

/** The text a rule's `send_message` action may carry (automation/rules.ts). */
export const ruleMessageText = textField;
export const channelField = z.enum(CHANNEL_KEYS).default('auto');

// ---------------------------------------------------------------- saved wordings

/** One saved wording. */
export interface MessageTemplate {
    id: number;
    title: string;
    body: string;
    is_active: boolean;
}

/** The clinic's saved wordings, oldest first; only those in use unless `all`. No side effects. */
export async function listTemplates(clinicId: number, all = false): Promise<MessageTemplate[]> {
    let q = db().selectFrom('message_templates').select(['id', 'title', 'body', 'is_active']).where('clinic_id', '=', clinicId);
    if (!all) q = q.where('is_active', '=', 1);
    return (await q.orderBy('id').execute()).map((t) => ({ ...t, is_active: !!t.is_active }));
}

const templateSchema = z.object({ title: z.string().trim().min(2, 'عنوان را بنویسید.').max(80), body: textField, is_active: z.boolean().default(true) });

/**
 * Add a wording (`id` null) or change one. Errors: 404 for another clinic's, 422 for a bad field or an unknown word.
 * Result: its id. Side effects: audit `message_template.saved` (id only).
 */
export async function saveTemplate(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    // Another clinic's wording is 404 before its body is read, so a probe learns nothing from the validation.
    if (id && !(await db().selectFrom('message_templates').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(templateSchema, input);
    const values = { title: v.title, body: v.body, is_active: v.is_active ? 1 : 0 };
    if (id) {
        await db().updateTable('message_templates').set(values).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    } else {
        const r = await db().insertInto('message_templates').values({ clinic_id: clinicId, ...values, created_by: user.id }).executeTakeFirstOrThrow();
        id = Number(r.insertId);
    }
    await audit('message_template.saved', { type: 'message_template', id });
    return id;
}

// ---------------------------------------------------------------- queueing

/** The clinic's name and phone, and whether it can pay for messages. */
async function clinicOf(conn: Conn, clinicId: number) {
    return conn.selectFrom('clinics').select(['name', 'phone', 'core_account_id']).where('id', '=', clinicId).executeTakeFirstOrThrow();
}

interface Queued {
    clinicId: number;
    leadId: number | null;
    patientId: number | null;
    mobile: string;
    channel: MessageChannel;
    text: string;
    source: 'manual' | 'rule';
    key: string;
    ruleRunId?: number | null;
    templateId?: number | null;
    by: number | null;
}

/** Write the message and its line in the lead's log. Returns its id, or null when the key was already queued. */
async function queue(tx: Tx, m: Queued): Promise<number | null> {
    const r = await tx
        .insertInto('crm_messages')
        .ignore()
        .values({ clinic_id: m.clinicId, lead_id: m.leadId, patient_id: m.patientId, mobile: m.mobile, channel: m.channel, text: seal(m.text)!, source: m.source, message_key: m.key, rule_run_id: m.ruleRunId ?? null, template_id: m.templateId ?? null, created_by: m.by })
        .executeTakeFirst();
    if (!Number(r.numInsertedOrUpdatedRows)) return null;
    const id = Number(r.insertId);
    if (m.leadId) await tx.insertInto('lead_notes').values({ clinic_id: m.clinicId, lead_id: m.leadId, kind: 'message', body: seal(m.text), message_id: id, created_by: m.by }).execute();
    return id;
}

const manualSchema = z.object({ text: textField, channel: channelField, template_id: z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null) });

/**
 * Send a message to a lead by hand, from its page. It goes at once, or after the clinic's quiet hours when typed
 * during them. Result: the message's id and where it stands («sent», «queued», «failed»).
 * Errors: 404 for another clinic's lead; 422 `mobile` (the lead has none), `core` (no wallet connected), `text`.
 * Side effects: a `crm_messages` row, a `message` line in the lead's log, audit `lead.message` (channel and wording
 * id only), a charge in the clinic's wallet once Core takes it.
 */
export async function sendLeadMessage(user: AuthUser, leadId: number, input: unknown, now: Date = new Date()): Promise<{ id: number; status: string }> {
    const clinicId = user.clinic!.clinicId;
    const lead = await db().selectFrom('leads').select(['id', 'name', 'mobile']).where('id', '=', leadId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!lead) throw new HttpError(404);
    const v = parse(manualSchema, input);
    if (!lead.mobile) throw ValidationError.of('mobile', 'این متقاضی شمارهٔ موبایل ندارد.');
    const clinic = await clinicOf(db(), clinicId);
    if (!clinic.core_account_id) throw ValidationError.of('core', 'کیف پول پیام‌رسانی مطب هنوز وصل نشده است (تنظیمات ← پیام‌رسانی).');
    if (v.template_id && !(await db().selectFrom('message_templates').select('id').where('id', '=', v.template_id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw ValidationError.of('template_id', 'این متن آماده در مطب نیست.');
    const text = fillMessage(v.text, { name: firstWord(lead.name), clinic: clinic.name, clinic_phone: clinic.phone ?? '' });
    const id = await transaction(async (tx) => {
        const made = await queue(tx, { clinicId, leadId, patientId: null, mobile: lead.mobile!, channel: v.channel, text, source: 'manual', key: `manual-${randomUUID()}`, templateId: v.template_id, by: user.id });
        await audit('lead.message', { type: 'lead', id: leadId }, { channel: v.channel, template: v.template_id }, tx);
        return made!;
    });
    await sendCrmMessagesNow([id], now);
    const row = await db().selectFrom('crm_messages').select('status').where('id', '=', id).executeTakeFirstOrThrow();
    return { id, status: row.status };
}

/** A rule's run, as much as its message needs. */
export interface RuleRun {
    id: number;
    clinic_id: number;
    lead_id: number | null;
    patient_id: number | null;
}

/**
 * Queue a rule's `send_message` for its run (automation/runner.ts), in the run's transaction; it is sent after the
 * commit. The message goes to the run's lead's mobile, else the patient's (or guardian's, visitText.ts
 * `recipientOf`); it is logged on the run's lead, else on the patient's live consultation. Nothing is queued without
 * a connected wallet or someone to send to. The worker's next step in the same tick sends it (`sendQueuedCrmMessages`,
 * after the automation step). Result: the message's id, or null.
 */
export async function queueRuleMessage(tx: Tx, run: RuleRun, action: { text: string; channel: MessageChannel }, key: string): Promise<number | null> {
    const clinic = await clinicOf(tx, run.clinic_id);
    if (!clinic.core_account_id) return null;
    const lead = run.lead_id ? await tx.selectFrom('leads').select(['id', 'name', 'mobile']).where('id', '=', run.lead_id).executeTakeFirst() : undefined;
    const patient = run.patient_id ? await tx.selectFrom('patients').select(['first_name']).where('id', '=', run.patient_id).executeTakeFirst() : undefined;
    const mobile = lead?.mobile ?? (run.patient_id ? await recipientOf(run.patient_id, tx) : null);
    if (!mobile) return null;
    const name = lead ? firstWord(lead.name) : (patient?.first_name ?? '');
    const logOn = lead?.id ?? (run.patient_id ? await liveLeadOf(tx, run.clinic_id, run.patient_id) : null);
    const text = fillMessage(action.text, { name, clinic: clinic.name, clinic_phone: clinic.phone ?? '' });
    return queue(tx, { clinicId: run.clinic_id, leadId: logOn, patientId: run.patient_id, mobile, channel: action.channel, text, source: 'rule', key, ruleRunId: run.id, by: null });
}

/** The patient's newest open or deferred consultation linked to the record (leads.ts LIVE_STATUSES), if any. */
async function liveLeadOf(conn: Conn, clinicId: number, patientId: number): Promise<number | null> {
    const l = await conn.selectFrom('leads').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('status', 'in', ['new', 'contacted', 'booked', 'consulted', 'deferred']).orderBy('id', 'desc').executeTakeFirst();
    return l?.id ?? null;
}

// ---------------------------------------------------------------- sending

type Row = { id: number; clinic_id: number; patient_id: number | null; mobile: string; channel: string; text: string; source: string; message_key: string; attempts: number };

/** One clinic's limits in one pass: inside quiet hours, and the daily cap per person (0 = none). */
type Limits = { quiet: boolean; cap: number };

/**
 * The worker's step: drop stale messages, then send queued ones under each clinic's limits. Result: how many were
 * sent. Side effects: charges in each clinic's wallet in Core, the rows' status.
 */
export async function sendQueuedCrmMessages(now: Date = new Date()): Promise<number> {
    await db().updateTable('crm_messages').set({ status: 'dropped', error: 'stale' }).where('status', '=', 'queued').where('created_at', '<', new Date(now.getTime() - STALE_HOURS * 3600_000)).execute();
    const rows = await db().selectFrom('crm_messages').select(['id', 'clinic_id', 'patient_id', 'mobile', 'channel', 'text', 'source', 'message_key', 'attempts']).where('status', '=', 'queued').orderBy('id').limit(BATCH).execute();
    return sendRows(rows, now);
}

/**
 * Send these queued messages now rather than at the worker's next tick (a message typed by hand). The same claim and limits as the worker's. Never throws: what Core does not take stays queued.
 */
export async function sendCrmMessagesNow(ids: number[], now: Date = new Date()): Promise<void> {
    if (!ids.length) return;
    try {
        const rows = await db().selectFrom('crm_messages').select(['id', 'clinic_id', 'patient_id', 'mobile', 'channel', 'text', 'source', 'message_key', 'attempts']).where('id', 'in', ids).where('status', '=', 'queued').orderBy('id').execute();
        await sendRows(rows, now);
    } catch (err) {
        logger.warn({ err }, 'crm messages not sent at once; the worker sends them');
    }
}

async function sendRows(rows: Row[], now: Date): Promise<number> {
    const limits = new Map<number, Limits>();
    let sent = 0;
    for (const m of rows) {
        if (!(await mayGo(m, now, limits))) continue;
        const claim = await db().updateTable('crm_messages').set({ status: 'sending', attempts: sql`attempts + 1` }).where('id', '=', m.id).where('status', '=', 'queued').executeTakeFirst();
        if (!Number(claim.numUpdatedRows)) continue;
        if (await sendOne(m)) sent++;
    }
    return sent;
}

/** Whether a message may go now: never in quiet hours; a rule's message only under the day's cap per person. */
async function mayGo(m: Row, now: Date, limits: Map<number, Limits>): Promise<boolean> {
    let l = limits.get(m.clinic_id);
    if (!l) {
        const p = await policy(m.clinic_id, 'notifications.limits');
        l = { quiet: inQuietHours(Math.floor(localMinutes(now) / 60), p.quiet_from, p.quiet_to), cap: p.daily_cap };
        limits.set(m.clinic_id, l);
    }
    if (l.quiet) return false;
    if (m.source === 'manual' || !l.cap) return true;
    return (await sentToday(m, now)) < l.cap;
}

/** Messages this person got today: these by mobile, and, for a patient, every other message to them. */
async function sentToday(m: Row, now: Date): Promise<number> {
    let q = db().selectFrom('crm_messages').select((eb) => eb.fn.countAll<number>().as('n')).where('mobile', '=', m.mobile).where('status', '=', 'sent').where('sent_at', '>=', zonedInstant(localDate(now), 0));
    // A patient's own messages of this kind are counted by `messagesToday` already.
    if (m.patient_id) q = q.where('patient_id', 'is', null);
    const own = await q.executeTakeFirst();
    return Number(own?.n ?? 0) + (m.patient_id ? await messagesToday(m.patient_id, now) : 0);
}

async function sendOne(m: Row): Promise<boolean> {
    const row = db().updateTable('crm_messages').where('id', '=', m.id);
    try {
        const { message } = await sendClinicMessage(m.clinic_id, { to: m.mobile, text: open(m.text) ?? '', key: `crm-${m.message_key}`, channel: m.channel as MessageChannel });
        await row.set({ status: 'sent', core_message_id: message.id, error: null, sent_at: new Date() }).execute();
        return true;
    } catch (e) {
        if (e instanceof ValidationError) {
            await row.set({ status: 'failed', error: 'no wallet' }).execute();
            return false;
        }
        if (!(e instanceof CoreApiError)) throw e;
        const again = worthRetrying(e) && m.attempts + 1 < MAX_ATTEMPTS;
        await row.set({ status: again ? 'queued' : 'failed', error: `${e.code}`.slice(0, 255) }).execute();
        logger.warn({ clinic: m.clinic_id, message: m.id, status: e.status, code: e.code }, 'crm message not sent');
        return false;
    }
}
