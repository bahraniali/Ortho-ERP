/**
 * Signing in (mobile + password, or an SMS code), the installer and break-glass links. «ساخت مطب» and a lab
 * arrival's first clinic belong to the multi-clinic package (multiClinic/, decisions/0372).
 * With CORE_SIGN_IN on, passwords and codes are checked by Ortho Core and old passwords move there
 * on first sign-in (domain/identity/coreSignIn.ts, decisions/0031); otherwise they are checked here
 * as before. There is no "ورود با حساب ارتو" button (owner's decision 2026-10-25).
 *
 * Guarantees: eight failed tries per number and IP lock that pair for a while (before any call to
 * Core); every sign-in starts a fresh session and is audited with its method. Never: say whether a
 * number has an account; send the browser what Core said about anyone.
 */
import { isWriter } from '../../domain/edition/edition.js';
import { BRANCH_OPTIONS } from '../../domain/services/branches.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { audit } from '../../domain/audit/audit.js';
import { changeOwnPasswordInCore } from '../../domain/identity/coreAccounts.js';
import { LOCAL_PASSWORD_MISSING, lacksLocalPassword } from '../../domain/identity/offlineSignIn.js';
import { mainOfficeOf, officeChoices, setMainOffice } from '../../domain/ortho/mainOffice.js';
import { codeSignInThroughCore, coreSignInEnabled, coreSmsAvailable, passwordSignInThroughCore, refreshCoreSignInLock, requestCodeThroughCore, SIGN_IN_MESSAGES, type PasswordSignIn } from '../../domain/identity/coreSignIn.js';
import { useLoginLink } from '../../domain/identity/loginLinks.js';
import { requireSms, sendOtp, TTL_SECONDS, verifyOtp } from '../../domain/identity/otp.js';
import { changeOwnPassword, checkPassword } from '../../domain/identity/passwords.js';
import { spaceLinkOf, unlinkSpace } from '../../domain/space/link.js';
import { clinicSchema, installFirstClinic } from '../../domain/system/install.js';
import type { EndUser } from '../../connector/index.js';
import { isDesktop } from '../../domain/edition/edition.js';
import { moveProgress } from '../../domain/handover/moveIn.js';
import { multiClinic } from '../../multiClinic/index.js';
import { multiClinicOn } from '../../multiClinic/on.js';
import { setContextUser } from '../../lib/context.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { signInPageOf } from '../../../../shared/signInPage.js';
import { parse } from '../../lib/validate.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { endOtherSessions } from '../sessionStore.js';
import { body, boolean } from '../support.js';

/** Failed sign-in attempts per mobile and IP: 8 tries per 10 minutes. */
const attempts = new Map<string, { count: number; until: number }>();
const MAX_ATTEMPTS = 8;
const DECAY_MS = 600_000;
const throttleKey = (req: Request, mobile: string) => `${mobile}|${req.ip}`;

export function resetLoginThrottle(): void {
    attempts.clear();
}

/** Sign-in throttle shared by the staff login and the patient portal. */
export function checkAttempts(req: Request, mobile: string, field = 'code'): void {
    const a = attempts.get(throttleKey(req, mobile));
    if (a && a.until > Date.now() && a.count >= MAX_ATTEMPTS) throw ValidationError.of(field, 'تلاش‌های ناموفق زیاد بود. چند دقیقه دیگر دوباره امتحان کنید.');
}

export function failedAttempt(req: Request, mobile: string, field = 'code', message = 'کد واردشده درست نیست یا منقضی شده است.'): never {
    const key = throttleKey(req, mobile);
    const a = attempts.get(key);
    if (!a || a.until < Date.now()) attempts.set(key, { count: 1, until: Date.now() + DECAY_MS });
    else a.count++;
    throw ValidationError.of(field, message);
}

export const clearAttempts = (req: Request, mobile: string) => attempts.delete(throttleKey(req, mobile));

export function mobileOf(req: Request): string {
    const m = normalizeMobile(String(body(req).mobile ?? ''));
    if (!m) throw ValidationError.of('mobile', 'شماره موبایل معتبر نیست.');
    return m;
}

/**
 * GET /login — the staff sign-in page. Props: `newClinic` («ساخت مطب», decisions/0372) and `signInPage`, the texts
 * the team set in Ortho Core (`SIGN_IN_PAGE`, decisions/0382) with this app's defaults for the rest.
 */
