/**
 * Sign-in codes by SMS: send, rate-limit and check a one-time code for a mobile.
 * Rules it guarantees: a code lives TTL_SECONDS, a new one waits RESEND_SECONDS, and MAX_ATTEMPTS wrong tries
 * spend it; the answer is the same whether or not the number belongs to anyone.
 * Never: store a code in clear (only its hash is kept).
 */
import { randomInt } from 'node:crypto';
import { db, sql, transaction } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { hashSecret, verifySecret } from '../../lib/hash.js';
import { sendOtpSms, smsEnabled } from './sms.js';

export const TTL_SECONDS = 120;
export const RESEND_SECONDS = 60;
export const MAX_ATTEMPTS = 5;

/** Checked before looking the number up, so the answer is the same for every number. */
export function requireSms(): void {
    if (!smsEnabled()) throw ValidationError.of('mobile', 'ورود با پیامک در این مطب فعال نیست.');
}

export async function sendOtp(mobile: string, ip: string | null): Promise<void> {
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
    await conn.insertInto('otp_codes').values({ mobile, code_hash: await hashSecret(code), expires_at: new Date(Date.now() + TTL_SECONDS * 1000), ip }).execute();
    if (!(await sendOtpSms(mobile, code))) throw ValidationError.of('mobile', 'ارسال پیامک ناموفق بود. دوباره تلاش کنید.');
}

export async function verifyOtp(mobile: string, code: string): Promise<boolean> {
    return transaction(async (tx) => {
        const row = await tx
            .selectFrom('otp_codes')
            .selectAll()
            .where('mobile', '=', mobile)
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
