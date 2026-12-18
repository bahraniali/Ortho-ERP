/**
 * «شماره عوض شد» (owner's decision 2026-12-18, D5 «دکمهٔ "شماره عوض شد" و تأیید سالانه»; decisions/0392): staff
 * record that a patient's mobile changed, and everything that trusted the old number stops trusting it.
 *
 * Rules it guarantees:
 * - the new number is proven before it is written: an SMS code sent to it (purpose `patient_mobile_change`, bound to
 *   this clinic's record, decisions/0390) must be typed back; only where this server cannot send SMS at all do staff
 *   confirm instead that the patient is at the desk in person, and the audit says which;
 * - in one step: the record's mobile is replaced, the patient app's account leaves the old number (the lab signs out
 *   every device and voids pairing codes, contract /tmp/build/lab-contract.md (d)) or, when the lab cannot be told,
 *   the app link is cleared here so the old number's app no longer reaches this record, open payment links (sent to
 *   the old number) are cancelled, and web sessions left from the closed portal for the old number are ended;
 * - audited `patient.mobile_changed` with how it was proven and what was revoked, never a code or a number.
 * Never: change the number on a code sent for another purpose or another record, or keep the old number's app access.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { audit } from '../audit/audit.js';
import { sendOtp, TTL_SECONDS, verifyOtp, type OtpFor } from '../identity/otp.js';
import { smsEnabled } from '../identity/sms.js';
import type { AuthUser } from '../identity/users.js';
import { labActorFor } from '../app/actor.js';
import { lab, LabError, LabUnavailable } from '../lab/client.js';

/** How the new number was proven: a code typed back, or (only without SMS) the patient at the desk. */
export type MobileProof = 'sms_code' | 'in_person';

/** What happened to the patient app: the account moved to the new number, the link was cleared here, or none. */
export type AppOutcome = 'moved' | 'unlinked' | 'none';

/** The result staff see after the change. */
export interface MobileChanged {
    proof: MobileProof;
    app: AppOutcome;
    pay_links_cancelled: number;
    sessions_ended: number;
}

/** Whether the new number is proven by a code (SMS works on this server) or, without SMS, in person. */
export const mobileChangeByCode = (): boolean => smsEnabled();

/** The code's purpose and binding: this clinic's record only, so a code for one record never changes another. */
const codeFor = (clinicId: number, patientId: number): OtpFor => ({ purpose: 'patient_mobile_change', subject: `patient:${clinicId}:${patientId}` });

