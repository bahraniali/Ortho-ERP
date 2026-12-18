/**
 * The recipient's secure access to a letter and their read-back confirmation (phase 6.3, decisions/0088).
 *
 * The flow: the doctor sends the letter «با پیوند» → the recipient opens /l/<token> → a one-time code,
 * sent by SMS to the recipient's mobile on the letter or read out by the clinic over the phone, opens
 * it in that browser → the recipient reads the letter and its attachments → when the template asks
 * for it, they confirm what they will do by typing the tooth numbers again and their name.
 *
 * Rules:
 * - the link alone shows nothing about the patient: the clinic's name and that a letter waits; the
 *   letter opens only with a code (owner's design 2026-10-27: evidence the recipient read the order);
 * - the token is random, kept sealed and as a keyed hash; it works for 30 days after sending;
 * - a code is never stored or logged, only its keyed hash; 15 minutes, 5 tries, used once; a new code
 *   voids the older ones; an opened browser keeps the letter for 12 hours;
 * - read-back: the typed teeth must be exactly the teeth the request names, so 41 typed for 14 is
 *   refused, not accepted;
 * - opening and confirming are audited and move the letter's lifecycle (sent → opened → acknowledged).
 * Never: show the letter or a document without a valid code; show a document that is not attached;
 * send a code to a number that is not the letter's recipient.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { config } from '../../config.js';
import { db, sql, transaction, type Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { blindIndex, open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { CoreApiError, sendClinicMessage } from '../messaging/core.js';
import { documentFile } from '../patients/documents.js';
import { requestTeeth, type RequestItem } from './requests.js';

/** How long a sent link works (decided by the development team under the owner's go 2026-10-31; to review). */
export const LINK_DAYS = 30;
const CODE_MINUTES = 15;
const CODE_TRIES = 5;
/** How long a browser that gave the right code keeps the letter open. */
export const OPEN_HOURS = 12;
/**
 * At most this many codes by SMS for one letter in an hour, whoever asks and from whatever address.
 * The per-address limit on the route alone let someone holding a leaked link, from many addresses,
 * empty the clinic's wallet and flood the recipient's phone (security review 2026-12-18, owner's
 * ask). Five covers a recipient who mistypes or loses a few codes; the clinic can still read one out.
 */
export const LETTER_SMS_CODES_PER_HOUR = 5;

const tokenHash = (token: string) => blindIndex(`letter:${token}`)!;
const codeHash = (letterId: number, code: string) => blindIndex(`letter-code:${letterId}:${code}`)!;
const masked = (mobile: string) => `${mobile.slice(0, 4)}•••${mobile.slice(-4)}`;

/** The public address of a letter's link. */
export const linkUrl = (token: string) => `${config.appUrl}/l/${token}`;

/**
 * Give a letter its link, inside the sending transaction. Result: the token, to put in the SMS.
 * Side effects: the sealed token, its hash and expiry on the letter.
 */
export async function issueLink(tx: Conn, letterId: number): Promise<string> {
    const token = randomBytes(24).toString('base64url');
    await tx.updateTable('letters').set({ access_token: seal(token), access_hash: tokenHash(token), access_expires_at: new Date(Date.now() + LINK_DAYS * 86_400_000) }).where('id', '=', letterId).execute();
    return token;
}

/** The link of a sent letter, for the clinic to copy again; null when it was not sent by link. Throws 404. */
export async function letterLink(user: AuthUser, letterId: number): Promise<string | null> {
    const row = await db().selectFrom('letters').select('access_token').where('id', '=', letterId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    const token = open(row.access_token);
    return token ? linkUrl(token) : null;
}

/** The letter a link names while it works, or 404. */
async function byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404);
    const row = await db().selectFrom('letters').selectAll().where('access_hash', '=', tokenHash(token)).executeTakeFirst();
    if (!row || !row.access_expires_at || row.access_expires_at.getTime() < Date.now() || row.status === 'cancelled') throw new HttpError(404);
    return row;
}

/** The letter id a link names, for the session check. Throws 404 for a bad or expired link. */
export async function letterIdOf(token: string): Promise<number> {
    return (await byToken(token)).id;
}

/** What the link shows before a code: the clinic, and where an SMS code would go (masked). Throws 404. */
export async function linkCover(token: string): Promise<{ clinic: { name: string; phone: string | null }; sms_to: string | null }> {
    const row = await byToken(token);
    const clinic = await db().selectFrom('clinics').select(['name', 'phone']).where('id', '=', row.clinic_id).executeTakeFirstOrThrow();
    return { clinic, sms_to: row.recipient_mobile ? masked(row.recipient_mobile) : null };
}

