import type { Request, Response } from 'express';
import { ACCOUNT_KEYS, FORMATS, accountingCodes, accountingExport, saveAccountingCodes } from '../../domain/payments/accountingExport.js';
import { closeTill, recentClosures, tillDay } from '../../domain/payments/till.js';
import { isIsoDate, localDate } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf, queryStr } from '../support.js';

/**
 * «صندوق و حسابداری» (phase 4.7, decisions/0079): the day's till and its closing, and the export of
 * the patient ledger for the accountant. Rules live in domain/payments/till.ts and
 * accountingExport.ts; the export and its codes need `payments.adjust` (finance), the till
 * `payments.record` (routes.ts).
 */

/** GET /payments/till[?day=]: the till of a day (today by default), the last closings, and the export's settings for finance. */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const day = queryStr(req, 'day');
    const finance = req.user().can('payments.adjust');
    await render(req, res, 'Payments/Till', {
        till: await tillDay(clinicId, day && isIsoDate(day) ? day : localDate()),
        history: await recentClosures(clinicId),
        accounting: finance ? { codes: await accountingCodes(clinicId), accounts: ACCOUNT_KEYS, formats: Object.fromEntries(Object.entries(FORMATS).map(([k, f]) => [k, f.label])) } : null,
    });
}

/** POST /payments/till: close a day with the cash counted. Audited `till.closed`. */
export async function close(req: Request, res: Response) {
    await closeTill(req.user(), body(req));
    flash(req, { success: 'صندوق بسته شد.' });
    back(req, res);
}

/** PUT /payments/accounting-codes: the clinic's account codes for the export. Audited. */
export async function saveCodes(req: Request, res: Response) {
    await saveAccountingCodes(req.user(), body(req));
    flash(req, { success: 'کدهای حساب ذخیره شد.' });
    back(req, res);
}

/** GET /payments/export?format=&from=&to=: the CSV for Sepidar or Hesabfa. Audited `accounting.exported`. */
export async function exportFile(req: Request, res: Response) {
    const f = await accountingExport(req.user(), { format: queryStr(req, 'format'), from: queryStr(req, 'from'), to: queryStr(req, 'to') });
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'no-store' }).send(f.body);
}
