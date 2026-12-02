import { db, type Conn } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { hashSecret, verifySecret } from '../../lib/hash.js';
import { z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { forgetOfflineVerifier } from './offlineSignIn.js';

/**
 * Staff passwords: a second way in, beside codes by SMS, so a clinic works without an SMS
 * provider. bcrypt reads at most 72 bytes; longer passwords are refused rather than cut.
 */

export const passwordField = z
    .string()
    .min(8, 'رمز عبور دست‌کم ۸ نویسه است.')
    .refine((v) => Buffer.byteLength(v) <= 72, 'رمز عبور طولانی‌تر از حد مجاز است.')
    .refine((v) => v.trim() === v, 'رمز عبور نباید با فاصله شروع یا تمام شود.');

/** Spent on unknown numbers too, so timing does not tell which numbers have an account. */
const DUMMY = '$2b$10$RCZLtOY.B65jUfcE7/v8WeNeBoZVNnudQwhJqAwEL5G6hSlqvMpMy';

/**
 * Set a user's local password. Side effects: the hash and `password_changed_at` stored; the desktop's
 * offline verifier of the old password deleted (decisions/0359); audit `auth.password_set`.
 */
export async function setPassword(userId: number, plain: string, conn: Conn = db(), by: number | null = userId): Promise<void> {
    await conn.updateTable('users').set({ password_hash: await hashSecret(plain), password_changed_at: new Date() }).where('id', '=', userId).execute();
    await forgetOfflineVerifier(userId, conn);
    await audit('auth.password_set', { type: 'user', id: userId }, { by }, conn);
}

/** The active account with this mobile and password, or null. */
export async function checkPassword(mobile: string, plain: string): Promise<{ id: number } | null> {
    const u = await db().selectFrom('users').select(['id', 'is_active', 'password_hash']).where('mobile', '=', mobile).executeTakeFirst();
    const ok = await verifySecret(plain, u?.password_hash ?? DUMMY);
    return u && u.is_active && u.password_hash && ok ? { id: u.id } : null;
}

/** Change one's own password; the current one is asked for when there is one. */
export async function changeOwnPassword(userId: number, input: { current?: unknown; password?: unknown; confirm?: unknown }): Promise<void> {
    const u = await db().selectFrom('users').select(['password_hash']).where('id', '=', userId).executeTakeFirstOrThrow();
    if (u.password_hash && !(await verifySecret(String(input.current ?? ''), u.password_hash))) throw ValidationError.of('current', 'رمز فعلی درست نیست.');
    const p = passwordField.safeParse(String(input.password ?? ''));
    if (!p.success) throw ValidationError.of('password', p.error.issues[0].message);
    if (p.data !== String(input.confirm ?? '')) throw ValidationError.of('confirm', 'تکرار رمز با رمز یکی نیست.');
    await setPassword(userId, p.data);
}

/**
 * Whether a clinic's manager may set this account's password: only when the account works in
 * no other clinic, so one clinic cannot take over a person's access to another.
 */
export async function managesPassword(conn: Conn, userId: number, clinicId: number): Promise<boolean> {
    const other = await conn.selectFrom('staff').select('id').where('user_id', '=', userId).where('clinic_id', '!=', clinicId).executeTakeFirst();
    return !other;
}