/** Store a new code for a letter, voiding the older ones. Result: the code (never stored). */
async function newCode(letterId: number, via: 'sms' | 'desk'): Promise<string> {
    const code = String(randomInt(100000, 1000000));
    await transaction(async (tx) => {
        await tx.updateTable('letter_codes').set({ used_at: new Date() }).where('letter_id', '=', letterId).where('used_at', 'is', null).execute();
        await tx.insertInto('letter_codes').values({ letter_id: letterId, code_hash: codeHash(letterId, code), via, expires_at: new Date(Date.now() + CODE_MINUTES * 60_000) }).execute();
    });
    return code;
}

/** Codes sent by SMS for this letter in the last hour (the clinic's read-out codes do not count). */
async function smsCodesLastHour(letterId: number): Promise<number> {
    const r = await db()
        .selectFrom('letter_codes')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('letter_id', '=', letterId)
        .where('via', '=', 'sms')
        .where('created_at', '>', sql<Date>`NOW() - INTERVAL 1 HOUR`)
        .executeTakeFirst();
    return Number(r?.n ?? 0);
}

/**
 * The recipient asks for a code: it goes by SMS to the letter's recipient mobile. Errors: 404; 422
 * (field `code`) when the letter has no mobile, has had LETTER_SMS_CODES_PER_HOUR codes by SMS in the
 * last hour, or the clinic's SMS is not connected or refused.
 * Side effects: an SMS from the clinic's wallet; audit `letter.code_sent`.
 */
export async function sendCode(token: string): Promise<string> {
    const row = await byToken(token);
    if (!row.recipient_mobile) throw ValidationError.of('code', 'برای این نامه شمارهٔ همراهی ثبت نشده است؛ کد را از مطب بگیرید.');
    if ((await smsCodesLastHour(row.id)) >= LETTER_SMS_CODES_PER_HOUR) throw ValidationError.of('code', 'برای این نامه کد زیادی فرستاده شده است؛ یک ساعت دیگر تلاش کنید یا کد را از مطب بگیرید.');
    const code = await newCode(row.id, 'sms');
    const clinic = await db().selectFrom('clinics').select('name').where('id', '=', row.clinic_id).executeTakeFirstOrThrow();
    try {
        await sendClinicMessage(row.clinic_id, { to: row.recipient_mobile, key: `letter-code-${row.id}-${Date.now()}`, channel: 'sms', urgent: true, text: `${clinic.name}\nکد باز کردن نامه: ${code}\nاعتبار: ${CODE_MINUTES} دقیقه.` });
    } catch (e) {
        if (e instanceof ValidationError || e instanceof CoreApiError) throw ValidationError.of('code', 'پیامک ارسال نشد؛ کد را از مطب بگیرید.');
        throw e;
    }
    await audit('letter.code_sent', { type: 'patient', id: row.patient_id }, { letter: row.id, clinic: row.clinic_id, via: 'sms' });
    return masked(row.recipient_mobile);
}

/**
 * A code the clinic reads out to the recipient over the phone, for a letter sent by link. Result: the
 * code, shown once. Throws 404, ValidationError 'letter' (not sent by link). Audited `letter.code_given`.
 */
export async function deskCode(user: AuthUser, letterId: number): Promise<string> {
    const row = await db().selectFrom('letters').select(['id', 'patient_id', 'access_hash', 'access_expires_at']).where('id', '=', letterId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    if (!row.access_hash || !row.access_expires_at || row.access_expires_at.getTime() < Date.now()) throw ValidationError.of('letter', 'این نامه با پیوند ارسال نشده یا پیوندش منقضی شده است.');
    const code = await newCode(letterId, 'desk');
    await audit('letter.code_given', { type: 'patient', id: row.patient_id }, { letter: letterId });
    return code;
}

const codeSchema = z.object({ code: z.string().transform((v) => latinDigits(v).replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, 'کد شش‌رقمی را بنویسید.')) });

/**
 * Check a code. Result: the letter id, for the caller to remember in the browser's session. Errors:
 * 404; 422 (field `code`) wrong, expired, used or too many tries. Side effects: the code used; the
 * first opening sets `opened_at` and moves a sent letter to opened; audit `letter.opened`.
 */
