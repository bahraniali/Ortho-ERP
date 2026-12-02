/**
 * «لبخند ارتو»: the clinic's side of Ortho Smile (decisions/0037; Smile's spec §3 W3 and its
 * docs/integrations/clinic-api.md).
 *
 * Smile is the public smile-preview site. A clinic that switches on «نمایش در لبخند ارتو» is
 * listed in Smile's lead form; a person who made a preview and chose this clinic arrives in
 * «متقاضیان» with source `smile`, and Smile reads the lead's status back for its reports. With
 * Core's `smile_widget` module the clinic can also put Smile on its own site (the widget), pinned
 * to this clinic by a key the clinic sees once.
 *
 * Guarantees:
 * - every call is signed with SMILE_SECRET over the method, the path with its query, the timestamp,
 *   a nonce and the SHA-256 of the raw body (`smileCanonical`, decisions/0038), headers
 *   X-Smile-Timestamp / X-Smile-Nonce / X-Smile-Signature; at most five minutes old, compared in
 *   constant time, and each nonce is accepted once (`takeSmileNonce`), so a captured call can be
 *   neither replayed nor sent to another action;
 * - only clinics that opted in are listed or receive leads; the widget leaves the clinic only while
 *   the `smile_widget` module is active, and only as the key's SHA-256 and the allowed origins;
 * - a lead is delivered once per Smile ref (`smile:<ref>` in `leads.external_ref`), so Smile's
 *   retries never make a second lead; an open lead with the same mobile takes the ref instead;
 * - Smile only ever learns a lead's status, never notes, patients or anything else of the clinic.
 * Never: send patient data to Smile; accept a lead for a clinic that is not listed; store the
 * widget key itself.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { coreDecides, coreModulesOf, loadModuleRow } from '../app/modules.js';
import { audit } from '../audit/audit.js';
import { recordExternalLead, type LeadStatus } from '../crm/leads.js';
import type { AuthUser } from '../identity/users.js';
import { isMirror } from '../edition/edition.js';
import { enqueueCommand } from '../sync/commands.js';

/** Smile refuses a request older than this, and so does the clinic (clock skew either way). */
const MAX_SKEW_SECONDS = 300;

/** Smile's treatments (Smile's treatment catalog keys) and their Persian names, as Smile shows them. */
export const SMILE_TREATMENTS = {
    ortho: 'ارتودنسی',
    ortho_bleaching: 'ارتودنسی + بلیچینگ',
    ortho_composite: 'ارتودنسی + کامپوزیت',
    ortho_laminate: 'ارتودنسی + لمینت',
    bleaching: 'بلیچینگ',
    composite: 'کامپوزیت',
    laminate: 'لمینت',
    full_mouth: 'بازسازی کامل لبخند',
} as const;
export type SmileTreatment = keyof typeof SMILE_TREATMENTS;
const TREATMENT_KEYS = Object.keys(SMILE_TREATMENTS) as [SmileTreatment, ...SmileTreatment[]];

/**
 * What a listed clinic accepts until it says otherwise: the orthodontic ones. Ortho Clinic serves
 * orthodontic practices; cosmetic work is opt-in so nobody is sent a patient they do not treat
 * (decided by the development team under the owner's go 2026-10-25; to review).
 */
export const DEFAULT_TREATMENTS: SmileTreatment[] = ['ortho', 'ortho_bleaching', 'ortho_composite', 'ortho_laminate'];

/** Calls are accepted only while the server has Smile's shared key. */
export const smileEnabled = () => config.smile.secret.length >= 32;

/**
 * The first line of every canonical string. A new signing scheme gets a new tag, so a signature
 * made for one scheme can never pass as another (same idea as Core's `ortho-core-admin-v1`).
 */
export const SMILE_SIGNATURE_TAG = 'ortho-smile-clinic-v1';

/** A nonce: 16 to 64 URL-safe characters (Smile sends 16 random bytes in base64url). */
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

/** What one signed call is made of. `path` is the path with its query, exactly as sent. */
export interface SmileSignedParts {
    timestamp: string;
    nonce: string;
    method: string;
    path: string;
    body: Buffer | string;
}

/**
 * The string both sides sign, one field per line: tag, timestamp, nonce, method, path (with
 * query), hex SHA-256 of the raw body. Smile's server/src/domain/leads/targets.ts builds the same
 * one; both test suites check one fixed vector (phase 4 review: the first scheme covered only the
 * timestamp and body, so a captured body could be replayed, also to another action).
 */
