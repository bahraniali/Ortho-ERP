/**
 * Sign-in without Core on the desktop edition (decisions/0359; contract §9). A clinic server in the
 * clinic must let staff work when the internet is down, so for Core-linked users it keeps an offline
 * verifier: a bcrypt hash of the password Core last accepted, valid 30 days.
 *
 * Responsible for: keeping, checking and clearing offline verifiers, and telling a desktop user
 * whose password lives only in Core (Core sign-in off) to ask the manager for a local one.
 *
 * Rules it guarantees:
 * - only the desktop edition keeps or accepts a verifier; the cloud keeps spec §8 option «الف»
 *   (a moved user waits for Core);
 * - a verifier is accepted only for an active user and only before `expires_at`; an expired or
 *   switched-off user's verifier is deleted when met;
 * - a verifier is written only after Core accepted that very password, and is deleted when Core
 *   refuses a password, the password is changed or set, so it never outlives what Core knows.
 *
 * Never: store or log the password; accept a verifier while Core answers (the caller asks Core
 * first); send `offline_verifiers` to the cloud (sync's excluded list).
 */
import { db, type Conn } from '../../db/index.js';
import { hashSecret, verifySecret } from '../../lib/hash.js';
import { isDesktop } from '../edition/edition.js';

/** How long a verifier stands in for Core (owner's decision 2026-11-07: 30 days). */
export const OFFLINE_VERIFIER_VALID_DAYS = 30;

/** Shown on a desktop with Core sign-in off to a user whose password is kept only in Core (contract §9). */
export const LOCAL_PASSWORD_MISSING = 'رمز این حساب هنوز روی سرور مطب ساخته نشده؛ از مدیر مطب بخواهید رمز تازه بگذارد.';

/** What checking a password against the verifier found: signed in, a wrong password, or nothing to check. */
export type OfflineCheck = { kind: 'signed_in'; userId: number } | { kind: 'wrong' } | { kind: 'none' };

/**
 * After Core accepted `password` for this user: keep (or renew) their verifier for 30 days.
 * Does nothing on the cloud edition. Side effects: one `offline_verifiers` row written.
 */
export async function rememberOfflineVerifier(userId: number, password: string): Promise<void> {
    if (!isDesktop()) return;
    const now = new Date();
    const row = { verifier: await hashSecret(password), created_at: now, expires_at: new Date(now.getTime() + OFFLINE_VERIFIER_VALID_DAYS * 86_400_000) };
    await db().insertInto('offline_verifiers').values({ user_id: userId, ...row }).onDuplicateKeyUpdate(row).execute();
}

/** Delete this user's verifier (password changed or set, refused by Core, switched off). Any edition. */
export async function forgetOfflineVerifier(userId: number, conn: Conn = db()): Promise<void> {
    await conn.deleteFrom('offline_verifiers').where('user_id', '=', userId).execute();
}

/** Delete the verifier of the user with this mobile, if any: Core just refused their password. */
export async function forgetOfflineVerifierOf(mobile: string): Promise<void> {
    const u = await db().selectFrom('users').select('id').where('mobile', '=', mobile).executeTakeFirst();
    if (u) await forgetOfflineVerifier(u.id);
}

/**
 * Check a password against the verifier of the user with this mobile, for use only once Core could
 * not be reached. `none` on the cloud edition, without a verifier, or when it expired or the user
 * is switched off (those are deleted on the way). A wrong password leaves the verifier alone: only
 * Core's refusal clears it.
 */
export async function checkOfflineVerifier(mobile: string, password: string): Promise<OfflineCheck> {
    if (!isDesktop()) return { kind: 'none' };
    const v = await db()
        .selectFrom('offline_verifiers')
        .innerJoin('users', 'users.id', 'offline_verifiers.user_id')
        .select(['users.id', 'users.is_active', 'offline_verifiers.verifier', 'offline_verifiers.expires_at'])
        .where('users.mobile', '=', mobile)
        .executeTakeFirst();
    if (!v) return { kind: 'none' };
    if (!v.is_active || v.expires_at.getTime() <= Date.now()) {
        await forgetOfflineVerifier(v.id);
        return { kind: 'none' };
    }
    return (await verifySecret(password, v.verifier)) ? { kind: 'signed_in', userId: v.id } : { kind: 'wrong' };
}

/**
 * Whether, on the desktop edition, this number belongs to an active user with no local password
 * (moved to Core, or downloaded from the cloud), so the form can say «از مدیر مطب بخواهید…» instead
 * of "wrong password". Always false on the cloud edition, which keeps its single vague message.
 */
export async function lacksLocalPassword(mobile: string): Promise<boolean> {
    if (!isDesktop()) return false;
    const u = await db().selectFrom('users').select(['is_active', 'password_hash']).where('mobile', '=', mobile).executeTakeFirst();
    return !!u && !!u.is_active && !u.password_hash;
}
