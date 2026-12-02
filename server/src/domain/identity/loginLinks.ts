/**
 * Break-glass sign-in links (decisions/0031; spec §8 option «الف», K4). While sign-in goes through
 * Ortho Core, a migrated user cannot sign in when Core is down; the operator on the server runs
 * `sudo ortho-clinic-cli login-link <mobile>` and hands the person a one-time link.
 *
 * Rules it guarantees: a link signs in one active user, once, within ten minutes; only a SHA-256 of
 * its token is stored, so a database copy holds no usable link; every link made and used is audited.
 * Never: make a link from the web app (only the CLI, as root on the server), or log the token.
 */
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { db, transaction } from '../../db/index.js';
import { normalizeMobile } from '../../lib/text.js';
import { audit } from '../audit/audit.js';

/** Ten minutes: long enough to send the link by phone, short enough to be useless if forwarded later. */
export const LOGIN_LINK_TTL_MS = 10 * 60_000;
/** Where a link lands; routes.ts serves it as `login.link`. */
export const LOGIN_LINK_PATH = '/login/link/';

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Make a one-time link for the active user with this mobile. Throws Error (for the CLI) when the
 * number is invalid or has no active user. Side effects: a `login_links` row; audit `auth.break_glass` (made).
 */
export async function createLoginLink(mobileInput: string): Promise<{ url: string; userId: number; expiresAt: Date }> {
    const mobile = normalizeMobile(mobileInput);
    if (!mobile) throw new Error('Not a valid Iranian mobile number.');
    const user = await db().selectFrom('users').select(['id', 'is_active']).where('mobile', '=', mobile).executeTakeFirst();
    if (!user || !user.is_active) throw new Error('No active user with this mobile.');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + LOGIN_LINK_TTL_MS);
    await db().insertInto('login_links').values({ user_id: user.id, token_hash: hashOf(token), expires_at: expiresAt }).execute();
    await audit('auth.break_glass', { type: 'user', id: user.id }, { step: 'made', by: 'cli' });
    return { url: `${config.appUrl}${LOGIN_LINK_PATH}${token}`, userId: user.id, expiresAt };
}

/**
 * Use a link: the user id to sign in, or null when the token is unknown, used, expired, or its
 * user is switched off. The row is marked used under a lock, so two clicks cannot both sign in.
 * Side effect: audit `auth.break_glass` (used).
 */
export async function useLoginLink(token: string): Promise<number | null> {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
    return transaction(async (tx) => {
        const link = await tx.selectFrom('login_links').select(['id', 'user_id', 'expires_at', 'used_at']).where('token_hash', '=', hashOf(token)).forUpdate().executeTakeFirst();
        if (!link || link.used_at || link.expires_at.getTime() < Date.now()) return null;
        await tx.updateTable('login_links').set({ used_at: new Date() }).where('id', '=', link.id).execute();
        const user = await tx.selectFrom('users').select(['id', 'is_active']).where('id', '=', link.user_id).executeTakeFirst();
        if (!user?.is_active) return null;
        await audit('auth.break_glass', { type: 'user', id: user.id }, { step: 'used' }, tx);
        return user.id;
    });
}
