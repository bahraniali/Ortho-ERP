/**
 * Staff sign-in through Ortho Core (decisions/0031; spec «ورود از راه Core» §5, K1 and K5): the
 * clinic keeps its own form (mobile + password, and an SMS code when Core's SMS is on) and checks
 * what the person typed against Core, server to server, with the kit's client (server/src/kit).
 *
 * Responsible for: whether sign-in goes through Core at all, password sign-in with lazy migration
 * of the clinic's old bcrypt hashes, code sign-in, and linking a Core person to a clinic user.
 *
 * Rules it guarantees:
 * - one shared person everywhere, roles stay here: Core says who someone is (`sub`), the clinic
 *   decides what they may do (owner's decisions 2026-10-25);
 * - a user is linked to one Core person (`users.platform_sub`) and the link never changes by
 *   itself: by `sub` first, else the first active unlinked user with one of the person's numbers
 *   (primary first); a number held by a user linked to another person is refused (spec §5-3);
 * - once Core holds the password, the local hash is emptied in the same statement that links the
 *   user, so there is never a moment with the link stored and the old password still usable here;
 * - Core away: a never-migrated user signs in with the old hash; a migrated user is refused with
 *   a clear Persian message (spec §8 option «الف»; break-glass links in loginLinks.ts). On the desktop
 *   edition only, a moved user whose password Core accepted in the last 30 days signs in with the
 *   offline verifier instead (decisions/0359, offlineSignIn.ts).
 *
 * Never: store or log a password or code; tell the browser anything Core said about other people;
 * relink a user to another person; sign a switched-off user in.
 */
import { config } from '../../config.js';
import { db, transaction } from '../../db/index.js';
import { CoreUnreachableError, createSignInClient, lazyMigrate, type CheckState, type CorePerson, type EndUser, type LocalAccount, type SignInClient } from '../../connector/index.js';
import { verifySecret } from '../../lib/hash.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { checkOfflineVerifier, forgetOfflineVerifierOf, rememberOfflineVerifier } from './offlineSignIn.js';
import { isMirror, isWriter } from '../edition/edition.js';

/** Persian messages shown at the sign-in form (spec §5-1, §8). */
export const SIGN_IN_MESSAGES = {
    invalid: 'شماره موبایل یا رمز عبور درست نیست.',
    passwordDiffers: 'شماره موبایل یا رمز عبور درست نیست. اگر رمز را در یکی از سامانه‌های ارتو عوض کرده‌اید، رمز تازه را بزنید.',
    locked: 'تلاش‌های ناموفق زیاد بود. چند دقیقه دیگر دوباره امتحان کنید.',
    coreDown: 'سامانهٔ ورود ارتو موقتاً در دسترس نیست؛ چند دقیقه دیگر امتحان کنید.',
    inactive: 'حساب شما در این مطب غیرفعال است.',
    linkedElsewhere: 'این شماره در مطب به حساب دیگری وصل است؛ با مدیر مطب تماس بگیرید.',
    retry: 'ورود انجام نشد. دوباره امتحان کنید.',
    badCode: 'کد واردشده درست نیست یا منقضی شده است.',
    smsOff: 'ورود با پیامک فعلاً فعال نیست. با رمز عبور وارد شوید.',
} as const;

/** Whether this server can call Core's product API (messaging, files, invites, sign-in). */
export function coreConnected(): boolean {
    const c = config.core;
    return !!(c.url && c.clientId && c.clientSecret);
}

/**
 * Whether staff sign in through Core: CORE_SIGN_IN on, or locked on because a password already lives only in Core
 * (coreSignInLocked), and Core connected; else locally as before.
 */
export function coreSignInEnabled(): boolean {
    return (config.core.signIn || movedToCore) && coreConnected();
}

// ---- The lock (owner's decision D7, 2026-12-18; decisions/0386) ----

/**
 * True once any user's password has moved to Core (`core_linked_at` set and no local hash): switching CORE_SIGN_IN
 * off again would leave those people with no password the clinic can check, so sign-in stays on Core. Kept in
 * memory so coreSignInEnabled stays synchronous (every page reads it); refreshCoreSignInLock reads the truth.
 */
let movedToCore = false;
let warnedLocked = false;

/** Whether shared sign-in is locked on by people whose passwords are in Core only (as last read or noted). */
export function coreSignInLocked(): boolean {
    return movedToCore;
}

/**
 * Reads from the database whether any password lives only in Core, and logs one warning while CORE_SIGN_IN is off
 * but the lock keeps it on. Called at start, before each sign-in, by /health and by the heartbeat. Result: the lock.
 */
