import type { Request, RequestHandler, Response } from 'express';
import { config } from '../../config.js';
import { audit } from '../../domain/audit/audit.js';
import { GENERATED_MIME } from '../../domain/files/files.js';
import { requireSms, sendOtp, TTL_SECONDS, verifyOtp } from '../../domain/identity/otp.js';
import { documentFile, PATIENT_KINDS, uploadDocument } from '../../domain/patients/documents.js';
import { attachReceipt, completeOnlinePayment, paymentOptions, startOnlinePayment, submitCardPayment } from '../../domain/payments/payments.js';
import { appointmentOf, portalBook, portalJoinWaitlist, portalLeaveWaitlist, portalCancel, portalClinics, portalHome, portalMove, portalMoveSlots, portalPeople, portalSlots, requirePerson, type PortalIdentity } from '../../domain/portal/portal.js';
import { linksInApp, portalAddress } from '../../domain/portal/patientLinks.js';
import { isMirror } from '../../domain/edition/edition.js';
import { BOOKING_REQUESTED, PAYMENT_FORWARDED, portalBookingRequests, requestPortalBooking } from '../../domain/sync/commandIntake.js';
import { setContextUser } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { away, back, flash, redirect, render } from '../inertia.js';
import { idParam } from '../router.js';
import { route } from '../routeTable.js';
import { body, queryInt, queryStr } from '../support.js';
import { checkAttempts, clearAttempts, failedAttempt, freshSession, mobileOf } from './auth.js';

/** The patient portal: sign-in with a one-time code, visits, online booking, files and payments. */

/**
 * The portal's pages once PATIENT_LINKS_IN_APP is on (decisions/0033): patients are sent to the app,
 * signed in or not. Only the GET pages move; the POST routes and the payment callback stay for one
 * release so that a page open during the switch still submits and a payment in flight lands.
 */
export const movedToApp: RequestHandler = (req, res, next) => {
    if (!linksInApp()) return next();
    away(req, res, portalAddress());
};

const who = (req: Request): PortalIdentity => {
    if (!req.portal) throw new HttpError(401);
    return { clinicId: req.portal.clinicId, mobile: req.portal.mobile };
};

export async function loginShow(req: Request, res: Response) {
    await render(req, res, 'Portal/Login');
}

export async function sendCode(req: Request, res: Response) {
    const mobile = mobileOf(req);
    requireSms();
    // The same answer whether or not the number is on file anywhere.
    if ((await portalClinics(mobile)).length) await sendOtp(mobile, req.ip ?? null);
    flash(req, { otp_sent: { mobile, ttl: TTL_SECONDS } });
    back(req, res);
}

export async function verify(req: Request, res: Response) {
    const mobile = mobileOf(req);
    const code = latinDigits(String(body(req).code ?? ''));
    checkAttempts(req, mobile);
    const clinics = await portalClinics(mobile);
    if (!clinics.length || !(await verifyOtp(mobile, code))) failedAttempt(req, mobile);
    clearAttempts(req, mobile);
    await freshSession(req, res);
    setContextUser(null);
    req.session.portal = { mobile, clinicId: clinics.length === 1 ? clinics[0].id : null };
    await audit('portal.login', null, { mobile, clinics: clinics.map((c) => c.id) });
    redirect(req, res, clinics.length === 1 ? route('portal') : route('portal.clinics'));
}

export async function logout(req: Request, res: Response) {
    await freshSession(req, res);
    redirect(req, res, route('portal.login'));
}

export async function clinics(req: Request, res: Response) {
    const p = req.session.portal;
    if (!p) return redirect(req, res, route('portal.login'));
    await render(req, res, 'Portal/Clinics', { clinics: await portalClinics(p.mobile) });
}

export async function chooseClinic(req: Request, res: Response) {
    const p = req.session.portal;
    if (!p) return redirect(req, res, route('portal.login'));
    const id = Number(body(req).clinic_id);
    if (!(await portalClinics(p.mobile)).some((c) => c.id === id)) throw new HttpError(403);
    req.session.portal = { mobile: p.mobile, clinicId: id };
    redirect(req, res, route('portal'));
}

