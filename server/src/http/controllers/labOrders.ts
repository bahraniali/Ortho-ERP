import type { Request, Response } from 'express';
import { labModuleOn } from '../../domain/app/modules.js';
import { labAccount } from '../../domain/lab/account.js';
import { deskActor } from '../../domain/lab/desk.js';
import { addDocuments, assertMayOrder, createOrder, listForClinic, ORDER_STATUS, refresh, submit } from '../../domain/lab/orders.js';
import { awaitingPlans, decidePlan, labFinance, orderPlans, payLabInvoice } from '../../domain/lab/work.js';
import { HttpError } from '../../lib/errors.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

/** Aligner orders at ORTHO Lab: clinician or owner only; 404 when the clinic has no lab module. */
async function gate(req: Request) {
    if (!(await labModuleOn(clinicOf(req)))) throw new HttpError(404);
    assertMayOrder(req.user());
}

export async function index(req: Request, res: Response) {
    await gate(req);
    const status = queryStr(req, 'status');
    await render(req, res, 'Lab/Orders', { orders: await listForClinic(clinicOf(req), status), status, statuses: ORDER_STATUS, awaiting: () => awaitingPlans(req.user()) });
}

export async function store(req: Request, res: Response) {
    await gate(req);
    const patientId = idParam(req, 'patient');
    await createOrder(req.user(), patientId, body(req));
    flash(req, { success: 'سفارش در لابراتوار ثبت شد.' });
    redirect(req, res, route('patients.show', patientId));
}

export async function documents(req: Request, res: Response) {
    await gate(req);
    await addDocuments(req.user(), idParam(req, 'order'), body(req));
    flash(req, { success: 'مدارک به سفارش اضافه شد.' });
    back(req, res);
}

export async function submitOrder(req: Request, res: Response) {
    await gate(req);
    await submit(req.user(), idParam(req, 'order'));
    flash(req, { success: 'سفارش برای لابراتوار ارسال شد.' });
    back(req, res);
}

export async function refreshOrder(req: Request, res: Response) {
    await gate(req);
    await refresh(req.user(), idParam(req, 'order'));
    flash(req, { success: 'وضعیت سفارش به‌روز شد.' });
    back(req, res);
}

/** GET /lab/orders/:order/plans.json — the order's treatment plans from the lab (decisions/0021). */
export async function plans(req: Request, res: Response) {
    await gate(req);
    res.json(await orderPlans(req.user(), idParam(req, 'order')));
}

/** POST /lab/orders/:order/plans/:plan/decision — approve, ask, ask for changes or reject; 422 without a reason unless approving. */
export async function decide(req: Request, res: Response) {
    await gate(req);
    const decision = String(body(req).decision ?? '');
    await decidePlan(req.user(), idParam(req, 'order'), idParam(req, 'plan'), body(req));
    const done: Record<string, string> = { approve: 'طرح درمان تأیید شد.', question: 'سؤال شما برای لابراتوار فرستاده شد.', revision: 'درخواست اصلاح طرح ثبت شد.', reject: 'رد طرح ثبت شد.' };
    flash(req, { success: done[decision] ?? 'ثبت شد.' });
    back(req, res);
}

/** GET /lab/finance — the doctor's lab invoices, payments and credit. */
export async function finance(req: Request, res: Response) {
    await gate(req);
    // The lab's card details for «کارت‌به‌کارت» (decisions/0034); a hiccup there must not hide the invoices.
    const card = (await labAccount(await deskActor(req)).catch(() => null))?.card ?? null;
    await render(req, res, 'Lab/Finance', { finance: await labFinance(req.user()), card });
}

/** GET /patients/:patient/lab-invoices.json — one patient's lab invoices for the patient page. */
export async function patientInvoices(req: Request, res: Response) {
    await gate(req);
    res.json(await labFinance(req.user(), idParam(req, 'patient')));
}

/**
 * POST /lab/invoices/:invoice/pay — leave for the lab's gateway (Inertia: 409 with
 * X-Inertia-Location); without online payment, the lab's card-transfer details as a message.
 */
export async function pay(req: Request, res: Response) {
    await gate(req);
    const r = await payLabInvoice(req.user(), idParam(req, 'invoice'));
    if (r.url) {
        if (req.get('X-Inertia')) return void res.status(409).set('X-Inertia-Location', r.url).end();
        return void res.redirect(303, r.url);
    }
    const card = r.card ?? {};
    const to = [card.card_number, card.card_holder, card.bank].filter(Boolean).join('، ');
    flash(req, { error: `پرداخت اینترنتی لابراتوار فعال نیست. لطفاً مبلغ را کارت‌به‌کارت کنید${to ? `: ${to}` : ''}.` });
    back(req, res);
}

/** GET /lab/finance/return — the lab's gateway sends the doctor back with `?status=paid|failed`; only a message. */
export async function financeReturn(req: Request, res: Response) {
    flash(req, req.query.status === 'paid' ? { success: 'پرداخت صورت‌حساب لابراتوار ثبت شد.' } : { error: 'پرداخت انجام نشد. اگر مبلغی کم شده، تا ۷۲ ساعت به حسابتان برمی‌گردد.' });
    redirect(req, res, route('lab.finance'));
}
