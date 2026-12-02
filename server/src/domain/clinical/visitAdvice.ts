/**
 * Advice at the end of a visit («توصیه‌های بعد از ویزیت», decisions/0289, owner's decision 2026-11-09): the
 * session proposes the advice its visit picked on the treatment's page (services/treatmentAdvice.ts); the doctor
 * sends it as is, edits the text for this patient, adds another advice of the treatment or removes one; the
 * signature sends it.
 *
 * Rules it guarantees:
 * - an advice goes into the patient's instruction list in the app only when its «در اپ» is on, the treatment is
 *   connected to the app and the patient is in the app; by SMS only when its «پیامک» is on, once, through the
 *   clinic's wallet in Ortho Core (the visit notices' outbox, messaging/notices.ts). A patient without the app
 *   gets only the SMS. With the app and both switches on, both are the default (owner's choice 2026-11-09);
 * - only the first signature sends: an amendment's signature sends nothing again;
 * - what was sent is kept with the session (session_advice), with the text as sent and each channel's result,
 *   so the session's file shows it even after the treatment's advice changes;
 * - the app list keeps its cap (app/instructions.ts MAX_INSTRUCTIONS) and never takes the same text twice;
 * - the clinic's record and the SMS's outbox row are written in the signature's transaction; the app and Core
 *   hear after the commit, and their failure never undoes the signature.
 * Never: send for another clinic's session; put advice text in audit data or logs.
 */
