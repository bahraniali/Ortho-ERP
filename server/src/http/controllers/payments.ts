/**
 * The finance page and payment actions: card transfers to check, receipts, payment plans and instalments, the
 * ledger and advances. The rules and the money live in domain/payments; this file parses and renders.
 */
import { confirmExtraCharge, dismissExtraCharge } from '../../domain/payments/extraCharges.js';
import type { Request, Response } from 'express';
import { financeOverview, reviewCardPayment } from '../../domain/payments/payments.js';
import { payInstallment, payPlan, receiveAdvance, receivePayment, recordPayment } from '../../domain/payments/receive.js';
import { advanceReceipt } from '../../domain/payments/advances.js';
import { dismissReceipt, pendingReceipts, recordReceipt } from '../../domain/payments/receipts.js';
import { adjustLedger, reverseEntry } from '../../domain/payments/ledger.js';
import { cancelPlan, createPlan, overdueInstallments } from '../../domain/payments/plans.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, boolean, clinicOf } from '../support.js';

/** Finance: card transfers to check, receipts waiting to be recorded, visits waiting for payment, overdue installments, payments taken at the desk. */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [overview, overdue] = await Promise.all([financeOverview(clinicId), overdueInstallments(clinicId)]);
    await render(req, res, 'Payments', {
        ...overview,
        overdue,
        // Receipts become money only through «ثبت دریافت», so only who records payments sees them (decisions/0075).
        receipts: req.user().can('payments.record') ? await pendingReceipts(clinicId) : [],
        can_review: req.user().can('payments.review'),
    });
}

export async function review(req: Request, res: Response) {
    const b = body(req);
    const approve = boolean(b.approve);
    await reviewCardPayment(req.user(), idParam(req, 'payment'), approve, (b.note as string | null) ?? null);
    flash(req, { success: approve ? 'واریز تأیید شد.' : 'واریز رد شد و مهلت تازه به بیمار داده شد.' });
    back(req, res);
}

export async function record(req: Request, res: Response) {
    await recordPayment(req.user(), idParam(req, 'appointment'), body(req));
    flash(req, { success: 'پرداخت ثبت شد.' });
    back(req, res);
}

/** POST /patients/:patient/plans — agree an installment plan (decisions/0024). 422 for bad amounts. Audited. */
export async function planStore(req: Request, res: Response) {
    await createPlan(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'برنامهٔ اقساط ثبت شد.' });
    back(req, res);
}

/** POST /installments/:installment/payments — money taken for one installment. 422 above what is left. Audited. */
export async function installmentPay(req: Request, res: Response) {
    await payInstallment(req.user(), idParam(req, 'installment'), body(req));
    flash(req, { success: 'پرداخت قسط ثبت شد.' });
    back(req, res);
}

/** POST /plans/:plan/payments — one sum for several installments, or all, oldest first (decisions/0077). 422 above what is left. Audited per installment. */
export async function planPay(req: Request, res: Response) {
    await payPlan(req.user(), idParam(req, 'plan'), body(req));
    flash(req, { success: 'پرداخت اقساط ثبت شد.' });
    back(req, res);
}

/** POST /plans/:plan/cancel — stop a plan with a reason; payments made stay. Audited. */
export async function planCancel(req: Request, res: Response) {
    await cancelPlan(req.user(), idParam(req, 'plan'), body(req));
    flash(req, { success: 'برنامهٔ اقساط لغو شد.' });
    back(req, res);
}

/** POST /patients/:patient/ledger — finance writes a charge, discount, forgiveness, refund or penalty with a reason (decisions/0073). Audited. */
export async function ledgerStore(req: Request, res: Response) {
    await adjustLedger(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'ردیف در دفتر بیمار ثبت شد.' });
    back(req, res);
}

/** POST /ledger/:ledger/reverse — undo a row written by mistake with a reversal row (never a payment). Audited. */
export async function ledgerReverse(req: Request, res: Response) {
    await reverseEntry(req.user(), idParam(req, 'ledger'), body(req));
    flash(req, { success: 'ردیف برگشت خورد.' });
    back(req, res);
}

/** POST /extra-charges/:extra_charge/confirm — put a drafted extra on the patient's account, as drafted or changed with a reason (decisions/0185). Audited. */
export async function extraConfirm(req: Request, res: Response) {
    const posted = await confirmExtraCharge(req.user(), idParam(req, 'extra_charge'), body(req));
    flash(req, { success: posted ? 'هزینه در حساب بیمار ثبت شد.' : 'هزینه رد شد.' });
    back(req, res);
}

/** POST /extra-charges/:extra_charge/dismiss — dismiss a drafted extra with a reason; its uses stay counted (decisions/0185). Audited. */
export async function extraDismiss(req: Request, res: Response) {
    await dismissExtraCharge(req.user(), idParam(req, 'extra_charge'), body(req));
    flash(req, { success: 'هزینه رد شد.' });
    back(req, res);
}

/** POST /patients/:patient/receive — «ثبت دریافت»: cash, card reader or card transfer for a visit, an installment or the account (decisions/0074). Audited. */
export async function receive(req: Request, res: Response) {
    await receivePayment(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'دریافت ثبت شد.' });
    back(req, res);
}

/**
 * POST /patients/:patient/advances — «پیش‌دریافت درمان» (decisions/0172): money for a treatment not yet
 * started, with the patient's consent; opens its printable receipt. Audited.
 */
export async function advanceStore(req: Request, res: Response) {
    const id = await receiveAdvance(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'پیش‌دریافت ثبت شد.' });
    redirect(req, res, route('advances.receipt', id));
}

/** GET /payments/:payment/advance-receipt — the advance's receipt with its consent, to print and sign. */
export async function advanceReceiptShow(req: Request, res: Response) {
    await render(req, res, 'Payments/AdvanceReceipt', { receipt: await advanceReceipt(clinicOf(req), idParam(req, 'payment')) });
}

/** POST /documents/:document/receipt — record the payment a waiting receipt shows (decisions/0075). Audited. */
export async function receiptRecord(req: Request, res: Response) {
    await recordReceipt(req.user(), idParam(req, 'document'), body(req));
    flash(req, { success: 'دریافت ثبت شد و رسید به آن پیوست شد.' });
    back(req, res);
}

/** POST /documents/:document/receipt/dismiss — set a receipt aside with a reason; the document stays. Audited. */
export async function receiptDismiss(req: Request, res: Response) {
    await dismissReceipt(req.user(), idParam(req, 'document'), body(req));
    flash(req, { success: 'رسید کنار گذاشته شد.' });
    back(req, res);
}
