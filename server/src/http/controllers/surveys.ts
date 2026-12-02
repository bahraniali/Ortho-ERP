/**
 * «نظرسنجی» and «معرفی دوستان» (decisions/0112): the patient's survey page (/s/<token>), the friend's
 * form (/i/<token>), both without sign-in, and the clinic's report. Rules live in
 * domain/crm/surveys.ts. Never show a patient's answers on a public page.
 */
import type { Request, Response } from 'express';
import { answerSurvey, referFriend, referralView, surveyReport, surveyView } from '../../domain/crm/surveys.js';
import { flash, redirect, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

const tokenOf = (req: Request) => String(req.params.token);

/** GET /s/:token — the survey, or thanks and (after a good score) the referral link. 404 for a bad link. */
export async function show(req: Request, res: Response) {
    await render(req, res, 'Portal/Survey', { token: tokenOf(req), ...(await surveyView(tokenOf(req))) });
}

/** POST /s/:token — { score 1–5, comment? }, once. Audited; a low score tells the owner. */
export async function answer(req: Request, res: Response) {
    await answerSurvey(tokenOf(req), body(req));
    redirect(req, res, `/s/${tokenOf(req)}`);
}

/** GET /i/:token — the friend's form: the clinic and the referring patient's first name only. */
export async function referral(req: Request, res: Response) {
    await render(req, res, 'Portal/Referral', { token: tokenOf(req), ...(await referralView(tokenOf(req))) });
}

/** POST /i/:token — { name, mobile, interest? }: a lead in «متقاضیان» with source «معرفی». */
export async function refer(req: Request, res: Response) {
    await referFriend(tokenOf(req), body(req));
    flash(req, { success: 'ممنون! مطب به‌زودی با شما تماس می‌گیرد.' });
    redirect(req, res, `/i/${tokenOf(req)}`);
}

/** GET /surveys — the last 90 days: average, answers with comments, and friends referred. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Surveys/Index', await surveyReport(clinicOf(req)));
}