export async function refreshCoreSignInLock(): Promise<boolean> {
    const moved = await db()
        .selectFrom('users')
        .select('id')
        .where('core_linked_at', 'is not', null)
        .where((eb) => eb.or([eb('password_hash', 'is', null), eb('password_hash', '=', '')]))
        .limit(1)
        .executeTakeFirst();
    movedToCore = !!moved;
    if (movedToCore && !config.core.signIn && !warnedLocked) {
        warnedLocked = true;
        logger.warn('CORE_SIGN_IN is off, but staff passwords already live in Ortho Core: sign-in stays on Core (decisions/0386)');
    }
    if (config.core.signIn) warnedLocked = false;
    return movedToCore;
}

/** A password just moved to Core here: the lock holds from now on, without waiting for the next read. */
function noteMovedToCore(): void {
    movedToCore = true;
}

/**
 * Shared sign-in as the heartbeat reports it (`core_sign_in`, decisions/0382), so Core's panel shows
 * an app where it is off or broken instead of the owner finding out at a refused password
 * (owner's report 2026-12-16). `off`: CORE_SIGN_IN off and not locked on (coreSignInLocked); `bad`: on but the client id or secret is
 * missing, or Core's last answer refused the clinic itself; else `ok`.
 */
export function coreSignInCheck(): CheckState {
    if (!config.core.signIn && !movedToCore) return 'off';
    return coreConnected() && !refusedByCore ? 'ok' : 'bad';
}

/**
 * True while Core's last sign-in answer refused the clinic itself: 401 `unauthorized` (wrong client id or secret)
 * or 403 `forbidden` («اجازهٔ ورود کاربران» off for this client). A person's own refusal (wrong password, locked)
 * is not the clinic's fault and clears it, like any other answer.
 */
let refusedByCore = false;

/** Tests only: forget Core's last answer. */
export function resetCoreRefusal(): void {
    refusedByCore = false;
}

/** The kit's sign-in client for the current settings (cheap; made per call so a settings change applies at once). */
export function signInClient(): SignInClient {
    return noticeRefusals(createSignInClient({ coreUrl: config.core.url, clientId: config.core.clientId, clientSecret: config.core.clientSecret }));
}

/**
 * The same client, noting after each answer whether Core refused the clinic itself (for coreSignInCheck). Answers
 * pass through unchanged, so sign-in behaves exactly as before; a call that never reached Core leaves the note as is.
 */
function noticeRefusals(client: SignInClient): SignInClient {
    const watched: Record<string, unknown> = {};
    for (const [name, call] of Object.entries(client) as Array<[string, (...args: unknown[]) => Promise<{ ok: boolean; status: number; error?: string }>]>) {
        watched[name] = async (...args: unknown[]) => {
            const answer = await call(...args);
            refusedByCore = !answer.ok && ((answer.status === 401 && answer.error === 'unauthorized') || (answer.status === 403 && answer.error === 'forbidden'));
            return answer;
        };
    }
    return watched as unknown as SignInClient;
}

// ---- Linking a Core person to a clinic user (spec §5-3) ----

/** How a link came about: a password checked by Core, a migration just now, or an SMS code. */
export type LinkHow = 'signed_in' | 'migrated' | 'code';

/** The person was authenticated by Core but cannot sign in here; `newcomer` = no user here at all. */
export class CoreLinkError extends Error {
    constructor(
        readonly kind: 'refused' | 'newcomer',
        message: string,
        readonly person: CorePerson,
    ) {
        super(message);
        this.name = 'CoreLinkError';
    }
}

/**
 * The active clinic user this Core person signs in as, linking on first use.
 * A password sign-in or a migration (`signed_in`, `migrated`) also empties the local hash and
 * stamps `core_linked_at` in the same UPDATE: Core now holds the password. A code sign-in leaves
 * the hash alone (a code proves the number, not the password).
 * Throws CoreLinkError: 'refused' (switched off, the number is linked to another person, or a
 * concurrent link won), 'newcomer' (no user here: «ساخت مطب»).
 * Side effects: audit `user.core_linked` or `user.core_migrated` on a new link; `users.doctor_kind`
 * copied from Core.
 */
export async function linkCoreAccount(person: CorePerson, how: LinkHow): Promise<{ id: number; mobile: string }> {
    const user = await linkedUser(person, how);
    // Core is where an admin marks a doctor resident or orthodontist; the «ارتو» section reads it
    // (residents have no Ortho.ir page, decisions/0032).
    // A cloud mirror writes no `users` row: the clinic server copies Core's answer at its own sign-in (decisions/0364).
    if (isWriter()) await db().updateTable('users').set({ doctor_kind: person.doctor_kind ?? null }).where('id', '=', user.id).execute();
    return user;
}