export async function show(req: Request, res: Response) {
    await refreshCoreSignInLock();
    await render(req, res, 'Auth/Login', { newClinic: multiClinicOn() && coreSignInEnabled(), signInPage: signInPageOf(config.signInPage, config.appName) });
}

/** The browser at the form, as Core needs it for its lockout and audit (`client_ip`, `user_agent`). */
export function endUserOf(req: Request): EndUser {
    return { ip: req.ip ?? '127.0.0.1', userAgent: req.get('user-agent') ?? undefined };
}

/**
 * POST /login/code — body { mobile }: text a sign-in code, by Core with CORE_SIGN_IN on, else by
 * the clinic's own SMS provider. The same answer whether or not the number has an account.
 * Throws ValidationError 'mobile' (bad number, SMS off, too soon, Core away).
 */
export async function sendCode(req: Request, res: Response) {
    const mobile = mobileOf(req);
    await refreshCoreSignInLock();
    if (coreSignInEnabled()) {
        const r = await requestCodeThroughCore(mobile, endUserOf(req));
        if (r.kind === 'sms_off') throw ValidationError.of('mobile', SIGN_IN_MESSAGES.smsOff);
        if (r.kind === 'refused') throw ValidationError.of('mobile', r.message);
    } else {
        requireSms();
        const user = await db().selectFrom('users').select(['id', 'is_active']).where('mobile', '=', mobile).executeTakeFirst();
        if (user && user.is_active) await sendOtp(mobile, req.ip ?? null, { purpose: 'staff_sign_in' });
    }
    flash(req, { otp_sent: { mobile, ttl: TTL_SECONDS } });
    back(req, res);
}

/**
 * A new session id and CSRF token at sign-in and sign-out (no session fixation). Side effects:
 * the old session row is deleted, the new one is written with this response, XSRF-TOKEN is re-set.
 */
