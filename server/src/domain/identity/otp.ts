/**
 * One-time codes by SMS: send, rate-limit and check a code for a mobile, for one purpose.
 * Rules it guarantees: a code lives TTL_SECONDS, a new one waits RESEND_SECONDS, and MAX_ATTEMPTS wrong tries
 * spend it; the answer is the same whether or not the number belongs to anyone; a code is checked only for the
 * purpose and subject it was sent for, so a staff sign-in code can never confirm a patient's number and the other
 * way round (decisions/0390, owner's go 2026-12-18). The resend wait and the hourly cap count every purpose of a
 * number together, so a second purpose is no way round them.
 * Never: store a code in clear (only its hash is kept), or put one in the audit.
 */
import { randomInt } from 'node:crypto';
import { db, sql, transaction } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { hashSecret, verifySecret } from '../../lib/hash.js';
import { sendOtpSms, smsEnabled } from './sms.js';

export const TTL_SECONDS = 120;
export const RESEND_SECONDS = 60;
export const MAX_ATTEMPTS = 5;

/**
 * What a code is for: `staff_sign_in` (the clinic's own sign-in form while Core does not check codes) or
 * `patient_mobile_change` («شماره عوض شد», decisions/0392: the patient's new number proves it is theirs).
 */
export type OtpPurpose = 'staff_sign_in' | 'patient_mobile_change';

/** The purpose a code is sent and checked for, and what it is bound to (e.g. `patient:12`); no subject for sign-in. */
export interface OtpFor {
    purpose: OtpPurpose;
    subject?: string;
}

/** Checked before looking the number up, so the answer is the same for every number. */
export function requireSms(): void {
    if (!smsEnabled()) throw ValidationError.of('mobile', 'ورود با پیامک در این مطب فعال نیست.');
}

/**
 * Send a new code to `mobile` for one purpose. Throws ValidationError 'mobile' when SMS is off, the last code
 * is under RESEND_SECONDS old, six codes went to the number in the last hour, or the SMS failed.
 * Side effect: one SMS through the sign-in driver (domain/identity/sms.ts).
 */
export async function sendOtp(mobile: string, ip: string | null, use: OtpFor): Promise<void> {
    requireSms();
    const conn = db();
    const last = await conn.selectFrom('otp_codes').select('created_at').where('mobile', '=', mobile).orderBy('id', 'desc').executeTakeFirst();
    if (last && Date.now() - last.created_at.getTime() < RESEND_SECONDS * 1000) throw ValidationError.of('mobile', 'برای ارسال دوباره کد کمی صبر کنید.');
    const recent = await conn
        .selectFrom('otp_codes')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('mobile', '=', mobile)
        .where('created_at', '>', new Date(Date.now() - 3600_000))
        .executeTakeFirst();
    if (Number(recent?.n ?? 0) >= 6) throw ValidationError.of('mobile', 'تعداد درخواست کد بیش از حد مجاز است. یک ساعت دیگر تلاش کنید.');
    const code = String(randomInt(10000, 100000));
    await conn.insertInto('otp_codes').values({ mobile, purpose: use.purpose, subject: use.subject ?? null, code_hash: await hashSecret(code), expires_at: new Date(Date.now() + TTL_SECONDS * 1000), ip }).execute();
    if (!(await sendOtpSms(mobile, code))) throw ValidationError.of('mobile', 'ارسال پیامک ناموفق بود. دوباره تلاش کنید.');
}

/**
 * Whether `code` is the newest live code sent to `mobile` for this purpose and subject; a right code is spent,
 * a wrong one counts an attempt. Codes of another purpose or subject are never looked at.
 */
export async function verifyOtp(mobile: string, code: string, use: OtpFor): Promise<boolean> {
    return transaction(async (tx) => {
        const row = await tx
            .selectFrom('otp_codes')
            .selectAll()
            .where('mobile', '=', mobile)
            .where('purpose', '=', use.purpose)
            .where((eb) => (use.subject ? eb('subject', '=', use.subject) : eb('subject', 'is', null)))
            .where('consumed_at', 'is', null)
            .where('expires_at', '>', new Date())
            .orderBy('id', 'desc')
            .forUpdate()
            .executeTakeFirst();
        if (!row || row.attempts >= MAX_ATTEMPTS) return false;
        if (!(await verifySecret(code, row.code_hash))) {
            await tx.updateTable('otp_codes').set({ attempts: sql`attempts + 1` }).where('id', '=', row.id).execute();
            return false;
        }
        await tx.updateTable('otp_codes').set({ consumed_at: new Date() }).where('id', '=', row.id).execute();
        return true;
    });
}