export async function verifyCode(token: string, input: unknown): Promise<number> {
    const row = await byToken(token);
    const { code } = parse(codeSchema, input);
    const error = await transaction(async (tx) => {
        const c = await tx.selectFrom('letter_codes').selectAll().where('letter_id', '=', row.id).where('used_at', 'is', null).orderBy('id', 'desc').forUpdate().executeTakeFirst();
        if (!c || c.expires_at.getTime() < Date.now()) return 'کد معتبری نیست؛ کد تازه بگیرید.';
        if (c.tries >= CODE_TRIES) return 'تلاش‌ها تمام شد؛ کد تازه بگیرید.';
        if (c.code_hash !== codeHash(row.id, code)) {
            await tx.updateTable('letter_codes').set({ tries: c.tries + 1 }).where('id', '=', c.id).execute();
            return 'کد درست نیست.';
        }
        await tx.updateTable('letter_codes').set({ used_at: new Date() }).where('id', '=', c.id).execute();
        if (!row.opened_at) await tx.updateTable('letters').set({ opened_at: new Date(), ...(row.status === 'sent' ? { status: 'opened' } : {}) }).where('id', '=', row.id).execute();
        await audit('letter.opened', { type: 'patient', id: row.patient_id }, { letter: row.id, clinic: row.clinic_id }, tx);
        return null;
    });
    if (error) throw ValidationError.of('code', error);
    return row.id;
}

/** The teeth a read-back must repeat, and whether the letter asks for one at all. */
export function readBackTeeth(row: { request: string | null }): number[] {
    return requestTeeth(readJson<RequestItem[]>(row.request, []));
}

const ackSchema = z.object({
    name: z.string().trim().min(3, 'نام خود را بنویسید.').max(150),
    teeth: z.string().max(200).default(''),
    confirm: z.literal(true, { errorMap: () => ({ message: 'تأیید را بزنید.' }) }),
});

/**
 * The recipient's read-back through the link: their name, the confirmation, and the requested teeth
 * typed again in any order. Errors: 404 and confirmReadBack's. Side effects: confirmReadBack's.
 */
export async function acknowledge(token: string, input: unknown): Promise<void> {
    await confirmReadBack(await byToken(token), input);
}

/**
 * Record a read-back on a sent letter, from the link or from a colleague in the clinic (decisions/0091).
 * Errors: 422 `letter` (no read-back asked or already given), `teeth` (not exactly the requested
 * teeth), `name`, `confirm`. Side effects: acknowledged with the name; audit `letter.acknowledged`.
 */
export async function confirmReadBack(row: { id: number; clinic_id: number; patient_id: number; status: string; request: string | null; requires_ack: number; acknowledged_at: Date | null }, input: unknown): Promise<void> {
    if (!row.requires_ack || row.acknowledged_at) throw ValidationError.of('letter', row.acknowledged_at ? 'این نامه پیش‌تر تأیید شده است.' : 'این نامه تأیید نمی‌خواهد.');
    const v = parse(ackSchema, input);
    const wanted = readBackTeeth(row);
    const typed = [...new Set((latinDigits(v.teeth).match(/\d{2}/g) ?? []).map(Number))].sort((a, b) => a - b);
    if (wanted.join(',') !== typed.join(',')) throw ValidationError.of('teeth', 'شمارهٔ دندان‌ها با نامه یکی نیست؛ نامه را دوباره بخوانید.');
    await db().updateTable('letters').set({ acknowledged_at: new Date(), acknowledged_name: v.name, ...(['sent', 'opened'].includes(row.status) ? { status: 'acknowledged' } : {}) }).where('id', '=', row.id).where('acknowledged_at', 'is', null).execute();
    await audit('letter.acknowledged', { type: 'patient', id: row.patient_id }, { letter: row.id, clinic: row.clinic_id });
}

/** An attached document of an opened letter. Throws 404 for one that is not attached. */
export async function attachedDocument(token: string, documentId: number) {
    const row = await byToken(token);
    if (!readJson<number[]>(row.attachments, []).includes(documentId)) throw new HttpError(404);
    return documentFile(row.clinic_id, documentId, [row.patient_id]);
}

/** Whether this browser opened the letter with a code and the time has not run out. */
export const sessionOpens = (letters: Record<string, number> | undefined, letterId: number) => (letters?.[String(letterId)] ?? 0) > Date.now();
