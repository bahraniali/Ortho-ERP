/**
 * Passwords once sign-in goes through Ortho Core (decisions/0031; spec §5-4, K2): a manager
 * setting a staff member's password, a person changing their own, and the server CLI.
 *
 * Rules it guarantees:
 * - only Core holds a password set here: the clinic never writes a local hash in this mode, and
 *   empties an old one as soon as Core holds the new password;
 * - a manager sets a password only where both the clinic's rule (the person works in no other
 *   clinic, `managesPassword`) and Core's rule (no password yet, or a user of this app only,
 *   «اجازهٔ گذاشتن رمز») allow it; otherwise the person sets it from «حساب من»;
 * - Core away while adding staff: the staff member is saved without a password and the manager
 *   is told; a password is never queued (spec §5-4: no plain password waits anywhere).
 *
 * Never: store, log or queue a plain password; tell the browser Core's answers about other people.
 */
import { db } from '../../db/index.js';
import { CoreUnreachableError, type EndUser } from '../../connector/index.js';
import { ValidationError } from '../../lib/errors.js';
import { verifySecret } from '../../lib/hash.js';
import { audit } from '../audit/audit.js';
import { CoreLinkError, ensureCoreLink, linkCoreAccount, SIGN_IN_MESSAGES, signInClient } from './coreSignIn.js';
import { forgetOfflineVerifier } from './offlineSignIn.js';
import { passwordField } from './passwords.js';

/** What a manager is told when a person's password belongs to them, not to this clinic. */
export const PASSWORD_ELSEWHERE = 'این شخص در مطب یا سامانهٔ دیگری از ارتو هم کار می‌کند؛ رمز را خودش از «حساب من» تعیین می‌کند.';
/** What a manager is told when the staff member was saved but Core did not take the password. */
export const PASSWORD_NOT_SAVED = 'سامانهٔ ورود ارتو در دسترس نبود و رمز ذخیره نشد. چند دقیقه دیگر دوباره رمز را بگذارید.';

/** The manager acting, for Core's audit only (spec §4-6 `actor`). */
export interface PasswordActor {
    ref: string;
    name: string;
}

/**
 * A manager (or the server CLI) sets a clinic user's password in Core: the user is linked to a
 * Core account first (`/users/ensure`), then `PUT /users/:sub/password`.
 * Returns 'saved', or 'core_down' when Core could not be reached (nothing was stored anywhere).
 * Throws ValidationError 'password' when Core refuses (owned elsewhere, switch off, rule broken).
 * Side effects: maybe a Core account and `user.core_linked`; the password in Core; locally the old
 * hash emptied, `core_linked_at` and `password_changed_at` stamped; audit `auth.password_set`.
 */
export async function setPasswordInCore(userId: number, password: string, actor: PasswordActor): Promise<'saved' | 'core_down'> {
    const sub = await ensureCoreLink(userId);
    if (!sub) return 'core_down';
    let answer;
    try {
        answer = await signInClient().setPassword({ sub, password, actor });
    } catch (e) {
        if (!(e instanceof CoreUnreachableError)) throw e;
        return 'core_down';
    }
    if (!answer.ok) {
        if (answer.error === 'password_owned_elsewhere') throw ValidationError.of('password', PASSWORD_ELSEWHERE);
        if (answer.status === 403) throw ValidationError.of('password', 'گذاشتن رمز همکاران مطب در ارتو برای این مطب روشن نیست؛ شخص رمز را خودش از «حساب من» می‌گذارد.');
        throw ValidationError.of('password', answer.fields.password ?? 'رمز پذیرفته نشد.');
    }
    await markCorePassword(userId);
    await audit('auth.password_set', { type: 'user', id: userId }, { by: actor.ref, via: 'core' });
    return 'saved';
}

/**
 * Core holds this user's password now: the local hash goes, the dates are stamped, and the desktop's
 * offline verifier of the old password goes too (decisions/0359; the next Core sign-in makes a new one).
 */