async function linkedUser(person: CorePerson, how: LinkHow): Promise<{ id: number; mobile: string }> {
    const provesPassword = how !== 'code';
    const linked = await db().selectFrom('users').select(['id', 'mobile', 'is_active', 'password_hash', 'core_linked_at']).where('platform_sub', '=', person.sub).executeTakeFirst();
    if (linked) {
        if (!linked.is_active) throw new CoreLinkError('refused', SIGN_IN_MESSAGES.inactive, person);
        if (provesPassword && isWriter() && (linked.password_hash || !linked.core_linked_at)) {
            await db().updateTable('users').set({ password_hash: null, core_linked_at: linked.core_linked_at ?? new Date() }).where('id', '=', linked.id).execute();
            noteMovedToCore();
        }
        return { id: linked.id, mobile: linked.mobile };
    }
    return linkByNumber(person, how);
}

async function linkByNumber(person: CorePerson, how: LinkHow): Promise<{ id: number; mobile: string }> {
    if (person.mobiles.length === 0) throw new CoreLinkError('newcomer', SIGN_IN_MESSAGES.retry, person);
    const candidates = await db().selectFrom('users').select(['id', 'mobile', 'is_active', 'platform_sub']).where('mobile', 'in', person.mobiles).execute();
    // Primary number first, as Core lists them.
    candidates.sort((a, b) => person.mobiles.indexOf(a.mobile) - person.mobiles.indexOf(b.mobile));
    const user = candidates.find((c) => c.is_active && !c.platform_sub);
    if (!user) {
        if (candidates.some((c) => c.platform_sub)) throw new CoreLinkError('refused', SIGN_IN_MESSAGES.linkedElsewhere, person);
        if (candidates.length > 0) throw new CoreLinkError('refused', SIGN_IN_MESSAGES.inactive, person);
        throw new CoreLinkError('newcomer', SIGN_IN_MESSAGES.retry, person);
    }
    const provesPassword = how !== 'code';
    // On a cloud mirror the link is not stored; the clinic server links the user at their sign-in there (decisions/0364).
    if (isMirror()) return { id: user.id, mobile: user.mobile };
    return transaction(async (tx) => {
        // Only if still unlinked: two first sign-ins at once must not both link.
        const r = await tx
            .updateTable('users')
            .set(provesPassword ? { platform_sub: person.sub, password_hash: null, core_linked_at: new Date() } : { platform_sub: person.sub })
            .where('id', '=', user.id)
            .where('platform_sub', 'is', null)
            .executeTakeFirst();
        if (Number(r.numUpdatedRows) !== 1) throw new CoreLinkError('refused', SIGN_IN_MESSAGES.retry, person);
        await audit(how === 'migrated' ? 'user.core_migrated' : 'user.core_linked', { type: 'user', id: user.id }, { how }, tx);
        if (provesPassword) noteMovedToCore();
        return { id: user.id, mobile: user.mobile };
    });
}

// ---- Password sign-in (spec §5-1) ----

/** How a password sign-in ended, for the controller's session, message and lockout. */
export type PasswordSignIn =
    | { kind: 'signed_in'; userId: number; method: 'core_password' | 'core_migrated' | 'password_legacy' | 'offline_verifier'; passwordWeak: boolean }
    /** Core vouched for the person but nobody here matches: on to «ساخت مطب». */
    | { kind: 'newcomer'; person: CorePerson }
    /** `countsAsFailure`: a wrong password, counted by the local lockout; Core away or a lock is not. */
    | { kind: 'refused'; message: string; countsAsFailure: boolean };

type ClinicUser = { id: number; mobile: string };

/**
 * Check a mobile and password through Core, moving a never-migrated user to Core on the way.
 * Never throws for a refusal; throws only on a database error.
 * Side effects: Core's own lockout and audit; locally `user.core_linked` / `user.core_migrated`,
 * `auth.migrate_deferred` (password over 72 bytes) and `auth.core_unreachable`; on the desktop
 * edition the offline verifier renewed on success and deleted when Core refuses the password.
 */
