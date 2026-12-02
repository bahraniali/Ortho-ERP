/**
 * «مشاورهٔ این درمان» over HTTP (decisions/0308): a treatment's consultation settings, what the booking form shows
 * for a consultation (fee, deposit, missing documents) and the public deposit link /d/<token>. Rules live in
 * domain/crm/consultation.ts and domain/payments/consultDeposit.ts; this file only parses and answers.
 */
import type { Request, Response } from 'express';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { consultQuote, saveConsultation } from '../../domain/crm/consultation.js';
import { depositOffer, depositView, startDepositPayment } from '../../domain/payments/consultDeposit.js';
import { policy } from '../../domain/policies/policies.js';
import { away, back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { route } from '../routeTable.js';
import { body, clinicOf, queryInt } from '../support.js';

/**
 * GET /appointments/consultation.json?patient=&type= — for the booking form: whether this visit is a consultation,
 * its fee, the documents still missing and the rule at booking, and the deposit the clinic asks for with what this
 * person may choose. 404 for another clinic's visit type. No side effects.
 */
export async function quote(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const q = await consultQuote(db(), clinicId, queryInt(req, 'patient'), queryInt(req, 'type'));
    const offer = await depositOffer(clinicId, q);
    const documentsMode = q.consultation ? await policy(clinicId, 'consult.documents_booking') : 'off';
    res.json({
        consultation: q.consultation,
        fee: q.fee,
        missing: documentsMode === 'off' ? [] : q.missing,
        documents_mode: documentsMode,
        deposit: { ...offer, now: req.user().can('payments.record') },
    });
}

/** PUT /services/:service/consultation — save a treatment's consultation, or `{reset: true}` for the clinic's defaults. Audited. */
export async function save(req: Request, res: Response) {
    const b = body(req);
    await saveConsultation(req.user(), idParam(req, 'service'), b.reset ? null : b);
    flash(req, { success: 'مشاورهٔ این درمان ذخیره شد.' });
    back(req, res);
}

/** GET /d/:token — the deposit link's page: the visit and what is still due, with «پرداخت» while payable. 404 for a bad link. */
export async function depositShow(req: Request, res: Response) {
    const token = String(req.params.token);
    await render(req, res, 'Portal/Deposit', { token, ...(await depositView(token)), outcome: typeof req.query.payment === 'string' ? req.query.payment : null });
}

/** POST /d/:token/pay — open the clinic's gateway for what is due; it brings the patient back to /d/:token. */
export async function depositPay(req: Request, res: Response) {
    away(req, res, await startDepositPayment(String(req.params.token), `${config.appUrl}${route('portal.pay.callback')}`));
}
