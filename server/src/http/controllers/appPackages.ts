/** The patient app's packages page: the lab's offer, buying capacity for more app patients, and the payment's return. */
import type { Request, Response } from 'express';
import { config } from '../../config.js';
import { labErrorMessage } from '../../domain/app/errors.js';
import { settingsActor } from '../../domain/app/settingsActor.js';
import { lab } from '../../domain/lab/client.js';
import { ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { route } from '../routeTable.js';
import { back, flash, redirect, render } from '../inertia.js';
import { body, queryStr } from '../support.js';

export interface Offer {
    min_quantity: number;
    max_quantity: number;
    presets: number[];
    months: number[];
    tiers: Array<{ up_to: number | null; unit_price: number }>;
    currency: string;
}

interface Mine {
    active: Array<{ id: number; quantity: number; used: number; starts_on: string; expires_on: string }>;
    capacity: { total: number; used: number; free_aligner: number };
}

interface BuyResult {
    invoice_id: number;
    amount: number;
    payment_url?: string;
    card_transfer?: Record<string, unknown>;
}

/** Capacity for N active app patients, bought from the lab's offer; payment happens on the lab's gateway. */
export async function index(req: Request, res: Response) {
    const l = lab(await settingsActor(req.user()));
    let offer: Offer | null = null;
    let mine: Mine | null = null;
    let error: string | null = null;
    try {
        [offer, mine] = await Promise.all([l.get<Offer>('/packages/offer'), l.get<Mine>('/packages/mine')]);
    } catch (e) {
        error = labErrorMessage(e);
    }
    const pending = req.session.pendingCardTransfer ?? null;
    delete req.session.pendingCardTransfer;
    await render(req, res, 'App/Packages', { offer, mine, lab_error: error, card_transfer: pending });
}

const buySchema = z.object({ quantity: z.coerce.number().int().min(1).max(100_000), months: z.coerce.number().int().min(1).max(60) });

export async function buy(req: Request, res: Response) {
    const b = parse(buySchema, body(req));
    const l = lab(await settingsActor(req.user()));
    let result: BuyResult;
    try {
        result = await l.post<BuyResult>('/packages/buy', { quantity: b.quantity, months: b.months, callback_url: `${config.appUrl}${route('app.packages.return')}` });
    } catch (e) {
        throw new ValidationError({ quantity: labErrorMessage(e) });
    }
    if (result.payment_url) return redirect(req, res, result.payment_url);
    // Online payment is off at the lab: show the card-transfer details on the page.
    req.session.pendingCardTransfer = { invoice_id: result.invoice_id, amount: result.amount, ...(result.card_transfer ?? {}) };
    flash(req, { success: 'سفارش ثبت شد؛ مبلغ را کارت‌به‌کارت کنید.' });
    back(req, res);
}

/** The lab's gateway brings the doctor back here: `?invoice=&status=`. */
export async function paymentReturn(req: Request, res: Response) {
    const status = queryStr(req, 'status');
    const invoice = queryStr(req, 'invoice').replace(/\D/g, '');
    if (status === 'paid' || status === 'ok' || status === 'success') flash(req, { success: `پرداخت بسته انجام شد${invoice ? ` (صورت‌حساب ${invoice})` : ''}. ظرفیت جدید فعال است.` });
    else if (status === 'cancelled' || status === 'canceled') flash(req, { error: 'پرداخت لغو شد.' });
    else flash(req, { error: 'پرداخت ناموفق بود. اگر مبلغی کسر شده، تا ۷۲ ساعت بازمی‌گردد.' });
    redirect(req, res, route('app.packages'));
}
