/**
 * «حقوق و دستمزد» (decisions/0337): the month's payslips for finance (`payments.adjust`), contracts, advances and
 * loans, the printed payslip, the legal rates in settings, and each colleague's own final payslips.
 * Rules live in domain/payroll. Never: show one colleague's pay to another without `payments.adjust`, or a draft to
 * the colleague it belongs to.
 */
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { attendanceOn } from '../../domain/attendance/settings.js';
import { monthOf } from '../../domain/attendance/report.js';
import { computeMonth, giveAdvance, moveSlip, PAYROLL_METHODS, PAYSLIP_STATES, payrollBoard, payrollRates, payslip, saveContract, savePayrollRates, voidAdvance } from '../../domain/payroll/payroll.js';
import { HttpError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

/** The month asked for (`?month=1405-08`), else this one. */
const monthParam = (req: Request) => (/^\d{4}-\d{2}$/.test(queryStr(req, 'month')) ? queryStr(req, 'month') : monthOf(localDate()));

/** GET /payroll — the month's colleagues, contracts, payslips and open advances. */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const month = monthParam(req);
    await render(req, res, 'Payroll/Index', { month, board: await payrollBoard(clinicId, month), attendance: await attendanceOn(clinicId), methods: PAYROLL_METHODS, states: PAYSLIP_STATES, today: localDate() });
}

/** POST /payroll/compute — compute the month's drafts. Errors: 422. Audited. */
export async function compute(req: Request, res: Response) {
    const n = await computeMonth(req.user(), body(req));
    flash(req, { success: n ? `${n.toLocaleString('fa-IR')} فیش حساب شد.` : 'فیشی برای حساب کردن نبود؛ قرارداد همکاران را بنویسید.' });
    back(req, res);
}

/** PUT /payroll/contracts — save a colleague's contract. Errors: 404, 422. Audited. */
export async function contract(req: Request, res: Response) {
    await saveContract(req.user(), body(req));
    flash(req, { success: 'قرارداد ذخیره شد.' });
    back(req, res);
}

/** POST /payroll/advances — record an advance or a loan. Errors: 404, 422. Audited. */
export async function advance(req: Request, res: Response) {
    await giveAdvance(req.user(), body(req));
    flash(req, { success: 'ثبت شد.' });
    back(req, res);
}

/** POST /payroll/advances/:payroll_advance/void — void a mistaken advance. Errors: 404, 422. Audited. */
export async function advanceVoid(req: Request, res: Response) {
    await voidAdvance(req.user(), idParam(req, 'payroll_advance'));
    flash(req, { success: 'باطل شد.' });
    back(req, res);
}

/** GET /payroll/payslips/:payslip — one payslip to check and print. Errors: 404. */
export async function show(req: Request, res: Response) {
    await render(req, res, 'Payroll/Slip', { slip: await payslip(clinicOf(req), idParam(req, 'payslip')), methods: PAYROLL_METHODS, states: PAYSLIP_STATES, manage: true });
}

/** POST /payroll/payslips/:payslip/move — final, back to draft, or paid. Errors: 404, 422. Audited. */
export async function move(req: Request, res: Response) {
    await moveSlip(req.user(), idParam(req, 'payslip'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** GET /payroll/mine — the colleague's own final and paid payslips. */
export async function mine(req: Request, res: Response) {
    const m = req.user().clinic!;
    const slips = await db().selectFrom('payslips').select(['id', 'month', 'status', 'net']).where('clinic_id', '=', m.clinicId).where('staff_id', '=', m.staffId).where('status', '!=', 'draft').orderBy('month', 'desc').limit(36).execute();
    await render(req, res, 'Payroll/Mine', { slips: slips.map((s) => ({ ...s, net: Number(s.net) })), states: PAYSLIP_STATES });
}

/** GET /payroll/mine/:payslip — one of the colleague's own payslips to print. Errors: 404 another's or a draft. */
export async function mineShow(req: Request, res: Response) {
    const m = req.user().clinic!;
    const slip = await payslip(m.clinicId, idParam(req, 'payslip'));
    if (slip.staff_id !== m.staffId || slip.status === 'draft') throw new HttpError(404);
    await render(req, res, 'Payroll/Slip', { slip, methods: PAYROLL_METHODS, states: PAYSLIP_STATES, manage: false });
}

/** GET /settings/payroll — the year's legal rates. */
export async function settings(req: Request, res: Response) {
    await render(req, res, 'Settings/Payroll', { rates: await payrollRates(clinicOf(req)) });
}

/** PUT /settings/payroll — save the rates. Errors: 422. Audited. */
export async function saveSettings(req: Request, res: Response) {
    await savePayrollRates(req.user(), body(req));
    flash(req, { success: 'نرخ‌های حقوق ذخیره شد.' });
    back(req, res);
}
