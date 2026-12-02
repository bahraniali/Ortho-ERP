/**
 * «دانشنامه» (decisions/0340): the overview, a book's page, its entries and files, the reader's «خواندم», and the
 * manager's assignment of assistants to doctors. Every rule (who reads and writes which book, the card's limit, the
 * versions, the reading tasks) lives in domain/knowledge; this layer only parses and answers.
 * Never: decide access here.
 */
import type { Request, Response } from 'express';
import { assignAssistant, endAssignment } from '../../domain/knowledge/assistants.js';
import { addItem, attachItemFile, itemFile, removeItem, removeItemFile, updateItem } from '../../domain/knowledge/items.js';
import { bookPage, knowledgeOverview } from '../../domain/knowledge/pages.js';
import { confirmRead } from '../../domain/knowledge/reading.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, queryStr } from '../support.js';
import { sendFile } from './portal.js';

const fa = (n: number) => n.toLocaleString('fa-IR');

/** GET /knowledge — the clinic's book, the doctors' books the person reads and, for the manager, every assistant's progress. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Knowledge/Index', await knowledgeOverview(req.user()));
}

/** GET /knowledge/clinic — the clinic's book. */
export async function clinicBook(req: Request, res: Response) {
    await render(req, res, 'Knowledge/Book', await bookPage(req.user(), null));
}

/** GET /knowledge/doctors/:staff — one doctor's book. Errors: 404 not a doctor of this clinic, 403 not theirs to read. */
export async function doctorBook(req: Request, res: Response) {
    await render(req, res, 'Knowledge/Book', await bookPage(req.user(), idParam(req, 'staff')));
}

/** POST /knowledge/items — add an entry to the clinic's book (`doctor_id` empty) or a doctor's. Errors: 403, 404, 422. Audited. */
export async function itemStore(req: Request, res: Response) {
    const b = body(req);
    const doctorId = b.doctor_id ? Number(b.doctor_id) : null;
    await addItem(req.user(), doctorId, b);
    flash(req, { success: 'به دانشنامه اضافه شد.' });
    back(req, res);
}

/** PUT /knowledge/items/:knowledge_item — change an entry. Errors: 403, 404, 422. Audited. */
export async function itemUpdate(req: Request, res: Response) {
    await updateItem(req.user(), idParam(req, 'knowledge_item'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** DELETE /knowledge/items/:knowledge_item — take an entry out of its book. Errors: 403, 404. Audited. */
export async function itemDestroy(req: Request, res: Response) {
    await removeItem(req.user(), idParam(req, 'knowledge_item'));
    flash(req, { success: 'از دانشنامه برداشته شد.' });
    back(req, res);
}

/** POST /knowledge/items/:knowledge_item/files?name= — keep a picture or PDF with a note (raw body). JSON. Errors: 403, 404, 422. Audited. */
export async function fileStore(req: Request, res: Response) {
    res.json({ id: await attachItemFile(req.user(), idParam(req, 'knowledge_item'), queryStr(req, 'name'), req.body) });
}

/** GET /knowledge/items/:knowledge_item/files/:knowledge_file — one file, never cached. Errors: 403, 404. */
export async function fileShow(req: Request, res: Response) {
    sendFile(res, await itemFile(req.user(), idParam(req, 'knowledge_item'), idParam(req, 'knowledge_file')));
}

/** DELETE /knowledge/items/:knowledge_item/files/:knowledge_file — take a file off a note. Errors: 403, 404. Audited. */
export async function fileDestroy(req: Request, res: Response) {
    await removeItemFile(req.user(), idParam(req, 'knowledge_item'), idParam(req, 'knowledge_file'));
    back(req, res);
}

/** POST /knowledge/read — the person confirms entries they read (`item_ids`). Errors: 403, 404, 422. Audited. */
export async function read(req: Request, res: Response) {
    const ids = body(req).item_ids;
    await confirmRead(req.user(), Array.isArray(ids) ? ids.map(Number) : []);
    flash(req, { success: 'تأیید شما ثبت شد.' });
    back(req, res);
}

/** POST /knowledge/doctors/:staff/assistants — assign an assistant to the doctor. Errors: 404, 422. Audited. */
export async function assign(req: Request, res: Response) {
    const left = await assignAssistant(req.user(), idParam(req, 'staff'), body(req).assistant_id);
    flash(req, left ? { success: `دستیار اختصاص یافت؛ ${fa(left)} مورد ضروری را هنوز نخوانده است و کارش در «کارهای من» او آمد.` } : { success: 'دستیار اختصاص یافت؛ همهٔ موارد ضروری را خوانده است.' });
    back(req, res);
}

/** POST /knowledge/assignments/:assistant_assignment/end — the assistant no longer works with the doctor. Errors: 404. Audited. */
export async function unassign(req: Request, res: Response) {
    await endAssignment(req.user(), idParam(req, 'assistant_assignment'));
    flash(req, { success: 'اختصاص دستیار پایان یافت.' });
    back(req, res);
}
