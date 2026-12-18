/**
 * The clinic's web portal, closed (owner's decision 2026-12-18, D2 «درگاه بیمار کلینیک بسته شود و همه به my بروند؟»:
 * «بله، بعد از رفع خطای خواهر و برادر»; decisions/0391): every patient uses the patient app at my.ortho.ir, which
 * has everything the portal had (visits, booking, moving, cancelling, paying online and card-to-card, documents,
 * the waitlist, a guardian's children; decisions/0025, 0033).
 *
 * Rules it guarantees:
 * - no sign-in by mobile code and no write through the portal: every /portal page shows one short page with a
 *   button to the app, and every former portal write answers 410 (JSON) or that page (Inertia);
 * - a portal session left from before the move is dropped on its next request here, so it can never act again;
 * - ZarinPal's return (`/portal/pay/callback`) stays: payments started from the app, from a payment link
 *   (/pay/<token>) or a consultation deposit come back through it.
 * Never: sign a patient in by mobile, or read or change a record for a portal session.
 *
 * `sendFile` lives here for history: every controller that serves a stored file uses it.
 */
import type { Request, Response } from 'express';
import { portalAddress } from '../../domain/portal/patientLinks.js';
import { completeOnlinePayment } from '../../domain/payments/payments.js';
import { PAYMENT_FORWARDED } from '../../domain/sync/commandIntake.js';
import { GENERATED_MIME } from '../../domain/files/files.js';
import { expectsJson, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { queryStr } from '../support.js';

const appHome = () => portalAddress();

/** Drop a portal session left from before the move (decisions/0391): it must never act again. */
function forgetPortalSession(req: Request): void {
    if (req.session?.portal) delete req.session.portal;
}

/**
 * GET /portal, /portal/login, /portal/clinics and every other former portal page: the short page that sends the
 * patient to the app («اپ بیمار ارتو»). Side effect: an old portal session is dropped.
 */
export async function moved(req: Request, res: Response) {
    forgetPortalSession(req);
    await render(req, res, 'Portal/Moved', { app_url: appHome() });
}

/**
 * Every former portal write (sign-in code, sign-in, clinic choice, booking, cancelling, moving, paying, receipts,
 * documents, the waitlist): closed. 410 with `{ message: 'portal_closed', app_url }` for a JSON caller, else the
 * moved page. Side effect: an old portal session is dropped. Nothing is read or written.
 */
export async function closed(req: Request, res: Response) {
    forgetPortalSession(req);
    if (expectsJson(req)) return void res.status(410).json({ message: 'portal_closed', app_url: appHome() });
    await render(req, res, 'Portal/Moved', { app_url: appHome() });
}

/** POST /portal/logout — drops whatever portal session is left and shows the moved page. */
export async function logout(req: Request, res: Response) {
    forgetPortalSession(req);
    redirect(req, res, route('portal'));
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
    // The portal is closed (decisions/0391): the outcome is shown on the page that sends the patient to the app.
    redirect(req, res, route('portal'));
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
