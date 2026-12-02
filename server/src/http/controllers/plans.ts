/**
 * «طرح درمان» (decisions/0298): the patient's treatment plan page, its save and its start, and Settings → «بسته‌های
 * آماده». Parses and answers only; the rules live in domain/treatments/plans.ts, planStart.ts and planTemplates.ts.
 */
import type { Request, Response } from 'express';
import { planPage, previewPlan, savePlan } from '../../domain/treatments/plans.js';
import { startTreatmentPlan } from '../../domain/treatments/planStart.js';
import { ROW_STATE_LABELS, setRowState, type RowState } from '../../domain/treatments/fileRows.js';
import { planTemplatesPage, savePlanTemplate } from '../../domain/treatments/planTemplates.js';
import { approveFileDiscount } from '../../domain/treatments/fileDiscount.js';
import { proposalPage, proposalProps, proposePlan } from '../../domain/treatments/proposals.js';
import { unsignedPart } from '../../domain/treatments/fileContract.js';
import { sendFile } from './portal.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryInt } from '../support.js';

/**
 * GET /patients/:patient/plan[?plan=<bundle>]: the open plan (or one named), its rows, money and what may be done; its
 * proposal, the ready payment options and the contract part still to sign (decisions/0306). Reads only.
 */
export async function show(req: Request, res: Response) {
    const page = await planPage(req.user(), idParam(req, 'patient'), queryInt(req, 'plan') || null);
    const bundleId = page.plan?.id ?? null;
    const money = await proposalProps(clinicOf(req), bundleId, page.activation.payable);
    await render(req, res, 'Plans/Show', { ...page, ...money, contract_due: bundleId ? await unsignedPart(bundleId) : null });
}

/**
 * POST /plans/:bundle/propose: «ارائهٔ طرح», the priced page of the file's open rows with its validity, kept in the
 * documents and, with `send`, its link by SMS (decisions/0306). Side effects: proposals.ts `proposePlan`; audited
 * `plan.proposed`.
 */
export async function propose(req: Request, res: Response) {
    const r = await proposePlan(req.user(), idParam(req, 'bundle'), body(req));
    flash(req, { success: r.queued ? 'طرح درمان ارائه شد و لینکش برای بیمار پیامک شد.' : 'طرح درمان ارائه شد؛ برگه در مدارک بیمار است.' });
    back(req, res);
}

/** GET /tp/:token: the page of a proposal, opened from its link; the signed link is the permission. Audited `document.viewed`. */
export async function proposalShow(req: Request, res: Response) {
    sendFile(res, await proposalPage(String(req.params.token)));
}

/** PUT /patients/:patient/plan: the rows not started yet and the package discount. Audited `plan.saved`. */
export async function update(req: Request, res: Response) {
    const patientId = idParam(req, 'patient');
    const bundleId = await savePlan(req.user(), patientId, body(req));
    flash(req, { success: 'پروندهٔ درمان ذخیره شد.' });
    redirect(req, res, `${route('plans.show', patientId)}?plan=${bundleId}`);
}

/**
 * POST /patients/:patient/plan/preview (JSON): the rows being written priced and ordered with the insurer's share or
 * its reason, and the totals, before the plan is saved (decisions/0304). Writes nothing.
 */
export async function preview(req: Request, res: Response) {
    res.json(await previewPlan(req.user(), idParam(req, 'patient'), body(req)));
}

/**
 * POST /plans/:bundle/rows/:row/state: «پذیرفت / بعداً / رد / برگشت به پیشنهاد» on one row of the file (decisions/0305).
 * Side effects: the row's state, a follow-up task for «بعداً» (fileRows.ts); audited `plan.row_state`.
 */
export async function rowState(req: Request, res: Response) {
    const b = body(req);
    await setRowState(req.user(), idParam(req, 'bundle'), idParam(req, 'row'), b);
    flash(req, { success: `وضعیت ردیف: ${ROW_STATE_LABELS[b.state as RowState] ?? ''}` });
    back(req, res);
}

/**
 * POST /plans/:bundle/start: «شروع» of the file, the chosen (else accepted, else proposed) rows in one transaction
 * with one instalment plan. Side effects: treatments, money, processes (planStart.ts); audited `plan.started`.
 */
export async function start(req: Request, res: Response) {
    const b = body(req);
    await startTreatmentPlan(req.user(), idParam(req, 'bundle'), b);
    flash(req, { success: b.plan ? 'درمان‌های پذیرفته شروع شد؛ برنامهٔ اقساط در «مالی» ثبت شد.' : 'درمان‌های پذیرفته شروع شد.' });
    back(req, res);
}

/**
 * POST /plans/:bundle/discount/approve: approve the file's package discount that waits for a higher cap
 * (decisions/0307, fileDiscount.ts). Audited `plan.discount_approved`.
 */
export async function approveDiscount(req: Request, res: Response) {
    await approveFileDiscount(req.user(), idParam(req, 'bundle'));
    flash(req, { success: 'تخفیف پرونده تأیید شد.' });
    back(req, res);
}

/** GET /settings/plan-templates: «بسته‌های آماده», the clinic's treatments to pick and the ideas it has treatments for. Reads only. */
export async function templates(req: Request, res: Response) {
    await render(req, res, 'Settings/PlanTemplates', await planTemplatesPage(clinicOf(req)));
}

/** POST /settings/plan-templates and PUT /settings/plan-templates/:template: add or change one. Audited `plan_template.saved`. */
export async function templateSave(req: Request, res: Response) {
    const id = req.params.template ? idParam(req, 'template') : null;
    await savePlanTemplate(req.user(), id, body(req));
    flash(req, { success: 'بستهٔ آماده ذخیره شد.' });
    back(req, res);
}