export async function passwordSignInThroughCore(mobile: string, password: string, who: EndUser): Promise<PasswordSignIn> {
    const signIn = lazyMigrate<ClinicUser>({ core: signInClient(), local: localAccounts() });
    let outcome;
    try {
        outcome = await signIn({ mobile, password, user: who });
    } catch (e) {
        if (!(e instanceof CoreLinkError)) throw e;
        return e.kind === 'newcomer' ? { kind: 'newcomer', person: e.person } : { kind: 'refused', message: e.message, countsAsFailure: false };
    }
    switch (outcome.kind) {
        case 'signed_in':
            await rememberOfflineVerifier(outcome.user.id, password);
            return { kind: 'signed_in', userId: outcome.user.id, method: outcome.method, passwordWeak: outcome.passwordWeak };
        case 'signed_in_locally':
            await audit(outcome.reason === 'migrate_deferred' ? 'auth.migrate_deferred' : 'auth.core_unreachable', { type: 'user', id: outcome.user.id }, { during: 'password' });
            return { kind: 'signed_in', userId: outcome.user.id, method: 'password_legacy', passwordWeak: false };
        case 'locked':
            return { kind: 'refused', message: SIGN_IN_MESSAGES.locked, countsAsFailure: false };
        case 'core_unavailable':
            await audit('auth.core_unreachable', null, { during: 'password' });
            return whileCoreIsAway(mobile, password);
        case 'rejected':
            // `invalid_credentials` / `password_differs`: Core said no to this password (changed in
            // another Ortho app, or the person switched off), so the offline verifier must not outlive
            // it. `invalid` is Core refusing the request itself (403 client switched off, 422), which
            // says nothing about the password, so the verifier stays. The kit also reports
            // `invalid_credentials` for a never-moved user's wrong old hash while Core is away; such a
            // user has no verifier, so the delete is a no-op there.
            if (outcome.reason !== 'invalid') await forgetOfflineVerifierOf(mobile);
            return { kind: 'refused', message: outcome.reason === 'password_differs' ? SIGN_IN_MESSAGES.passwordDiffers : SIGN_IN_MESSAGES.invalid, countsAsFailure: true };
    }
}

/** A moved user while Core is away: the desktop's offline verifier, else Core's «موقتاً در دسترس نیست». */
async function whileCoreIsAway(mobile: string, password: string): Promise<PasswordSignIn> {
    const offline = await checkOfflineVerifier(mobile, password);
    if (offline.kind === 'signed_in') return { kind: 'signed_in', userId: offline.userId, method: 'offline_verifier', passwordWeak: false };
    if (offline.kind === 'wrong') return { kind: 'refused', message: SIGN_IN_MESSAGES.invalid, countsAsFailure: true };
    return { kind: 'refused', message: SIGN_IN_MESSAGES.coreDown, countsAsFailure: false };
}

/** The clinic's users as the kit's lazy migration reads and writes them. */
function localAccounts() {
    return {
        // Only active users: a switched-off user must not sign in locally while Core is away.
        async find(mobile: string): Promise<LocalAccount<ClinicUser> | null> {
            const u = await db().selectFrom('users').select(['id', 'name', 'mobile', 'password_hash', 'platform_sub']).where('mobile', '=', mobile).where('is_active', '=', 1).executeTakeFirst();
            return u ? { ref: String(u.id), name: u.name, legacyHash: u.password_hash, linkedSub: u.platform_sub, user: { id: u.id, mobile: u.mobile } } : null;
        },
        verifyOldHash: (password: string, hash: string) => verifySecret(password, hash),
        // The link above already emptied the hash of the user who signed in. This only finishes a
        // migration that crashed between Core and here (self-healing, spec §5-1), and never touches
        // an unlinked user: their hash is still their only password.
        async clearHash(account: LocalAccount<ClinicUser>): Promise<void> {
            if (isMirror()) return;
            await db().updateTable('users').set({ password_hash: null }).where('id', '=', account.user.id).where('platform_sub', 'is not', null).execute();
        },
        link: (person: CorePerson, _account: LocalAccount<ClinicUser> | null, how: 'signed_in' | 'migrated') => linkCoreAccount(person, how),
    };
}

// ---- Code sign-in (spec §5-2, K5) ----

/** How long the clinic remembers that Core's SMS is off before offering the code form again. */
const SMS_OFF_MEMORY_MS = 60 * 60_000;
let coreSmsOffUntil = 0;

/**
 * Whether the login page offers a code by SMS while sign-in goes through Core. Core has no
 * "is SMS on" call and every /auth/code may send a message, so the clinic learns it from Core's
 * 503 `unavailable` and remembers it for an hour (SMS is off in production for now, owner's note
 * 2026-10-25; a probe would cost a message or a rate-limit slot).
 */
export function coreSmsAvailable(): boolean {
    return Date.now() >= coreSmsOffUntil;
}

/** Forget what Core said about SMS (tests). */
export function resetCoreSmsState(): void {
    coreSmsOffUntil = 0;
}