export function smileCanonical(p: SmileSignedParts): string {
    const bodyHash = crypto.createHash('sha256').update(p.body).digest('hex');
    return [SMILE_SIGNATURE_TAG, p.timestamp, p.nonce, p.method.toUpperCase(), p.path, bodyHash].join('\n');
}

/** Hex HMAC-SHA256 of the canonical string under `secret`, as Smile signs its calls. */
export function smileSignature(secret: string, p: SmileSignedParts): string {
    return crypto.createHmac('sha256', secret).update(smileCanonical(p)).digest('hex');
}

/**
 * True for a fresh request signed with SMILE_SECRET; constant-time comparison. The nonce's single
 * use is checked apart (`takeSmileNonce`, it needs the database), after this, so unsigned calls
 * never write a row.
 */
export function smileRequestValid(p: SmileSignedParts, signature: string | undefined, now = Math.floor(Date.now() / 1000)): boolean {
    if (!smileEnabled() || !/^\d{9,12}$/.test(p.timestamp) || Math.abs(now - Number(p.timestamp)) > MAX_SKEW_SECONDS) return false;
    if (!NONCE.test(p.nonce) || !/^[0-9a-f]{64}$/.test(signature ?? '')) return false;
    const expected = Buffer.from(smileSignature(config.smile.secret, p), 'hex');
    return crypto.timingSafeEqual(expected, Buffer.from(signature!, 'hex'));
}

/** How long a nonce is kept: the window both ways (clock skew) plus a minute. */
const NONCE_KEEP_SECONDS = 2 * MAX_SKEW_SECONDS + 60;

/**
 * Takes a nonce for good: true the first time, false for a replay. Insert-first on the primary key
 * of `smile_nonces` (migration 0038), so two copies sent at the same instant cannot both pass.
 * Side effect: deletes nonces older than the window (a call that old fails the timestamp check).
 */
export async function takeSmileNonce(nonce: string): Promise<boolean> {
    await db().deleteFrom('smile_nonces').where('seen_at', '<', new Date(Date.now() - NONCE_KEEP_SECONDS * 1000)).execute();
    const res = await db().insertInto('smile_nonces').ignore().values({ nonce, seen_at: new Date() }).executeTakeFirst();
    return Number(res.numInsertedOrUpdatedRows ?? 0) === 1;
}

/**
 * Whether Core's `smile_widget` module is active for the clinic. Only Core grants it (it is a
 * package the clinic buys); a clinic Core does not decide for has no widget.
 */
export async function smileWidgetOn(clinicId: number): Promise<boolean> {
    const row = await loadModuleRow(clinicId);
    if (!row || !coreDecides(row.core_account_id)) return false;
    const modules = await coreModulesOf(row.core_account_id);
    return !!modules?.some((m) => m.key === 'smile_widget' && m.state === 'active');
}

const treatmentsOf = (raw: string | null): SmileTreatment[] => {
    const list = readJson<string[] | null>(raw, null);
    return Array.isArray(list) ? list.filter((t): t is SmileTreatment => t in SMILE_TREATMENTS) : [...DEFAULT_TREATMENTS];
};
const originsOf = (raw: string | null): string[] => readJson<string[]>(raw, []).filter((o) => typeof o === 'string');

/** One clinic as Smile's directory lists it. */
export interface SmileDirectoryClinic {
    id: string;
    name: string;
    city: string | null;
    province: null;
    address: string | null;
    phone: string | null;
    treatments: SmileTreatment[];
    widget: { key_hash: string; origins: string[] } | null;
}

/** `directory`: every active clinic that switched on «نمایش در لبخند ارتو». */
async function directory(): Promise<{ clinics: SmileDirectoryClinic[] }> {
    const rows = await db()
        .selectFrom('clinics')
        .select(['id', 'name', 'city', 'address', 'phone', 'smile_treatments', 'smile_widget_key_hash', 'smile_widget_origins'])
        .where('is_active', '=', 1)
        .where('smile_listed', '=', 1)
        .orderBy('id')
        .execute();
    const clinics: SmileDirectoryClinic[] = [];
    for (const r of rows) {
        const widget = r.smile_widget_key_hash && (await smileWidgetOn(r.id)) ? { key_hash: r.smile_widget_key_hash, origins: originsOf(r.smile_widget_origins) } : null;
        // Clinics keep no province; Smile groups by city and fills the province from its own list.
        clinics.push({ id: String(r.id), name: r.name, city: r.city, province: null, address: r.address, phone: r.phone, treatments: treatmentsOf(r.smile_treatments), widget });
    }
    return { clinics };
}

