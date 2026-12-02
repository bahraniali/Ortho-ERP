/**
 * The clinic's side of Ortho Space's account linking (owner's scenario S8, decisions/0027;
 * contract: Space's docs/integrations/account-linking.md, where the clinic is one more app).
 *
 * A Space member asks Space to link their clinic account. Space looks the member's verified mobile
 * up here, shows the name it found, and on the member's confirmation asks here to record the link.
 * Space then shows the doctor's basic clinic details on their members-only profile.
 *
 * Guarantees: only doctors (active clinicians) of clinics with the `space` module are found, so a
 * resident never is (decisions/0017); every request is signed with SPACE_SECRET and at most five
 * minutes old; only the doctor's name and their clinics' names and cities leave the clinic.
 * Never: send patient data, phones of other people, or anything about a clinic without the module.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { moduleOn } from '../app/modules.js';
import { audit } from '../audit/audit.js';
import { DOCTOR_ROLES } from '../identity/roles.js';

/** Space refuses a request older than this, and so does the clinic. */
const MAX_SKEW_SECONDS = 300;
/** The name Space knows the clinic by in `X-Space-App` (Space's APPS list). */
export const SPACE_APP_NAME = 'clinic';

/** Linking is on when the server has Space's address and the shared key. */
export const spaceEnabled = () => !!config.space.url && config.space.secret.length >= 32;

/** `sha256=` + hex HMAC-SHA256(key, "<timestamp>.<raw body>"), as Space signs both ways. */
export function spaceSignature(secret: string, timestamp: string, raw: string): string {
    return 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
}

