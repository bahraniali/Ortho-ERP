import type { Request, Response } from 'express';
import { acceptCorrections, correctionsWaiting } from '../../domain/patients/corrections.js';
import { findCoverSheet, makeCoverSheet, QR_PREFIX } from '../../domain/patients/coverSheets.js';
import { kindPicker } from '../../domain/patients/documentKinds.js';
import { addToInbox, fileFromInbox, fileSuggested, inboxFile, inboxList, INBOX_STATUSES, readArrival, readCode, restoreToInbox, setAside } from '../../domain/patients/inbox.js';
import { qrDataUrl } from '../../domain/app/pairing.js';
import { HttpError } from '../../lib/errors.js';
import { back, flash, redirect, render } from '../inertia.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

/**
 * «مدارک بی‌پرونده», the QR cover sheet (phase 3.6, decisions/0069) and «بازبینی» (phase 3.8,
 * decisions/0071). Every rule lives in domain/patients/inbox.ts, coverSheets.ts, inboxOcr.ts and
 * corrections.ts; these handlers only read the request and answer.
 * All of it needs `patients.manage` (routes.ts): filing puts a file in a patient's record.
 */

/** GET /documents/inbox: the files in one status (`?status=`, default waiting) and the kinds to file under. */
export async function index(req: Request, res: Response) {
    const status = (queryStr(req, 'status') || 'pending') as keyof typeof INBOX_STATUSES;
    if (!(status in INBOX_STATUSES)) throw new HttpError(404);
    await render(req, res, 'Documents/Inbox', {
        status,
        statuses: INBOX_STATUSES,
        files: await inboxList(clinicOf(req), status),
        document_kinds: await kindPicker(clinicOf(req)),
        qr_prefix: QR_PREFIX,
    });
}

/**
 * POST /documents/inbox/upload: one file or a ZIP as the raw body; `batch`, `position` and `name` in
 * the query. JSON answer: the rows added and the files skipped with a reason. Audited `inbox.added`.
 */
export async function upload(req: Request, res: Response) {
    res.json(await addToInbox(req.user(), req.body, readArrival({ batch: queryStr(req, 'batch') || undefined, position: queryStr(req, 'position') || 0, name: queryStr(req, 'name') || null })));
}

/** GET /documents/inbox/:file: the file for the preview, kept by the browser for ten minutes so the QR reader reuses it. Audited `inbox.viewed`. */
export async function show(req: Request, res: Response) {
    const f = await inboxFile(clinicOf(req), idParam(req, 'file'));
    res.set({ 'Content-Type': f.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' }).send(f.bytes);
}

/** POST /documents/inbox/:file/code: a cover sheet's code read from the file or typed (`cover` when the file is the sheet). JSON: the sheet. */
export async function code(req: Request, res: Response) {
    res.json(await readCode(req.user(), idParam(req, 'file'), body(req)));
}

/** POST /documents/inbox/:file/file: file it in the chosen patient's record. Audited `document.filed`. */
export async function file(req: Request, res: Response) {
    await fileFromInbox(req.user(), idParam(req, 'file'), body(req));
    flash(req, { success: 'در پرونده ثبت شد.' });
    back(req, res);
}

/** POST /documents/inbox/file-suggested: file every listed file with a suggested patient (`kind` for those without one); set cover sheets aside. */
export async function fileAll(req: Request, res: Response) {
    const ids = Array.isArray(body(req).ids) ? (body(req).ids as unknown[]).map(Number).filter(Number.isInteger) : [];
    const r = await fileSuggested(req.user(), ids, typeof body(req).kind === 'string' && body(req).kind ? String(body(req).kind) : null);
    const parts = [`${r.filed.toLocaleString('fa-IR')} مدرک ثبت شد`, r.set_aside ? `${r.set_aside.toLocaleString('fa-IR')} برگهٔ اول مدارک بیمار کنار رفت` : '', r.failed.length ? `${r.failed.length.toLocaleString('fa-IR')} مورد ماند: ${r.failed[0].reason}` : ''];
    flash(req, r.failed.length ? { error: parts.filter(Boolean).join('؛ ') } : { success: parts.filter(Boolean).join('؛ ') });
    back(req, res);
}

/** POST /documents/inbox/:file/set-aside: not a document; kept, with a note. Audited. */
export async function aside(req: Request, res: Response) {
    await setAside(req.user(), idParam(req, 'file'), body(req));
    flash(req, { success: 'کنار گذاشته شد؛ فایل نگه داشته می‌شود.' });
    back(req, res);
}

/** POST /documents/inbox/:file/restore: back to waiting. Audited. */
export async function restore(req: Request, res: Response) {
    await restoreToInbox(req.user(), idParam(req, 'file'));
    flash(req, { success: 'به صندوق برگشت.' });
    back(req, res);
}

/** POST /patients/:patient/cover-sheets: make a sheet (optional treatment and kind) and open its print page. Audited. */
export async function makeSheet(req: Request, res: Response) {
    const code = await makeCoverSheet(req.user(), idParam(req, 'patient'), body(req));
    redirect(req, res, route('cover_sheets.show', code));
}

/** GET /cover-sheets/:code: the printable sheet with its QR. */
export async function showSheet(req: Request, res: Response) {
    const sheet = await findCoverSheet(clinicOf(req), String(req.params.code ?? ''));
    if (!sheet) throw new HttpError(404);
    await render(req, res, 'Documents/CoverSheet', { sheet, qr: qrDataUrl(QR_PREFIX + sheet.code) });
}

/**
 * GET /documents/review: one page for what the machine prepared and a person must confirm: inbox
 * pages with a suggestion read from their text, and corrected copies of filed pictures.
 */
export async function review(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [files, corrections, kinds] = await Promise.all([inboxList(clinicId, 'pending'), correctionsWaiting(clinicId), kindPicker(clinicId)]);
    await render(req, res, 'Documents/Review', { files: files.filter((f) => f.suggestion?.by === 'ocr' && !f.cover), corrections, document_kinds: kinds });
}

/** POST /documents/review/corrections: accept the listed corrected copies (`ids`). Audited per document. */
export async function acceptAllCorrections(req: Request, res: Response) {
    const ids = Array.isArray(body(req).ids) ? (body(req).ids as unknown[]).map(Number).filter(Number.isInteger) : [];
    const r = await acceptCorrections(req.user(), ids);
    flash(req, { success: `${r.accepted.toLocaleString('fa-IR')} نسخهٔ اصلاح‌شده پذیرفته شد${r.left ? `؛ ${r.left.toLocaleString('fa-IR')} مورد دیگر در انتظار نبود` : ''}.` });
    back(req, res);
}