export async function home(req: Request, res: Response) {
    const multi = (await portalClinics(who(req).mobile)).length > 1;
    // On the clinic's cloud copy, booking requests wait for the clinic server's answer (decisions/0365).
    const requests = isMirror() ? await portalBookingRequests(who(req)) : [];
    await render(req, res, 'Portal/Home', { ...(await portalHome(who(req))), can_switch_clinic: multi, document_kinds: PATIENT_KINDS, requests });
}

export async function slots(req: Request, res: Response) {
    res.json(await portalSlots(who(req), queryInt(req, 'stage'), queryStr(req, 'from')));
}

/**
 * POST /portal/appointments — book a stage's visit. On a mirror (decisions/0365) the booking is a request the
 * clinic server confirms or refuses (by SMS) when it pulls it; the patient sees it as awaiting confirmation.
 */
export async function book(req: Request, res: Response) {
    const b = body(req);
    if (isMirror()) {
        await requestPortalBooking(who(req), { stage_instance_id: Number(b.stage_instance_id), day: String(b.day ?? ''), start: String(b.start ?? ''), idempotency_key: (b.idempotency_key as string | null) ?? null });
        flash(req, { success: BOOKING_REQUESTED });
        return redirect(req, res, route('portal'));
    }
    const r = await portalBook(who(req), { stage_instance_id: Number(b.stage_instance_id), day: String(b.day ?? ''), start: String(b.start ?? ''), idempotency_key: (b.idempotency_key as string | null) ?? null });
    const a = (await portalHome(who(req))).appointments.find((x) => x.id === r.id);
    flash(req, { success: a?.status === 'pending_payment' ? 'نوبت رزرو شد. برای قطعی شدن، هزینه را تا مهلت تعیین‌شده پرداخت کنید.' : 'نوبت شما ثبت شد.' });
    redirect(req, res, a?.status === 'pending_payment' ? route('portal.pay', r.id) : route('portal'));
}

export async function cancel(req: Request, res: Response) {
    await portalCancel(who(req), idParam(req, 'appointment'));
    flash(req, { success: 'نوبت لغو شد.' });
    redirect(req, res, route('portal'));
}

export async function moveSlots(req: Request, res: Response) {
    res.json(await portalMoveSlots(who(req), idParam(req, 'appointment'), queryStr(req, 'from')));
}

export async function move(req: Request, res: Response) {
    const b = body(req);
    await portalMove(who(req), idParam(req, 'appointment'), { day: String(b.day ?? ''), start: String(b.start ?? '') });
    flash(req, { success: 'نوبت جابه‌جا شد.' });
    redirect(req, res, route('portal'));
}

export async function pay(req: Request, res: Response) {
    const id = idParam(req, 'appointment');
    await appointmentOf(who(req), id, 'pay');
    const home = await portalHome(who(req));
    const appointment = home.appointments.find((a) => a.id === id);
    if (!appointment) throw new HttpError(404);
    await render(req, res, 'Portal/Pay', { appointment, options: await paymentOptions(who(req).clinicId, id) });
}

export async function payOnline(req: Request, res: Response) {
    const id = idParam(req, 'appointment');
    await appointmentOf(who(req), id, 'pay');
    const url = await startOnlinePayment(who(req), id, `${config.appUrl}${route('portal.pay.callback')}`);
    away(req, res, url);
}