const leadSchema = z.object({
    clinic_id: z.coerce.number().int().positive(),
    ref: z.string().regex(/^smile:[A-Za-z0-9_-]{4,60}$/),
    name: z.string().trim().min(1).max(160),
    mobile: z.string().nullish(),
    treatment: z.enum(TREATMENT_KEYS).nullish(),
    interest: z.string().trim().max(120).nullish(),
    note: z.string().trim().max(500).nullish(),
    result_url: z.string().url().max(300).nullish(),
});

/** The Persian line reception reads in «علاقه»: the treatment, and that it came from Smile. */
function interestOf(treatment: SmileTreatment | null | undefined, interest: string | null | undefined): string {
    const what = interest || (treatment ? SMILE_TREATMENTS[treatment] : 'پیش‌نمایش لبخند');
    return `${what} (لبخند ارتو)`.slice(0, 160);
}

/**
 * `leads`: a person chose this clinic in Smile. Creates (or finds) the «متقاضی» with source `smile`
 * and status `new`; the person's note and the preview's link go in the lead's log, sealed.
 * Result `{lead_id}`; the same `ref` again answers the same lead and adds nothing.
 * Errors: 404 when the clinic is not listed in Smile; 422 for a bad field.
 * Side effects: audit `lead.created` (source only) for a new lead.
 */
export async function receiveSmileLead(body: unknown): Promise<{ lead_id: number; existing: boolean }> {
    const { v, clinicId, mobile, knownId } = await checkLead(body);
    if (knownId) return { lead_id: knownId, existing: true };
    const id = await recordExternalLead(clinicId, { ref: v.ref, name: v.name, mobile, source: 'smile', interest: interestOf(v.treatment, v.interest), status: 'new', followStatus: false });
    const lines = [v.note ? `یادداشت بیمار: ${v.note}` : null, v.result_url ? `پیش‌نمایش لبخند: ${v.result_url}` : null].filter(Boolean);
    if (lines.length) await db().insertInto('lead_notes').values({ clinic_id: clinicId, lead_id: id, kind: 'note', body: seal(lines.join('\n')), created_by: null }).execute();
    return { lead_id: id, existing: false };
}

/** A lead's fields checked, its listed clinic, its mobile, and the lead already made from its ref (if any). */
async function checkLead(body: unknown) {
    const v = parse(leadSchema, body);
    const clinic = await db().selectFrom('clinics').select(['id']).where('id', '=', v.clinic_id).where('is_active', '=', 1).where('smile_listed', '=', 1).executeTakeFirst();
    if (!clinic) throw new HttpError(404);
    const mobile = v.mobile ? normalizeMobile(v.mobile) : null;
    if (v.mobile && !mobile) throw ValidationError.of('mobile', 'شماره موبایل معتبر نیست.');
    const known = await db().selectFrom('leads').select('id').where('clinic_id', '=', clinic.id).where('external_ref', '=', v.ref).executeTakeFirst();
    return { v, clinicId: clinic.id, mobile, knownId: known?.id ?? null };
}

/**
 * `leads` on a mirror (decisions/0365): checked as on the clinic server, then queued as a `lead.intake` command
 * keyed by the Smile ref, which the clinic server turns into the lead. Result `{lead_id}` when the lead already
 * reached the mirror, else `{queued: true}` (Smile keeps no clinic lead id then).
 */
async function queueSmileLead(body: unknown): Promise<{ lead_id: number; existing: boolean } | { queued: true }> {
    const { v, clinicId, knownId } = await checkLead(body);
    if (knownId) return { lead_id: knownId, existing: true };
    await enqueueCommand({ clinicId, type: 'lead.intake', idempotencyKey: v.ref, actor: { kind: 'smile' }, payload: { source: 'smile', external_id: v.ref, body: body as Record<string, unknown> } });
    return { queued: true };
}