/** What asking Core for a code ended with. `refused` carries Core's Persian message for the mobile field. */
export type CodeRequest = { kind: 'sent' } | { kind: 'sms_off' } | { kind: 'refused'; message: string };

/**
 * Ask Core to text a sign-in code (or a sign-up code, `purpose` 'signup'). The answer is the same
 * for every number. An active local user Core does not know yet is first given a Core account
 * (`/users/ensure`, linked here), since Core texts only accounts it has (spec §5-2).
 * Side effects: maybe a Core account and `user.core_linked`; one SMS sent by Core.
 */
export async function requestCodeThroughCore(mobile: string, who: EndUser, purpose: 'login' | 'signup' = 'login'): Promise<CodeRequest> {
    if (!coreSmsAvailable()) return { kind: 'sms_off' };
    try {
        if (purpose === 'login') await ensureUnlinkedUser(mobile);
        const answer = await signInClient().requestCode({ mobile, user: who, purpose });
        if (answer.ok) return { kind: 'sent' };
        if (answer.status === 503) {
            coreSmsOffUntil = Date.now() + SMS_OFF_MEMORY_MS;
            return { kind: 'sms_off' };
        }
        return { kind: 'refused', message: answer.fields.mobile ?? SIGN_IN_MESSAGES.retry };
    } catch (e) {
        if (!(e instanceof CoreUnreachableError)) throw e;
        return { kind: 'refused', message: SIGN_IN_MESSAGES.coreDown };
    }
}

/** Gives an active, never-linked user with this number a Core account and links it. Best effort. */
async function ensureUnlinkedUser(mobile: string): Promise<void> {
    const u = await db().selectFrom('users').select(['id']).where('mobile', '=', mobile).where('is_active', '=', 1).where('platform_sub', 'is', null).executeTakeFirst();
    if (u) await ensureCoreLink(u.id);
}

/**
 * Check a code through Core and sign in the linked user (a code never migrates a password).
 * Side effects: Core's lockout and audit; maybe `user.core_linked` here.
 */
export async function codeSignInThroughCore(mobile: string, code: string, who: EndUser): Promise<PasswordSignIn> {
    let answer;
    try {
        answer = await signInClient().verifyCode({ mobile, code, user: who });
    } catch (e) {
        if (!(e instanceof CoreUnreachableError)) throw e;
        return { kind: 'refused', message: SIGN_IN_MESSAGES.coreDown, countsAsFailure: false };
    }
    if (!answer.ok) {
        if (answer.status === 423) return { kind: 'refused', message: SIGN_IN_MESSAGES.locked, countsAsFailure: false };
        return { kind: 'refused', message: SIGN_IN_MESSAGES.badCode, countsAsFailure: true };
    }
    try {
        const user = await linkCoreAccount(answer.data.person, 'code');
        return { kind: 'signed_in', userId: user.id, method: 'core_password', passwordWeak: false };
    } catch (e) {
        if (!(e instanceof CoreLinkError)) throw e;
        return e.kind === 'newcomer' ? { kind: 'newcomer', person: e.person } : { kind: 'refused', message: e.message, countsAsFailure: false };
    }
}

// ---- Accounts for users Core does not know yet ----

/**
 * The Core `sub` of this clinic user, creating their Core account (without a password) when
 * needed (`/users/ensure`, spec §4-7) and linking it. Returns null when Core cannot be reached or
 * refuses, or when that person is already linked to another user here (never relinked).
 * Side effects: maybe a Core account; `user.core_linked`.
 */
export async function ensureCoreLink(userId: number): Promise<string | null> {
    const u = await db().selectFrom('users').select(['id', 'name', 'mobile', 'platform_sub']).where('id', '=', userId).executeTakeFirstOrThrow();
    if (u.platform_sub) return u.platform_sub;
    let answer;
    try {
        answer = await signInClient().ensureUser({ mobile: u.mobile, name: u.name, localRef: String(u.id) });
    } catch (e) {
        if (!(e instanceof CoreUnreachableError)) throw e;
        return null;
    }
    if (!answer.ok) {
        logger.warn({ status: answer.status, error: answer.error }, 'Ortho Core refused /users/ensure');
        return null;
    }
    const sub = answer.data.person.sub;
    const taken = await db().selectFrom('users').select('id').where('platform_sub', '=', sub).executeTakeFirst();
    if (taken) return null;
    const r = await db().updateTable('users').set({ platform_sub: sub }).where('id', '=', u.id).where('platform_sub', 'is', null).executeTakeFirst();
    if (Number(r.numUpdatedRows) !== 1) return null;
    await audit('user.core_linked', { type: 'user', id: u.id }, { how: 'ensure' });
    return sub;
}
