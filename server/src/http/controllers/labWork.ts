/**
 * «کار لابراتوار» (decisions/0203): the dental labs' work, on the lab board «لابراتوار» (decisions/0293, beside
 * ORTHO Lab's orders), on the patient page and as a printable order slip, the labs' accounts, and the labs with
 * their price lists in settings. Routes need `labwork.manage` (the board also `labwork.pay`, accounts and payments
 * `labwork.pay`, the settings `settings.manage`); every rule lives in domain/labwork.
 */
import { libraryUse } from '../../domain/services/links.js';
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { BOARD_FILTERS, boardHasOrthoLab, boardLabs, boardRows, boardSummary, isBoardFilter, parseBoardLab, type BoardFilter } from '../../domain/labwork/board.js';
import { createJob, jobDetail, moveJob, planJob } from '../../domain/labwork/jobs.js';
import { labAccounts, labStatement, payLab } from '../../domain/labwork/accounts.js';
import { attachInvoiceFile, invoiceableJobs, invoiceFile, labInvoices, overdueInvoices, recordInvoice } from '../../domain/labwork/invoices.js';
import { clinicLabs, saveLab, saveLabPrice } from '../../domain/labwork/labs.js';
import { JAWS } from '../../domain/clinical/catalogue.js';
import { jobOrder, jobPage, openOrderByLink, saveJobOrder, signJobOrder, smsOrderLink } from '../../domain/labwork/jobOrders.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';
import { sendFile } from './portal.js';

/** The old «کار لابراتوار» filters still in links people kept: at the lab and delivered. */
const OLD_FILTERS: Record<string, BoardFilter> = { out: 'sent', done: 'delivered' };

/**
 * GET /lab-work[?filter&lab]: «لابراتوار», the one lab board (decisions/0293): the dental labs' jobs and ORTHO Lab's
 * orders by stage (open by default) and lab (`ortho`, a dental lab's id, else all), with the counts on top; what is
 * owed to the labs only for `labwork.pay`.
 */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const asked = queryStr(req, 'filter') ?? '';
    const filter: BoardFilter = isBoardFilter(asked) ? asked : (OLD_FILTERS[asked] ?? 'open');
    const lab = parseBoardLab(queryStr(req, 'lab'));
    const orthoLab = await boardHasOrthoLab(clinicId);
    await render(req, res, 'LabWork/Index', {
        rows: await boardRows(clinicId, filter, lab, orthoLab),
        summary: await boardSummary(req.user()),
        filters: BOARD_FILTERS,
        filter,
        labs: await boardLabs(clinicId, orthoLab),
        lab: String(lab),
        orthoLab,
    });
}

/**
 * GET /lab-work/accounts[?lab]: every lab's balance and the overdue invoices; with `lab`, that lab's
 * statement, invoices and the jobs waiting for an invoice (decisions/0292).
 */
export async function accounts(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const lab = Number(queryStr(req, 'lab')) || null;
    const [statement, invoices, invoiceable] = lab ? await Promise.all([labStatement(clinicId, lab), labInvoices(clinicId, lab), invoiceableJobs(clinicId, lab)]) : [[], [], []];
    await render(req, res, 'LabWork/Accounts', { accounts: await labAccounts(clinicId), lab, statement, invoices, invoiceable, overdue: await overdueInvoices(clinicId) });
}

/** POST /lab-work/accounts/:dental_lab/invoices (JSON): record a lab's invoice; answers its id for the file upload. Audited `lab_invoice.recorded`. */
export async function invoiceStore(req: Request, res: Response) {
    res.json({ id: await recordInvoice(req.user(), idParam(req, 'dental_lab'), body(req)) });
}

/** POST /lab-work/invoices/:lab_invoice/file (raw body): the invoice's photo or PDF, sealed. Audited `lab_invoice.file`. */
export async function invoiceUpload(req: Request, res: Response) {
    await attachInvoiceFile(req.user(), idParam(req, 'lab_invoice'), req.body);
    res.json({ ok: true });
}

/** GET /lab-work/invoices/:lab_invoice/file: the invoice's photo or PDF, never cached. */
export async function invoiceShow(req: Request, res: Response) {
    sendFile(res, await invoiceFile(clinicOf(req), idParam(req, 'lab_invoice')));
}

/** POST /lab-work/accounts/:dental_lab/payments: a payment to a lab. Audited `lab.paid`. */
export async function pay(req: Request, res: Response) {
    await payLab(req.user(), idParam(req, 'dental_lab'), body(req));
    flash(req, { success: 'پرداخت به لابراتوار ثبت شد.' });
    back(req, res);
}

/**
 * GET /lab-work/:lab_job: one job with its steps and its doctor's order (decisions/0291); where the slip's QR
 * lands. `can_sign`: this user is a doctor who may sign the order.
 */
export async function show(req: Request, res: Response) {
    const id = idParam(req, 'lab_job');
    const user = req.user();
    await render(req, res, 'LabWork/Show', { ...(await jobDetail(clinicOf(req), id)), order: await jobOrder(clinicOf(req), id), jaws: JAWS, can_sign: user.can('clinical.sign') && !!user.clinic?.isClinician });
}