/** ZarinPal sends the patient back here (GET, with Authority and Status). */
export async function payCallback(req: Request, res: Response) {
    const r = await completeOnlinePayment(queryStr(req, 'Authority'), queryStr(req, 'Status'));
    // Started from the patient app: back to the app's own page with the outcome (decisions/0025).
    if (r.returnUrl) {
        const back = new URL(r.returnUrl);
        back.searchParams.set('payment', r.state);
        if (r.refId) back.searchParams.set('ref', r.refId);
        return void res.redirect(303, back.toString());
    }
    const messages = {
        paid: `پرداخت انجام شد${r.refId ? ` (کد پیگیری ${r.refId})` : ''} و نوبت قطعی شد.`,
        paid_late: `پرداخت انجام شد${r.refId ? ` (کد پیگیری ${r.refId})` : ''}، اما مهلت نوبت گذشته بود. پذیرش مطب برای ثبت دوباره یا بازگشت وجه با شما تماس می‌گیرد.`,
        checking: 'نتیجه پرداخت هنوز از درگاه نرسیده است. اگر مبلغ کسر شده، چند دقیقه دیگر صفحه را تازه کنید یا با مطب تماس بگیرید.',
        failed: 'پرداخت انجام نشد. در صورت کسر مبلغ، تا ۷۲ ساعت به حساب شما برمی‌گردد.',
        forwarded: PAYMENT_FORWARDED,
    } as const;
    flash(req, r.state === 'failed' || r.state === 'checking' ? { error: messages[r.state] } : { success: messages[r.state] });
    redirect(req, res, req.portal && r.appointmentId && r.state !== 'paid' && r.state !== 'paid_late' && r.state !== 'forwarded' ? route('portal.pay', r.appointmentId) : route('portal'));
}

export async function payCard(req: Request, res: Response) {
    const id = idParam(req, 'appointment');
    await appointmentOf(who(req), id, 'pay');
    const paymentId = await submitCardPayment(who(req), id, body(req));
    if (expectsPaymentId(req)) return void res.json({ payment_id: paymentId });
    flash(req, { success: 'اطلاعات واریز ثبت شد. پس از تأیید واحد مالی، نوبت قطعی می‌شود.' });
    redirect(req, res, route('portal'));
}

const expectsPaymentId = (req: Request) => !req.get('X-Inertia') && (req.get('Accept') ?? '').includes('json');

export async function receipt(req: Request, res: Response) {
    await attachReceipt(who(req), idParam(req, 'payment'), req.body);
    res.json({ ok: true });
}

export async function documentStore(req: Request, res: Response) {
    const patientId = idParam(req, 'patient');
    await requirePerson(who(req), patientId, 'view');
    const id = await uploadDocument({ clinicId: who(req).clinicId, userId: null, source: 'patient' }, patientId, { kind: queryStr(req, 'kind'), title: queryStr(req, 'title') || null }, req.body, { kinds: PATIENT_KINDS });
    res.json({ id });
}

export async function documentShow(req: Request, res: Response) {
    const ids = (await portalPeople(who(req))).map((p) => p.patient_id);
    const f = await documentFile(who(req).clinicId, idParam(req, 'document'), ids, { forPatient: true });
    sendFile(res, f);
}

export function sendFile(res: Response, f: { body: Buffer; mime: string; name: string }): void {
    res.set({
        'Content-Type': f.mime === GENERATED_MIME ? `${GENERATED_MIME}; charset=utf-8` : f.mime,
        // An ASCII fallback plus the real name RFC 5987-encoded: a clinic-defined name with Persian
        // letters or a quote made res.set throw or broke the header (security audit 2026-11-09).
        'Content-Disposition': `inline; filename="${f.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        // A page the system wrote (decisions/0072) opens in a sandbox: no script, no cookies, nothing loaded.
        // Its logo and stamp are inline `data:` images (decisions/0282), so they need nothing fetched either.
        ...(f.mime === GENERATED_MIME ? { 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:" } : {}),
    }).send(f.body);
}

/** POST /portal/waitlist — ask for an earlier time (appointment_id) or any time for a stage (stage_instance_id). Audited. */
export async function waitlistJoin(req: Request, res: Response) {
    const b = body(req);
    await portalJoinWaitlist(who(req), { appointment_id: b.appointment_id ? Number(b.appointment_id) : null, stage_instance_id: b.stage_instance_id ? Number(b.stage_instance_id) : null });
    flash(req, { success: 'در فهرست انتظار ثبت شدید. اگر زمانی آزاد شود برایتان پیام می‌آید.' });
    redirect(req, res, route('portal'));
}

/** DELETE /portal/waitlist/:entry — leave the waitlist. Audited. */
export async function waitlistLeave(req: Request, res: Response) {
    await portalLeaveWaitlist(who(req), idParam(req, 'entry'));
    flash(req, { success: 'از فهرست انتظار خارج شدید.' });
    redirect(req, res, route('portal'));
}
