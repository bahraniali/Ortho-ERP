/**
 * «ارسال لینک پرداخت» over HTTP (decisions/0351, owner's decision 2026-11-15): the desk sends and cancels a patient's
 * payment link from «دفتر بیمار», and the patient opens /pay/<token> without signing in and pays through the clinic's
 * gateway. Rules live in domain/payments/payLinks.ts; this file only parses and answers.
 */
import type { Request, Response } from 'express';
import { config } from '../../config.js';
import { cancelPayLink, payLinkView, sendPayLink, startPayLinkPayment } from '../../domain/payments/payLinks.js';
import { away, back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { route } from '../routeTable.js';
import { body } from '../support.js';

/** What the desk is told once a link is out: how it went, or the address to hand over when nothing could be sent. */
const SENT_BY = { app: 'در برنامهٔ بیمار', auto: 'با بله یا پیامک', sms: 'با پیامک' } as const;

/**
 * POST /patients/:patient/pay-links `{ amount?, request_key? }` — send a link for the balance or part of it (rials).
 * 403 without `payments.record`, 404 another clinic's patient, 422 `amount` / `payment`. Audited; sends a message.
 */
export async function store(req: Request, res: Response) {
    const sent = await sendPayLink(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: sent.channel === 'none' ? `لینک پرداخت ساخته شد اما پیامی فرستاده نشد؛ آن را به بیمار بدهید: ${sent.link}` : `لینک پرداخت ${SENT_BY[sent.channel]} برای بیمار فرستاده شد.` });
    back(req, res);
}

/** POST /pay-links/:link/cancel — the link can no longer be paid. 404 another clinic's, 422 when already closed. Audited. */
export async function cancel(req: Request, res: Response) {
    await cancelPayLink(req.user(), idParam(req, 'link'));
    flash(req, { success: 'لینک پرداخت لغو شد.' });
    back(req, res);
}

/** GET /pay/:token — the patient's page: the amount and «پرداخت» while payable. 404 for a bad link; the first opening is audited. */
export async function show(req: Request, res: Response) {
    const token = String(req.params.token);
    await render(req, res, 'Portal/PayLink', { token, ...(await payLinkView(token)), outcome: typeof req.query.payment === 'string' ? req.query.payment : null });
}

/** POST /pay/:token/go — open the clinic's gateway; it brings the patient back to /pay/:token with `?payment=`. */
export async function pay(req: Request, res: Response) {
    away(req, res, await startPayLinkPayment(String(req.params.token), `${config.appUrl}${route('portal.pay.callback')}`));
}