/** True for a fresh request signed with SPACE_SECRET; constant-time comparison. */
export function spaceRequestValid(raw: Buffer, timestamp: string | undefined, signature: string | undefined, now = Math.floor(Date.now() / 1000)): boolean {
    if (!spaceEnabled() || !timestamp || !/^\d+$/.test(timestamp) || Math.abs(now - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
    const expected = Buffer.from(spaceSignature(config.space.secret, timestamp, raw.toString('utf8')));
    const sent = Buffer.from(signature ?? '');
    return sent.length === expected.length && crypto.timingSafeEqual(sent, expected);
}

/** How long a used signature is remembered: longer than the window either side of now. */
const SIGNATURE_KEEP_SECONDS = 2 * MAX_SKEW_SECONDS + 60;

/**
 * Take a valid request's signature once; false when it was already used. Space's signature covers
 * only "<timestamp>.<body>", not the action, so without this a captured `link` could be replayed or
 * sent to /unlink within the window (security audit 2026-11-09). Call only after
 * spaceRequestValid, so unsigned calls never write a row. Side effect: a `space_signatures` row,
 * and old rows deleted.
 */
export async function takeSpaceSignature(signature: string): Promise<boolean> {
    const hex = signature.replace(/^sha256=/, '');
    await db().deleteFrom('space_signatures').where('seen_at', '<', new Date(Date.now() - SIGNATURE_KEEP_SECONDS * 1000)).execute();
    const res = await db().insertInto('space_signatures').ignore().values({ signature: hex, seen_at: new Date() }).executeTakeFirst();
    return Number(res.numInsertedOrUpdatedRows ?? 0) === 1;
}

/** What Space shows about a doctor: their name and the clinics (name, city) that have the module. */
export interface SpaceDoctor {
    id: string;
    name: string;
    clinics: { name: string; city: string | null }[];
}

/** The doctor with this mobile, if they are an active clinician in at least one clinic with `space`. */
async function doctorByMobile(mobile: string): Promise<(SpaceDoctor & { userId: number; spaceUserId: number | null }) | null> {
    const rows = await db()
        .selectFrom('users as u')
        .innerJoin('staff as s', 's.user_id', 'u.id')
        .innerJoin('clinics as c', 'c.id', 's.clinic_id')
        .select(['u.id as user_id', 'u.name', 'u.space_user_id', 'c.id as clinic_id', 'c.name as clinic_name', 'c.city'])
        .where('u.mobile', '=', mobile)
        .where('u.is_active', '=', 1)
        .where('s.is_active', '=', 1)
        .where('s.is_clinician', '=', 1)
        // A provider who is not a doctor (an assistant, decisions/0312) is never this clinic's doctor outside it.
        .where('s.role', 'in', DOCTOR_ROLES)
        .where('c.is_active', '=', 1)
        .orderBy('c.id')
        .execute();
    const withModule = [];
    for (const r of rows) if (await moduleOn(r.clinic_id, 'space')) withModule.push(r);
    if (!withModule.length) return null;
    const first = withModule[0];
    return {
        userId: first.user_id,
        spaceUserId: first.space_user_id,
        id: String(first.user_id),
        name: first.name,
        clinics: withModule.map((r) => ({ name: r.clinic_name, city: r.city })),
    };
}

const lookupSchema = z.object({ mobile: z.string() });
const linkSchema = z.object({ mobile: z.string(), id: z.string(), space_user_id: z.coerce.number().int().positive(), space_username: z.string().trim().max(80).nullish() });
const unlinkSchema = z.object({ id: z.string(), space_user_id: z.coerce.number().int().positive() });

/** `lookup`: the doctor behind a mobile, or `{found: false}`. Stores nothing. */
async function lookup(body: unknown) {
    const mobile = normalizeMobile(parse(lookupSchema, body).mobile);
    const d = mobile ? await doctorByMobile(mobile) : null;
    return d ? { found: true, id: d.id, name: d.name, profile_url: null, clinics: d.clinics } : { found: false };
}

/**
 * `link`: check again that `id` is the doctor with `mobile`, then record the Space member. Repeating
 * it for the same pair is fine. Errors: 404 when the doctor is not found, 409 when the doctor is
 * already linked to another Space member. Audited `space.linked`.
 */
async function link(body: unknown) {
    const v = parse(linkSchema, body);
    const mobile = normalizeMobile(v.mobile);
    const d = mobile ? await doctorByMobile(mobile) : null;
    if (!d || d.id !== v.id) throw new HttpError(404);
    if (d.spaceUserId && d.spaceUserId !== v.space_user_id) throw new HttpError(409);
    if (!d.spaceUserId) {
        await db().updateTable('users').set({ space_user_id: v.space_user_id, space_username: v.space_username ?? null, space_linked_at: new Date() }).where('id', '=', d.userId).execute();
        await audit('space.linked', { type: 'user', id: d.userId }, { space_user_id: v.space_user_id });
    }
    return { ok: true, id: d.id, name: d.name, profile_url: null, clinics: d.clinics };
}

/** `unlink`: Space's member removed the link there. Answers ok also when no link existed. Audited. */
async function unlinkFromSpace(body: unknown) {
    const v = parse(unlinkSchema, body);
    const userId = Number(v.id);
    if (!Number.isInteger(userId)) return { ok: true };
    const r = await db().updateTable('users').set({ space_user_id: null, space_username: null, space_linked_at: null }).where('id', '=', userId).where('space_user_id', '=', v.space_user_id).executeTakeFirst();
    if (Number(r.numUpdatedRows)) await audit('space.unlinked', { type: 'user', id: userId }, { by: 'space' });
    return { ok: true };
}

/** One signed call from Space: `ping`, `lookup`, `link` or `unlink`. Errors: 404 for another action. */
export async function handleSpaceAction(action: string, body: unknown): Promise<unknown> {
    if (action === 'ping') return { ok: true, app: SPACE_APP_NAME };
    if (action === 'lookup') return lookup(body);
    if (action === 'link') return link(body);
    if (action === 'unlink') return unlinkFromSpace(body);
    throw new HttpError(404);
}

/** The signed-in person's link, for «حساب من». */
export async function spaceLinkOf(userId: number) {
    const u = await db().selectFrom('users').select(['space_username', 'space_linked_at']).where('id', '=', userId).executeTakeFirstOrThrow();
    return { enabled: spaceEnabled(), linked: !!u.space_linked_at, username: u.space_username, linked_at: u.space_linked_at, url: config.space.url || null };
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;
let fetcher: Fetch = (url, init) => fetch(url, init);

/** Tests stand in for Space. */
export function setSpaceFetch(f: Fetch | null): void {
    fetcher = f ?? ((url, init) => fetch(url, init));
}

/**
 * The doctor removes the link from the clinic: forget it here, then tell Space (`unlink`) when it
 * can be reached; a failure is logged, never shown, since the link is already gone here. Audited.
 */
export async function unlinkSpace(userId: number): Promise<void> {
    const u = await db().selectFrom('users').select('space_user_id').where('id', '=', userId).executeTakeFirstOrThrow();
    if (!u.space_user_id) return;
    await db().updateTable('users').set({ space_user_id: null, space_username: null, space_linked_at: null }).where('id', '=', userId).execute();
    await audit('space.unlinked', { type: 'user', id: userId }, { by: 'clinic' });
    if (!spaceEnabled()) return;
    const raw = JSON.stringify({ id: String(userId) });
    const ts = String(Math.floor(Date.now() / 1000));
    try {
        const r = await fetcher(`${config.space.url}/api/partner/v1/unlink`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Space-Timestamp': ts, 'X-Space-Signature': spaceSignature(config.space.secret, ts, raw), 'X-Space-App': SPACE_APP_NAME },
            body: raw,
            signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) logger.warn({ status: r.status }, 'space unlink refused');
    } catch (e) {
        logger.warn({ err: (e as Error).message }, 'space unlink failed');
    }
}