async function markCorePassword(userId: number): Promise<void> {
    await forgetOfflineVerifier(userId);
    const now = new Date();
    const u = await db().selectFrom('users').select('core_linked_at').where('id', '=', userId).executeTakeFirstOrThrow();
    await db().updateTable('users').set({ password_hash: null, password_changed_at: now, core_linked_at: u.core_linked_at ?? now }).where('id', '=', userId).execute();
}

/**
 * A person changes their own password, in Core (`POST /users/:sub/password`; every Ortho app uses
 * the new one). A user not moved yet is moved first with the current password checked against the
 * old hash (spec §5-4); a user with no password at all is linked by `/users/ensure` first.
 * Input { current, password, confirm }. Throws ValidationError 'current', 'password' or 'confirm'.
 * Side effects: maybe a migration (`user.core_migrated`); the password in Core; audit `auth.password_set`.
 */
export async function changeOwnPasswordInCore(userId: number, input: { current?: unknown; password?: unknown; confirm?: unknown }, who: EndUser): Promise<void> {
    const current = String(input.current ?? '');
    const p = passwordField.safeParse(String(input.password ?? ''));
    if (!p.success) throw ValidationError.of('password', p.error.issues[0].message);
    if (p.data !== String(input.confirm ?? '')) throw ValidationError.of('confirm', 'تکرار رمز با رمز یکی نیست.');
    const sub = await coreSubForChange(userId, current, who);
    let answer;
    try {
        answer = await signInClient().changePassword({ sub, current, password: p.data, user: who });
    } catch (e) {
        if (!(e instanceof CoreUnreachableError)) throw e;
        throw ValidationError.of('current', SIGN_IN_MESSAGES.coreDown);
    }
    if (!answer.ok) {
        if (answer.status === 423) throw ValidationError.of('current', SIGN_IN_MESSAGES.locked);
        if (answer.fields.password) throw ValidationError.of('password', answer.fields.password);
        throw ValidationError.of('current', 'رمز فعلی درست نیست.');
    }
    await markCorePassword(userId);
    await audit('auth.password_set', { type: 'user', id: userId }, { by: userId, via: 'core' });
}

/** The user's Core `sub`, migrating or linking them first. Throws ValidationError 'current'. */
async function coreSubForChange(userId: number, current: string, who: EndUser): Promise<string> {
    const u = await db().selectFrom('users').select(['id', 'name', 'mobile', 'password_hash', 'platform_sub']).where('id', '=', userId).executeTakeFirstOrThrow();
    if (u.platform_sub) return u.platform_sub;
    if (!u.password_hash) {
        const sub = await ensureCoreLink(userId);
        if (!sub) throw ValidationError.of('current', SIGN_IN_MESSAGES.coreDown);
        return sub;
    }
    if (!(await verifySecret(current, u.password_hash))) throw ValidationError.of('current', 'رمز فعلی درست نیست.');
    let answer;
    try {
        answer = await signInClient().migrate({ mobile: u.mobile, name: u.name, password: current, legacyHash: u.password_hash, localRef: String(u.id), user: who });
    } catch (e) {
        if (!(e instanceof CoreUnreachableError)) throw e;
        throw ValidationError.of('current', SIGN_IN_MESSAGES.coreDown);
    }
    if (!answer.ok) {
        if (answer.status === 409) throw ValidationError.of('current', 'این شماره در ارتو رمز دیگری دارد. از حساب خارج شوید، با همان رمز وارد شوید و بعد رمز را اینجا عوض کنید.');
        if (answer.status === 423) throw ValidationError.of('current', SIGN_IN_MESSAGES.locked);
        throw ValidationError.of('current', 'رمز فعلی درست نیست.');
    }
    try {
        await linkCoreAccount(answer.data.person, 'migrated');
    } catch (e) {
        if (!(e instanceof CoreLinkError)) throw e;
        throw ValidationError.of('current', e.message);
    }
    return answer.data.person.sub;
}