/** PUT /lab-work/:lab_job/order: keep the draft order's values. Audited `lab_order.saved`. */
export async function orderUpdate(req: Request, res: Response) {
    await saveJobOrder(req.user(), idParam(req, 'lab_job'), body(req));
    flash(req, { success: 'دستور ذخیره شد؛ هنوز پزشک امضا نکرده است.' });
    back(req, res);
}

/** POST /lab-work/:lab_job/order/sign: the doctor signs the order; its copy joins «مدارک». Audited `lab_order.signed`. */
export async function orderSign(req: Request, res: Response) {
    await signJobOrder(req.user(), idParam(req, 'lab_job'), body(req));
    flash(req, { success: 'دستور امضا شد و نسخهٔ ثابت آن در مدارک بیمار ماند. حالا چاپ کنید یا پیوند را برای لابراتوار بفرستید.' });
    back(req, res);
}

/** POST /lab-work/:lab_job/order/sms: text the order's link to the lab's mobile. Audited `lab_order.link_sent`. */
export async function orderSms(req: Request, res: Response) {
    const sent = await smsOrderLink(req.user(), idParam(req, 'lab_job'));
    flash(req, sent ? { success: 'پیوند دستور برای لابراتوار پیامک شد.' } : { error: 'پیامک فرستاده نشد؛ پیوند را کپی کنید و بفرستید.' });
    back(req, res);
}

/**
 * GET /o/:token: the lab opens the signed order by its link, without an account (decisions/0291): the fixed
 * page, in a sandbox. 404 for a bad or expired link. Audited `lab_order.viewed`; the first opening marks it seen.
 */
export async function orderPublic(req: Request, res: Response) {
    sendFile(res, { body: await openOrderByLink(String(req.params.token)), mime: 'text/html', name: 'lab-order.html' });
}

/** POST /patients/:patient/lab-jobs: a new job, ready to send. Audited `lab_job.created`. */
export async function store(req: Request, res: Response) {
    await createJob(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'کار لابراتوار ثبت شد.' });
    back(req, res);
}

/**
 * POST /lab-work/:lab_job/move: one step of the cycle (send, receive, try-in, deliver, remake, cancel).
 * A remake opens the new job's page. Audited `lab_job.<step>`; the first return makes the lab's cost owed.
 */
export async function move(req: Request, res: Response) {
    const id = idParam(req, 'lab_job');
    const r = await moveJob(req.user(), id, body(req));
    flash(req, { success: r.id !== id ? 'کار بازسازی ثبت شد و آمادهٔ ارسال است.' : 'وضعیت کار لابراتوار ثبت شد.' });
    if (r.id !== id) redirect(req, res, route('labwork.show', r.id));
    else back(req, res);
}

/** PUT /lab-work/:lab_job/plan: one patient's try-in rounds and due day (decisions/0290). Audited `lab_job.planned`. */
export async function plan(req: Request, res: Response) {
    await planJob(req.user(), idParam(req, 'lab_job'), body(req));
    flash(req, { success: 'برنامهٔ کار لابراتوار ذخیره شد.' });
    back(req, res);
}

/**
 * GET /lab-work/:lab_job/slip: the printable order with the job's QR, in the clinic's letterhead: the signed
 * order's fixed copy, else today's page (decisions/0291).
 */
export async function slip(req: Request, res: Response) {
    const id = idParam(req, 'lab_job');
    sendFile(res, { body: Buffer.from(await jobPage(clinicOf(req), id), 'utf8'), mime: 'text/html', name: `lab-job-${id}.html` });
}

/** GET /settings/dental-labs: the clinic's labs and their price lists. */
export async function labs(req: Request, res: Response) {
    await render(req, res, 'Settings/DentalLabs', { labs: await clinicLabs(clinicOf(req)), used_in: (await libraryUse(clinicOf(req))).labs });
}

/** POST /settings/dental-labs: a new lab. Audited `dental_lab.saved`. */
export async function labStore(req: Request, res: Response) {
    await saveLab(req.user(), null, body(req));
    flash(req, { success: 'لابراتوار افزوده شد.' });
    back(req, res);
}

/** PUT /settings/dental-labs/:dental_lab: change a lab or switch it off. Audited `dental_lab.saved`. */
export async function labUpdate(req: Request, res: Response) {
    await saveLab(req.user(), idParam(req, 'dental_lab'), body(req));
    flash(req, { success: 'لابراتوار ذخیره شد.' });
    back(req, res);
}

/** POST /settings/dental-labs/:dental_lab/prices: a price line. Audited `dental_lab_price.saved`. */
export async function priceStore(req: Request, res: Response) {
    await saveLabPrice(req.user(), idParam(req, 'dental_lab'), null, body(req));
    flash(req, { success: 'قیمت افزوده شد.' });
    back(req, res);
}

/** PUT /settings/dental-labs/:dental_lab/prices/:dental_lab_price: change a price line. Audited `dental_lab_price.saved`. */
export async function priceUpdate(req: Request, res: Response) {
    await saveLabPrice(req.user(), idParam(req, 'dental_lab'), idParam(req, 'dental_lab_price'), body(req));
    flash(req, { success: 'قیمت ذخیره شد.' });
    back(req, res);
}
