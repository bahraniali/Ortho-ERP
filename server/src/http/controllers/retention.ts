/**
 * «نگهدارنده» (decisions/0108): start a plan on the record, mark its checks, end it. Rules live in
 * domain/clinical/retention.ts.
 */
import type { Request, Response } from 'express';
import { endRetention, markCheck, startRetention } from '../../domain/clinical/retention.js';
import { ValidationError } from '../../lib/errors.js';
import { back, flash } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';

/** POST /patients/:patient/retention — open a plan (closes the open one). Audited. */
export async function start(req: Request, res: Response) {
    await startRetention(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'برنامهٔ نگهدارنده ثبت شد. بیمار پیش از هر کنترل فراخوانده می‌شود.' });
    back(req, res);
}

/** POST /retention/:retention_plan/checks — body { seq, status: done | skipped }. Audited. */
export async function check(req: Request, res: Response) {
    const b = body(req);
    if (b.status !== 'done' && b.status !== 'skipped') throw ValidationError.of('status', 'وضعیت کنترل معتبر نیست.');
    await markCheck(req.user(), idParam(req, 'retention_plan'), Number(b.seq), b.status);
    back(req, res);
}

/** POST /retention/:retention_plan/end — no more recalls. Audited. */
export async function end(req: Request, res: Response) {
    await endRetention(req.user(), idParam(req, 'retention_plan'));
    flash(req, { success: 'نگهدارنده پایان یافت.' });
    back(req, res);
}