/** The record of the user's clinic, or 404. */
async function recordOf(clinicId: number, patientId: number) {
    const p = await db().selectFrom('patients').select(['id', 'mobile', 'app_account_id', 'app_doctor_user_id']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    return p;
}

/** The typed number as a mobile, different from the record's. Throws ValidationError on `mobile`. */
function newNumber(raw: unknown, current: string | null): string {
    const mobile = normalizeMobile(raw);
    if (!mobile) throw ValidationError.of('mobile', 'شمارهٔ موبایل تازه معتبر نیست.');
    if (mobile === current) throw ValidationError.of('mobile', 'این همان شمارهٔ فعلی پرونده است.');
    return mobile;
}

/**
 * Send the confirmation code to the new number. Inputs: the record and `{ mobile }`. Result: the code's life in
 * seconds. Throws 404 for another clinic's record, ValidationError on `mobile` (bad or same number, SMS off, too soon,
 * too many). Side effects: one SMS to the new number; audit `patient.mobile_code_sent` (no number, no code).
 */
export async function sendMobileChangeCode(user: AuthUser, patientId: number, input: { mobile?: unknown }, ip: string | null): Promise<{ mobile: string; ttl: number }> {
    const clinicId = user.clinic!.clinicId;
    const p = await recordOf(clinicId, patientId);
    const mobile = newNumber(input.mobile, p.mobile);
    await sendOtp(mobile, ip, codeFor(clinicId, patientId));
    await audit('patient.mobile_code_sent', { type: 'patient', id: patientId });
    return { mobile, ttl: TTL_SECONDS };
}

/** The proof the input carries, checked. Throws ValidationError on `code` or `in_person`. */
async function proven(clinicId: number, patientId: number, mobile: string, input: { code?: unknown; in_person?: unknown }): Promise<MobileProof> {
    if (mobileChangeByCode()) {
        const code = latinDigits(String(input.code ?? '')).trim();
        if (!code) throw ValidationError.of('code', 'کدی را که به شمارهٔ تازه پیامک شد وارد کنید.');
        if (!(await verifyOtp(mobile, code, codeFor(clinicId, patientId)))) throw ValidationError.of('code', 'کد درست نیست یا وقتش گذشته است.');
        return 'sms_code';
    }
    // No SMS on this server: the only proof left is the patient at the desk (owner's D5 2026-12-18 asks for the button
    // to work everywhere); staff confirm it and the audit records that it was in person.
    if (input.in_person !== true) throw ValidationError.of('in_person', 'پیامک در این مطب فعال نیست؛ تأیید کنید که بیمار با مدرک شناسایی در مطب حاضر است.');
    return 'in_person';
}

/**
 * The patient app's side, done before the record changes: tell the lab the account's new number (it signs out every
 * device and voids pairing codes). A lab that no longer knows the account (404) leaves nothing to sign out there, so
 * the link is cleared here. A lab that cannot be reached, or refuses otherwise, stops the change: clearing only the
 * link here would leave the old number's phone signed in to the lab account (independent review 2026-12-18).
 * Result: what happened. Throws ValidationError on `mobile` when the lab cannot take it now.
 */
async function moveAppAccount(user: AuthUser, p: { id: number; app_account_id: number | null; app_doctor_user_id: number | null }, mobile: string): Promise<AppOutcome> {
    if (!p.app_account_id) return 'none';
    const told = await tellLabMobileChanged(user, p, mobile);
    if (told === 'moved') return 'moved';
    if (told === 'unavailable') throw ValidationError.of('mobile', 'لابراتوار الان در دسترس نیست و شمارهٔ اپ بیمار عوض نشد؛ چند دقیقهٔ دیگر با کد تازه دوباره امتحان کنید.');
    await db().updateTable('patients').set({ app_account_id: null, app_link_conflict: 0, app_doctor_user_id: null, app_treatment_type: null, app_attached_at: null, app_finished_at: null, updated_at: new Date() }).where('id', '=', p.id).execute();
    return 'unlinked';
}

/**
 * PUT /api/clinic/v1/patients/:account/mobile on the lab (lab contract (d), 2026-12-18): the account leaves the old
 * number, every device signed in to it is signed out, open pairing codes are voided. Result: `moved` when the lab
 * took it, `gone` when the lab answers 404 (the account is not this doctor's here any more), `unavailable` when the
 * lab cannot be reached or refuses otherwise, `none` without an app account.
 */
export async function tellLabMobileChanged(user: AuthUser, p: { app_account_id: number | null; app_doctor_user_id: number | null }, mobile: string | null): Promise<'moved' | 'gone' | 'unavailable' | 'none'> {
    if (!p.app_account_id) return 'none';
    try {
        await lab(await labActorFor(user, p)).put(`/patients/${p.app_account_id}/mobile`, { mobile });
        return 'moved';
    } catch (e) {
        if (e instanceof LabError && e.status === 404) return 'gone';
        if (e instanceof LabUnavailable || e instanceof LabError) return 'unavailable';
        throw e;
    }
}

/**
 * Record the new number. Inputs: the record and `{ mobile, code }` (or `{ mobile, in_person: true }` where SMS is
 * off). Result: how it was proven and what was revoked. Throws 404 for another clinic's record, ValidationError on
 * `mobile`, `code` or `in_person`. Side effects: the record's mobile, the lab told (or the app link cleared), open
 * payment links cancelled, the old number's portal sessions ended; audit `patient.mobile_changed`.
 */
export async function changePatientMobile(user: AuthUser, patientId: number, input: { mobile?: unknown; code?: unknown; in_person?: unknown }): Promise<MobileChanged> {
    const clinicId = user.clinic!.clinicId;
    const p = await recordOf(clinicId, patientId);
    const mobile = newNumber(input.mobile, p.mobile);
    const proof = await proven(clinicId, patientId, mobile, input);
    const app = await moveAppAccount(user, p, mobile);
    await db().updateTable('patients').set({ mobile, updated_at: new Date() }).where('id', '=', p.id).where('clinic_id', '=', clinicId).execute();
    const links = await db()
        .updateTable('payment_links')
        .set({ status: 'cancelled', cancelled_by: user.id, cancelled_at: new Date() })
        .where('clinic_id', '=', clinicId)
        .where('patient_id', '=', p.id)
        .where('status', '=', 'open')
        .executeTakeFirst();
    const sessions = p.mobile ? await endPortalSessions(p.mobile) : 0;
    const result: MobileChanged = { proof, app, pay_links_cancelled: Number(links.numUpdatedRows), sessions_ended: sessions };
    await audit('patient.mobile_changed', { type: 'patient', id: p.id }, { ...result });
    return result;
}

/**
 * End the web sessions the closed portal (decisions/0391) left for a number: such a session can no longer act, and
 * none should outlive the number it was opened for. Result: how many ended.
 */
async function endPortalSessions(mobile: string): Promise<number> {
    const r = await db().deleteFrom('web_sessions').where('data', 'like', `%"portal":{"mobile":"${mobile}"%`).executeTakeFirst();
    return Number(r.numDeletedRows);
}