import { inBackground } from '../../lib/background.js';
import { afterCommit, db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { MAX_INSTRUCTIONS, pushListToApp } from '../app/instructions.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { sendNoticesNow } from '../messaging/notices.js';
import { adviceOfService, visitDefaults, type Advice } from '../services/treatmentAdvice.js';

/** One advice on the session: proposed, edited, or sent with each channel's result. */
export interface SessionAdviceItem {
    advice_id: number | null;
    title: string;
    body: string;
    in_app: boolean;
    sms: boolean;
    /** After the signature: sent, failed, full (no room in the app list); null when not for the app. */
    app_result: string | null;
    /** After the signature: queued, sending, sent, failed, skipped, stale, no_wallet or no_mobile; null without SMS. */
    sms_status: string | null;
}

/** The «توصیه‌های بعد از ویزیت» card of a session. */
export interface SessionAdviceView {
    /** The doctor may still change the list (a draft session, never signed). */
    editable: boolean;
    /** The signature sent it; `items` are what was sent. */
    sent: boolean;
    items: SessionAdviceItem[];
    /** The treatment's advice to add from. */
    choices: Advice[];
    /** The patient is in the app and the treatment is connected to it. */
    can_app: boolean;
    /** The clinic's wallet is connected and the patient has a mobile. */
    can_sms: boolean;
    /** What an SMS starts with, so the page counts its parts as Core will. */
    sms_prefix: string;
}

const itemSchema = z.object({
    advice_id: z.coerce.number().int().positive().nullable().optional(),
    title: z.string().trim().min(1, 'عنوان توصیه را بنویسید.').max(120, 'عنوان حداکثر ۱۲۰ نویسه است.'),
    body: z.string().trim().min(1, 'متن توصیه را بنویسید.').max(4000, 'متن توصیه حداکثر ۴۰۰۰ نویسه است.'),
    in_app: z.boolean().default(false),
    sms: z.boolean().default(false),
});
const listSchema = z.object({ items: z.array(itemSchema).max(MAX_INSTRUCTIONS, `حداکثر ${MAX_INSTRUCTIONS} توصیه برای یک ویزیت.`) });

/** Everything about a session the advice needs, read on one connection. */
interface Context {
    id: number;
    status: string;
    patientId: number;
    serviceId: number | null;
    visitCode: string | null;
    edited: boolean;
    canApp: boolean;
    hasMobile: boolean;
    hasWallet: boolean;
    clinicName: string;
}

async function contextOf(conn: Conn, clinicId: number, sessionId: number): Promise<Context | null> {
    const r = await conn
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .innerJoin('patients as p', 'p.id', 's.patient_id')
        .innerJoin('clinics as c', 'c.id', 's.clinic_id')
        .leftJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .leftJoin('services as sv', 'sv.id', 't.service_id')
        .leftJoin('appointments as ap', 'ap.id', 'v.appointment_id')
        .leftJoin('appointment_types as at', 'at.id', 'ap.appointment_type_id')
        .select(['s.id', 's.status', 's.patient_id', 's.advice_edited_at', 'sv.id as service_id', 'sv.app_treatment_type', 'at.code as visit_code', 'p.app_account_id', 'p.mobile', 'c.core_account_id', 'c.name as clinic_name'])
        .where('s.id', '=', sessionId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!r) return null;
    return {
        id: r.id,
        status: r.status,
        patientId: r.patient_id,
        serviceId: r.service_id ?? null,
        visitCode: r.visit_code ?? null,
        edited: !!r.advice_edited_at,
        canApp: !!r.app_account_id && !!r.app_treatment_type,
        hasMobile: !!r.mobile,
        hasWallet: !!r.core_account_id,
        clinicName: r.clinic_name,
    };
}

/** The visit's defaults as the session proposes them: «در اپ» only where it can reach the patient. */
function proposed(ctx: Context, defaults: Advice[]): SessionAdviceItem[] {
    return defaults.map((a) => ({ advice_id: a.id, title: a.title, body: a.body, in_app: a.in_app && ctx.canApp, sms: a.sms, app_result: null, sms_status: null }));
}

/** The SMS text: the clinic's name first, as on every message the clinic sends (messaging/notices.ts). */
export function adviceSms(clinicName: string, item: { title: string; body: string }): string {
    return `${smsPrefix(clinicName)}${item.title}\n${item.body}`;
}
const smsPrefix = (clinicName: string) => `${clinicName}: `;

/**
 * The session's advice card: the doctor's edited list, else the visit's defaults; after the signature, what was
 * sent with each channel's result. Null for a session without a treatment and nothing sent. No side effects.
 */
export async function sessionAdviceView(clinicId: number, sessionId: number): Promise<SessionAdviceView | null> {
    const ctx = await contextOf(db(), clinicId, sessionId);
    if (!ctx) throw new HttpError(404);
    const rows = await db()
        .selectFrom('session_advice as a')
        .leftJoin('patient_notices as n', 'n.id', 'a.notice_id')
        .select(['a.advice_id', 'a.title', 'a.body', 'a.in_app', 'a.sms', 'a.app_result', 'a.sms_result', 'a.sent_at', 'n.status as notice_status'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.session_id', '=', sessionId)
        .orderBy('a.position')
        .orderBy('a.id')
        .execute();
    const sent = rows.some((r) => r.sent_at);
    if (!ctx.serviceId && !rows.length) return null;
    const choices = ctx.serviceId ? await adviceOfService(db(), clinicId, ctx.serviceId) : [];
    const items: SessionAdviceItem[] =
        sent || ctx.edited
            ? rows.map((r) => ({ advice_id: r.advice_id, title: r.title, body: r.body, in_app: !!r.in_app, sms: !!r.sms, app_result: r.app_result, sms_status: r.notice_status ?? r.sms_result }))
            : proposed(ctx, ctx.serviceId ? await visitDefaults(db(), clinicId, ctx.serviceId, ctx.visitCode) : []);
    if (!sent && !items.length && !choices.length) return null;
    return { editable: ctx.status === 'draft' && !sent, sent, items, choices, can_app: ctx.canApp, can_sms: ctx.hasWallet && ctx.hasMobile, sms_prefix: smsPrefix(ctx.clinicName) };
}

/**
 * Save the doctor's list for this session (replaces the proposed one; empty sends nothing). Inputs: `items`, each
 * with its text and channels and, when it came from the treatment, `advice_id`. Throws HttpError 404 (another
 * clinic's session), ValidationError 'advice' (signed or being amended: it was sent with the first signature) or
 * on an item (`items.N.title`…, an advice of another treatment). Side effects: the session's version goes up, so
 * a signature on an older screen is refused; audit `clinical_session.advice_saved` (count only).
 */
export async function saveSessionAdvice(user: AuthUser, sessionId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        // Only the session's row is locked, as signSession locks it, so the two never wait on each other crosswise.
        const locked = await tx.selectFrom('clinical_sessions').select('id').where('id', '=', sessionId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!locked) throw new HttpError(404);
        await writeSessionAdvice(tx, user, sessionId, input);
    });
}

/**
 * The advice list the signature carries (decisions/0295): a doctor who edited the advice and signed without
 * «ذخیرهٔ توصیه‌ها» used to send the old text by SMS. signSession saves the list on screen first, in its own
 * transaction with the session's row already locked, so what is sent is exactly what the doctor saw.
 * Inputs: the open transaction, the signer, the session id and the items. Throws as saveSessionAdvice.
 * Side effects: as saveSessionAdvice.
 */
export async function saveAdviceWhileSigning(tx: Tx, user: AuthUser, sessionId: number, items: unknown): Promise<void> {
    await writeSessionAdvice(tx, user, sessionId, { items });
}

/** The list replaces the unsent rows; the caller holds the session's row lock. */
async function writeSessionAdvice(tx: Tx, user: AuthUser, sessionId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const ctx = await contextOf(tx, clinicId, sessionId);
    if (!ctx) throw new HttpError(404);
    if (ctx.status !== 'draft') throw ValidationError.of('advice', 'توصیه‌ها با امضای جلسه فرستاده شده‌اند و دیگر عوض نمی‌شوند.');
    const { items } = parse(listSchema, input);
    const known = new Set((ctx.serviceId ? await adviceOfService(tx, clinicId, ctx.serviceId) : []).map((a) => a.id));
    items.forEach((x, i) => {
        if (x.advice_id && !known.has(x.advice_id)) throw ValidationError.of(`items.${i}.advice_id`, 'این توصیه مال درمان این جلسه نیست.');
    });
    await tx.deleteFrom('session_advice').where('clinic_id', '=', clinicId).where('session_id', '=', ctx.id).where('sent_at', 'is', null).execute();
    if (items.length) {
        await tx
            .insertInto('session_advice')
            .values(items.map((x, position) => ({ clinic_id: clinicId, session_id: ctx.id, patient_id: ctx.patientId, advice_id: x.advice_id ?? null, title: x.title, body: x.body, in_app: x.in_app ? 1 : 0, sms: x.sms ? 1 : 0, position, created_by: user.id })))
            .execute();
    }
    await tx.updateTable('clinical_sessions').set((eb) => ({ advice_edited_at: new Date(), version: eb('version', '+', 1) })).where('id', '=', ctx.id).execute();
    await audit('clinical_session.advice_saved', { type: 'clinical_session', id: ctx.id }, { count: items.length }, tx);
}

/**
 * The signature's hook (clinical/sessions.ts signSession): send the session's advice — the doctor's list, else
 * the visit's defaults — inside the signature's transaction, once. Inputs: the open transaction, the signer and
 * the session as signSession locked it. Side effects: session_advice rows with sent_at; the app's advice joins
 * the patient's instruction list; an SMS row in patient_notices per advice with «پیامک»; after the commit, started
 * and not awaited (lib/background.ts), the list to ORTHO Lab and the SMS to Core; audit `clinical_session.advice_sent` (counts only).
 */
export async function sendVisitAdvice(tx: Tx, user: AuthUser, session: { id: number; status: string }): Promise<void> {
    // An amendment reopens a signed session: its advice went with the first signature (decisions/0289).
    if (session.status === 'amending') return;
    const clinicId = user.clinic!.clinicId;
    const already = await tx.selectFrom('session_advice').select('id').where('clinic_id', '=', clinicId).where('session_id', '=', session.id).where('sent_at', 'is not', null).executeTakeFirst();
    if (already) return;
    const ctx = await contextOf(tx, clinicId, session.id);
    if (!ctx) return;
    const items = ctx.edited ? await draftItems(tx, clinicId, ctx.id) : proposed(ctx, ctx.serviceId ? await visitDefaults(tx, clinicId, ctx.serviceId, ctx.visitCode) : []);
    await tx.deleteFrom('session_advice').where('clinic_id', '=', clinicId).where('session_id', '=', ctx.id).where('sent_at', 'is', null).execute();
    if (!items.length) return;
    const room = await appRoom(tx, clinicId, ctx.patientId);
    const now = new Date();
    const appRows: number[] = [];
    const notices: number[] = [];
    for (const [position, x] of items.entries()) {
        const app = x.in_app && ctx.canApp;
        const r = await tx
            .insertInto('session_advice')
            .values({ clinic_id: clinicId, session_id: ctx.id, patient_id: ctx.patientId, advice_id: x.advice_id, title: x.title, body: x.body, in_app: app ? 1 : 0, sms: x.sms ? 1 : 0, position, sent_at: now, created_by: user.id })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        const set: { app_result?: string; sms_result?: string; notice_id?: number } = {};
        if (app) {
            set.app_result = room.add(x) ? 'pending' : 'full';
            if (set.app_result === 'pending') appRows.push(id);
        }
        if (x.sms) {
            const sms = await queueSms(tx, clinicId, ctx, id, x);
            Object.assign(set, sms);
            if (sms.notice_id) notices.push(sms.notice_id);
        }
        if (Object.keys(set).length) await tx.updateTable('session_advice').set(set).where('id', '=', id).execute();
    }
    await room.save(user.id);
    await audit('clinical_session.advice_sent', { type: 'clinical_session', id: ctx.id }, { count: items.length, app: appRows.length, sms: notices.length }, tx);
    // Not awaited by the signature (review 2026-11-15): the lab's push may take 15 s and each SMS 10 s on Core.
    // The SMS rows are queued, so the worker sends what this attempt does not; a graceful stop waits for it.
    afterCommit(() =>
        inBackground('session advice', async () => {
            if (appRows.length) {
                const result = await pushListToApp(user, ctx.patientId);
                await db().updateTable('session_advice').set({ app_result: result === 'failed' ? 'failed' : 'sent' }).where('clinic_id', '=', clinicId).where('id', 'in', appRows).execute();
            }
            await sendNoticesNow(notices);
        }),
    );
}

async function draftItems(conn: Conn, clinicId: number, sessionId: number): Promise<SessionAdviceItem[]> {
    const rows = await conn.selectFrom('session_advice').select(['advice_id', 'title', 'body', 'in_app', 'sms']).where('clinic_id', '=', clinicId).where('session_id', '=', sessionId).where('sent_at', 'is', null).orderBy('position').orderBy('id').execute();
    return rows.map((r) => ({ advice_id: r.advice_id, title: r.title, body: r.body, in_app: !!r.in_app, sms: !!r.sms, app_result: null, sms_status: null }));
}

/**
 * The patient's app list as it fills: a text already on it counts as delivered (never twice), a new one takes a
 * place while the lab's cap allows; `save` appends the new ones after the list's last place.
 */
async function appRoom(tx: Tx, clinicId: number, patientId: number) {
    const have = await tx.selectFrom('patient_instructions').select(['title', 'body', 'position']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).execute();
    const added: Array<{ title: string; body: string }> = [];
    const same = (a: { title: string; body: string }, b: { title: string; body: string }) => a.title === b.title && a.body === b.body;
    return {
        add(x: { title: string; body: string }): boolean {
            if (have.some((h) => same(h, x)) || added.some((a) => same(a, x))) return true;
            if (have.length + added.length >= MAX_INSTRUCTIONS) return false;
            added.push({ title: x.title, body: x.body });
            return true;
        },
        async save(by: number): Promise<void> {
            if (!added.length) return;
            let position = have.reduce((m, r) => Math.max(m, r.position + 1), 0);
            await tx.insertInto('patient_instructions').values(added.map((x) => ({ clinic_id: clinicId, patient_id: patientId, title: x.title, body: x.body, source: null, position: position++, created_by: by }))).execute();
        },
    };
}

/** The advice's SMS into the clinic's outbox, or why it cannot go. */
async function queueSms(tx: Tx, clinicId: number, ctx: Context, rowId: number, x: { title: string; body: string }): Promise<{ sms_result: string; notice_id?: number }> {
    if (!ctx.hasMobile) return { sms_result: 'no_mobile' };
    if (!ctx.hasWallet) return { sms_result: 'no_wallet' };
    const r = await tx
        .insertInto('patient_notices')
        .values({ clinic_id: clinicId, patient_id: ctx.patientId, appointment_id: null, kind: 'advice', notice_key: `advice-${rowId}`, channel: 'sms', text: adviceSms(ctx.clinicName, x) })
        .executeTakeFirstOrThrow();
    return { sms_result: 'queued', notice_id: Number(r.insertId) };
}