export async function freshSession(req: Request, res: Response): Promise<void> {
    await new Promise<void>((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
    req.session.csrf = randomBytes(20).toString('hex');
    // Written with this response anyway, so the next refresh is due a full interval from now.
    req.session.refreshedAt = Date.now();
    res.cookie('XSRF-TOKEN', req.session.csrf, { sameSite: 'lax', secure: config.appUrl.startsWith('https'), httpOnly: false, maxAge: config.sessionLifetimeMinutes * 60_000 });
}

/** POST /login — body { mobile, code }: sign in with a code (checked by Core with CORE_SIGN_IN on). */
export async function verifyCode(req: Request, res: Response) {
    const mobile = mobileOf(req);
    const code = latinDigits(String(body(req).code ?? ''));
    checkAttempts(req, mobile);
    await refreshCoreSignInLock();
    if (coreSignInEnabled()) return finishCoreSignIn(req, res, mobile, 'code', await codeSignInThroughCore(mobile, code, endUserOf(req)), 'core_otp');
    const user = await db().selectFrom('users').select(['id', 'is_active']).where('mobile', '=', mobile).executeTakeFirst();
    if (!user || !user.is_active || !(await verifyOtp(mobile, code, { purpose: 'staff_sign_in' }))) failedAttempt(req, mobile);
    await signIn(req, res, mobile, user.id, 'otp');
}

/**
 * POST /login/password — body { mobile, password }. With CORE_SIGN_IN on: Core first, an old local
 * hash moves to Core on the way (spec §5-1); else the local hash. Works with no SMS provider at all.
 * On the desktop edition a user with no local hash is told to ask the manager (decisions/0359).
 * Throws ValidationError 'password'. Side effects: see passwordSignInThroughCore; audit `auth.login`.
 */
export async function passwordLogin(req: Request, res: Response) {
    const mobile = mobileOf(req);
    checkAttempts(req, mobile, 'password');
    const password = String(body(req).password ?? '');
    // Off again after passwords moved to Core would lock those people out (decisions/0386).
    await refreshCoreSignInLock();
    if (coreSignInEnabled()) return finishCoreSignIn(req, res, mobile, 'password', await passwordSignInThroughCore(mobile, password, endUserOf(req)));
    const user = await checkPassword(mobile, password);
    if (!user) failedAttempt(req, mobile, 'password', (await lacksLocalPassword(mobile)) ? LOCAL_PASSWORD_MISSING : SIGN_IN_MESSAGES.invalid);
    await signIn(req, res, mobile, user.id, 'password');
}

/**
 * Turn a sign-in through Core into a session, a newcomer handed to the multi-clinic package (a lab
 * arrival or «ساخت مطب»), or the form's error (counted by the local lockout only for a wrong password
 * or code).
 */
async function finishCoreSignIn(req: Request, res: Response, mobile: string, field: 'password' | 'code', r: PasswordSignIn, method?: SignInMethod) {
    if (r.kind === 'signed_in') return signIn(req, res, mobile, r.userId, method ?? r.method, r.passwordWeak);
    // Nobody here for this Core person: only a multi-clinic server takes them further (decisions/0372).
    if (r.kind === 'newcomer') return multiClinic.welcomeNewcomer(req, res, mobile, r.person, field, signIn);
    if (r.countsAsFailure) failedAttempt(req, mobile, field, r.message);
    throw ValidationError.of(field, r.message);
}

/**
 * GET /login/link/:token — a one-time break-glass link made on the server by `login-link`
 * (domain/identity/loginLinks.ts). Signs in once; otherwise back to the login page with a message.
 * Side effects: the link used; audit `auth.break_glass`, `auth.login` (method `break_glass`).
 */
export async function loginLink(req: Request, res: Response) {
    const userId = await useLoginLink(String(req.params.token ?? ''));
    if (!userId) {
        flash(req, { error: 'این پیوند ورود معتبر نیست، منقضی شده یا پیش‌تر به کار رفته است.' });
        return redirect(req, res, route('login'));
    }
    const u = await db().selectFrom('users').select('mobile').where('id', '=', userId).executeTakeFirstOrThrow();
    await signIn(req, res, u.mobile, userId, 'break_glass');
}

/** How a session began, for the `auth.login` audit line (spec §10). */
type SignInMethod = 'otp' | 'password' | 'core_password' | 'core_otp' | 'core_migrated' | 'password_legacy' | 'offline_verifier' | 'core_register' | 'break_glass' | 'lab_arrival' | 'ortho_ir_arrival';

/** A first arrival's own clinic, page and greeting, instead of the usual dashboard. */
interface Arrival {
    clinicId: number;
    landing: string;
    welcome: string;
}

export async function signIn(req: Request, res: Response, mobile: string, userId: number, method: SignInMethod, passwordWeak = false, arrival?: Arrival) {
    clearAttempts(req, mobile);
    const intended = req.session.intended;
    await freshSession(req, res);
    req.session.userId = userId;
    setContextUser(userId);
    // The clinic server owns `users`; a cloud mirror does not record the time (decisions/0364).
    if (isWriter()) await db().updateTable('users').set({ last_login_at: new Date() }).where('id', '=', userId).execute();
    await audit('auth.login', { type: 'user', id: userId }, { method });
    // A migrated password under 8 characters: ask for a new one right away (spec §4-4, «پ-۵»).
    if (passwordWeak) {
        flash(req, { error: 'رمز عبور شما کوتاه‌تر از ۸ نویسه است. لطفاً همین حالا رمز تازه‌ای بگذارید.' });
        return redirect(req, res, route('account'));
    }
    if (arrival) {
        req.session.clinicId = arrival.clinicId;
        await rememberClinic(userId, arrival.clinicId);
        flash(req, { success: arrival.welcome });
        return redirect(req, res, arrival.landing);
    }
    redirect(req, res, intended && intended.startsWith('/') && !intended.startsWith('//') ? intended : route('dashboard'));
}

/** GET /account — one's own password state (kept in Core with CORE_SIGN_IN on) and Ortho Space link (decisions/0027). */
export async function account(req: Request, res: Response) {
    const u = await db().selectFrom('users').select(['password_changed_at', 'password_hash', 'core_linked_at']).where('id', '=', req.user().id).executeTakeFirstOrThrow();
    await render(req, res, 'Account', {
        password_changed_at: u.password_changed_at,
        // After the move to Core the local hash is empty, yet the person has a password (in Core).
        has_password: !!(u.password_hash || u.core_linked_at),
        core: coreSignInEnabled(),
        space: await spaceLinkOf(req.user().id),
        mainOffice: await mainOfficeProps(req.user().id),
    });
}

/**
 * «مطب اصلی» for a person in two or more clinics (decisions/0393): the clinic that receives the enquiries patients
 * send to their own office on Ortho.ir. Null for one clinic, where there is nothing to choose.
 */
async function mainOfficeProps(userId: number) {
    const choices = await officeChoices(userId);
    if (choices.length < 2) return null;
    const current = await mainOfficeOf(userId);
    return { choices, clinicId: current?.clinicId ?? null, chosen: current?.chosen ?? false };
}

/**
 * PUT /account/main-office — body { clinic_id } (empty: back to the default, the first clinic by creation). Throws
 * HttpError 403 for a clinic the person does not work in. Side effect: audit `user.ortho_ir_main_office`.
 */
export async function accountMainOffice(req: Request, res: Response) {
    const raw = body(req).clinic_id;
    await setMainOffice(req.user().id, raw === '' || raw === null || raw === undefined ? null : Number(raw));
    flash(req, { success: 'مطب اصلی ذخیره شد.' });
    back(req, res);
}

/** DELETE /account/space — remove one's own link to Ortho Space; Space is told when reachable. Audited. */
export async function accountSpaceUnlink(req: Request, res: Response) {
    await unlinkSpace(req.user().id);
    flash(req, { success: 'اتصال به اسپیس برداشته شد.' });
    back(req, res);
}

/**
 * PUT /account/password — body { current, password, confirm }: one's own password, changed in Core
 * with CORE_SIGN_IN on (every Ortho app then uses it), else here. Throws ValidationError.
 * Side effect: the person's other sessions here end (endOtherSessions).
 */
export async function accountPassword(req: Request, res: Response) {
    const b = body(req);
    const input = { current: b.current, password: b.password, confirm: b.confirm };
    if (coreSignInEnabled()) await changeOwnPasswordInCore(req.user().id, input, endUserOf(req));
    else await changeOwnPassword(req.user().id, input);
    await endOtherSessions(req.user().id, req.sessionID);
    flash(req, { success: 'رمز عبور ذخیره شد.' });
    back(req, res);
}

export async function logout(req: Request, res: Response) {
    await freshSession(req, res);
    redirect(req, res, route('login'));
}

/**
 * POST /clinic/switch — body { clinic_id }: work in another clinic this person belongs to, remembered as the clinic
 * the next sign-in opens (decisions/0388). Throws HttpError 403 for a clinic they are not in. Other tabs keep their
 * page; their next write is refused with a reload (http/clinicTab.ts).
 */
export async function switchClinic(req: Request, res: Response) {
    const id = Number(body(req).clinic_id);
    if (!req.user().memberships.some((m) => m.clinicId === id)) throw new HttpError(403);
    req.session.clinicId = id;
    await rememberClinic(req.user().id, id);
    redirect(req, res, route('dashboard'));
}

/** The clinic the person's next sign-in opens; the clinic server owns `users`, a mirror writes nothing (decisions/0364). */
async function rememberClinic(userId: number, clinicId: number): Promise<void> {
    if (isWriter()) await db().updateTable('users').set({ last_clinic_id: clinicId }).where('id', '=', userId).execute();
}

/** Whether the install key typed matches (constant time); the move from the cloud asks for it too (decisions/0367). */
export function keyMatches(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}

export async function installShow(req: Request, res: Response) {
    // cloud-to-desktop: a fresh clinic server may take its clinic from the cloud instead (decisions/0367).
    await render(req, res, 'Install', { needsKey: !!config.installKey, branchOptions: BRANCH_OPTIONS, move: isDesktop() ? moveProgress() : null });
}

/** The first clinic and its owner (who also manages the hosted service). The database is already set up by the server installer. */
export async function installStore(req: Request, res: Response) {
    const b = body(req);
    if (config.installKey && !keyMatches(String(b.install_key ?? ''), config.installKey)) throw ValidationError.of('install_key', 'کد نصب درست نیست.');
    const input = { clinic_name: b.clinic_name, owner_name: b.owner_name, owner_mobile: b.owner_mobile ?? '', owner_password: b.owner_password, owner_is_clinician: boolean(b.owner_is_clinician), branches: b.branches ?? undefined };
    // Every field's problem at once; the web installer always sets the owner's password.
    const errors: Record<string, string> = {};
    try {
        parse(clinicSchema, input);
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        Object.assign(errors, e.errors);
    }
    if (!b.owner_password) errors.owner_password = 'رمز عبور مدیر را بنویسید.';
    else if (!errors.owner_password && b.owner_password !== b.owner_password_confirm) errors.owner_password_confirm = 'تکرار رمز با رمز یکی نیست.';
    if (Object.keys(errors).length) throw new ValidationError(errors);
    await installFirstClinic(input);
    flash(req, { success: 'مطب ساخته شد. با موبایل و رمز مدیر وارد شوید.' });
    redirect(req, res, route('login'));
}
