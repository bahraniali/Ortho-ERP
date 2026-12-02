import type { Request, Response } from 'express';
import { COMPLETENESS_DAYS, doctorCompleteness } from '../../domain/completion/completeness.js';
import { exceptionQueue } from '../../domain/completion/exceptions.js';
import { GAP_TYPES, markGap, myGaps } from '../../domain/completion/gaps.js';
import { dayReport, recordVisit, recordVisits, visitCards } from '../../domain/completion/visitWizard.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, queryStr } from '../support.js';

/**
 * «تکمیل پرونده» (phase 5, decisions/0082): the gaps each person owns and their answers. Open to every
 * staff member in the route table: domain/completion/gaps.ts gives each person only the gaps their
 * permissions and their own patients let them fill.
 */

/** GET /completion: this person's open gaps with a count per rule, and the doctors' completeness they may see. */
export async function index(req: Request, res: Response) {
    const [{ gaps, counts }, doctors] = await Promise.all([myGaps(req.user()), doctorCompleteness(req.user())]);
    await render(req, res, 'Completion', { gaps, counts, types: GAP_TYPES, doctors, doctor_days: COMPLETENESS_DAYS });
}

/** POST /completion/marks: «مورد ندارد» or «بعداً» on one gap. Audited `completion.marked`. */
export async function mark(req: Request, res: Response) {
    await markGap(req.user(), body(req));
    flash(req, { success: 'ثبت شد.' });
    back(req, res);
}

/** GET /completion/visits[?day&staff_id]: the wizard's cards for unrecorded visits and the day report. */
export async function visits(req: Request, res: Response) {
    const user = req.user();
    const filter = { day: queryStr(req, 'day') || undefined, staff_id: queryStr(req, 'staff_id') || undefined };
    const { cards, total, doctors } = await visitCards(user, filter);
    await render(req, res, 'Completion/Visits', { cards, total, doctors, report: await dayReport(user), filter });
}

/** POST /completion/visits/:visit/record: write one card late, as a draft for the doctor's signature. */
export async function recordOne(req: Request, res: Response) {
    await recordVisit(req.user(), idParam(req, 'visit'), body(req));
    flash(req, { success: 'ثبت شد؛ برای امضای پزشک در «جلسهٔ امضانشده» می‌ماند.' });
    back(req, res);
}

/** POST /completion/visits/batch: the same way of writing for several cards; those that cannot be written are named. */
export async function recordMany(req: Request, res: Response) {
    const r = await recordVisits(req.user(), body(req));
    const fa = (n: number) => n.toLocaleString('fa-IR');
    flash(req, r.skipped.length ? { error: `${fa(r.written)} ویزیت ثبت شد؛ ${fa(r.skipped.length)} ویزیت ماند: ${r.skipped[0].reason}` } : { success: `${fa(r.written)} ویزیت ثبت شد.` });
    back(req, res);
}

/** GET /exceptions: «صندوق استثناها», the sources this person's permissions open that have something in them. */
export async function exceptions(req: Request, res: Response) {
    await render(req, res, 'Exceptions', { sources: await exceptionQueue(req.user()) });
}