const outcomesSchema = z.object({ refs: z.array(z.string().max(80)).max(500) });

/**
 * `outcomes`: where Smile's leads stand now. Result `{refs: {ref: status}}` with the clinic's
 * status (new, contacted, booked, won, lost); a ref the clinic does not know is left out.
 */
async function outcomes(body: unknown): Promise<{ refs: Record<string, LeadStatus> }> {
    const { refs } = parse(outcomesSchema, body);
    const wanted = refs.filter((r) => r.startsWith('smile:'));
    if (!wanted.length) return { refs: {} };
    const rows = await db().selectFrom('leads').select(['external_ref', 'status']).where('external_ref', 'in', wanted).where('source', '=', 'smile').execute();
    return { refs: Object.fromEntries(rows.map((r) => [r.external_ref!, r.status as LeadStatus])) };
}

/** One signed call from Smile: `ping`, `directory`, `leads` or `outcomes`. Errors: 404 for another action. */
export async function handleSmileAction(action: string, body: unknown): Promise<unknown> {
    if (action === 'ping') return { ok: true, app: 'clinic' };
    if (action === 'directory') return directory();
    if (action === 'leads') return isMirror() ? queueSmileLead(body) : receiveSmileLead(body);
    if (action === 'outcomes') return outcomes(body);
    throw new HttpError(404);
}

/** What the «لبخند ارتو» settings page shows. The widget key itself is never shown again. */
export interface SmileSettingsView {
    enabled: boolean;
    listed: boolean;
    treatments: SmileTreatment[];
    widget: { allowed: boolean; has_key: boolean; origins: string[]; url: string };
}

/** The clinic's Smile settings. */
export async function smileSettings(clinicId: number): Promise<SmileSettingsView> {
    const c = await db().selectFrom('clinics').select(['smile_listed', 'smile_treatments', 'smile_widget_key_hash', 'smile_widget_origins']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    return {
        enabled: smileEnabled(),
        listed: !!c.smile_listed,
        treatments: treatmentsOf(c.smile_treatments),
        widget: { allowed: await smileWidgetOn(clinicId), has_key: !!c.smile_widget_key_hash, origins: originsOf(c.smile_widget_origins), url: config.smile.url },
    };
}

const MAX_ORIGINS = 10;
const settingsSchema = z.object({
    listed: z.boolean(),
    treatments: z.array(z.enum(TREATMENT_KEYS)).min(1, 'دست‌کم یک درمان را انتخاب کنید.'),
    origins: z
        .array(z.string().trim().toLowerCase().regex(/^https:\/\/[a-z0-9.-]+(:\d+)?$/, 'نشانی سایت باید مثل https://example.ir باشد.'))
        .max(MAX_ORIGINS, `حداکثر ${MAX_ORIGINS} سایت.`)
        .default([]),
});

/**
 * Save the switch, the accepted treatments and the widget's sites. Errors: 422 for a bad field.
 * Side effect: audit `smile.settings` (the switch, treatments and how many sites; never the key).
 */
export async function saveSmileSettings(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(settingsSchema, input);
    const origins = [...new Set(v.origins)];
    await db().updateTable('clinics').set({ smile_listed: v.listed ? 1 : 0, smile_treatments: toJson(v.treatments), smile_widget_origins: toJson(origins), updated_at: new Date() }).where('id', '=', clinicId).execute();
    await audit('smile.settings', { type: 'clinic', id: clinicId }, { listed: v.listed, treatments: v.treatments, origins: origins.length });
}

/**
 * A new widget key for the clinic's site; the old one stops working at Smile's next directory sync.
 * Result: the key, to show once (only its SHA-256 is kept). Errors: 403 without the `smile_widget`
 * module. Side effect: audit `smile.widget_key`.
 */
export async function newWidgetKey(user: AuthUser): Promise<string> {
    const clinicId = user.clinic!.clinicId;
    if (!(await smileWidgetOn(clinicId))) throw new HttpError(403, 'ابزار لبخند برای سایت مطب در امکانات فعال نیست.');
    const key = `sw_${crypto.randomBytes(24).toString('base64url')}`;
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    await db().updateTable('clinics').set({ smile_widget_key_hash: hash, updated_at: new Date() }).where('id', '=', clinicId).execute();
    await audit('smile.widget_key', { type: 'clinic', id: clinicId });
    return key;
}
