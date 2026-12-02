/**
 * The entries of a «دانشنامه» (decisions/0340, owner's go 2026-11-14): the «باید و نباید» card at the top of a book and
 * the notes beneath it (a method, a material, an impression technique, a training video).
 *
 * Rules:
 * - a card line («باید» or «نباید») is one short sentence with an optional «چرا», no link or file, and always essential;
 *   each side holds at most MAX_CARD_LINES, because a card where everything is a rule is a card nobody reads (the
 *   surgeon preference card's lesson, owner's go 2026-11-14);
 * - a note may carry a link (a video anywhere: Aparat, YouTube…), pictures and PDFs, and may name the material kind or
 *   the treatment it is about; it is essential only when its writer marks it «ضروری»;
 * - a change of content raises the version so every reader confirms the new wording, unless the writer says it is only a
 *   spelling fix («فقط اصلاح نوشتاری»); the writer's own confirmation moves with it;
 * - an entry is switched off, never deleted, so the record of who confirmed what stays.
 * Never: write a book the person may not write; link a material or treatment of another clinic.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { readStored, storeKnowledgeFile } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { canSeeBook, openBook, type Book } from './books.js';
import { markWriterRead, syncReadingTasks } from './reading.js';

/** The kinds of entry: the two sides of the card and the notes beneath it. */
export const ITEM_KINDS = ['must', 'must_not', 'note'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** Lines per side of the card (owner's go 2026-11-14: «سقف تعداد، مثلاً هفت مورد»). */
export const MAX_CARD_LINES = 7;

/** Files per note: enough for a tray photo, a leaflet and a few steps; a longer lesson belongs in a video link. */
export const MAX_ITEM_FILES = 6;

/** One entry as a book page shows it, with the reader's own state. */
export interface ItemView {
    id: number;
    kind: ItemKind;
    title: string;
    why: string | null;
    body: string | null;
    link_url: string | null;
    material_kind: { id: number; name: string } | null;
    service: { id: number; name: string } | null;
    is_essential: boolean;
    version: number;
    files: Array<{ id: number; name: string; mime: string }>;
    /** The reader's confirmation: at this version, at an older one, or none. */
    read: 'current' | 'changed' | 'unread';
    updated_at: Date;
}

const optionalId = z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().int().positive().nullable());
const flag = z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean());
const optional = (max: number, message: string) => z.preprocess((v) => (typeof v === 'string' ? v.trim() : v) || null, z.string().max(max, message).nullable());

const itemSchema = z.object({
    kind: z.enum(ITEM_KINDS, { errorMap: () => ({ message: 'نوع مورد را انتخاب کنید.' }) }),
    title: z.string().trim().min(2, 'متن را بنویسید.').max(200, 'متن کوتاه‌تر بنویسید؛ توضیح بیشتر در متن نکته جا دارد.'),
    why: optional(300, '«چرا» را در یک جمله بنویسید.'),
    body: optional(5000, 'متن نکته بیش از اندازه بلند است.'),
    link_url: optional(500, 'نشانی بیش از اندازه بلند است.').refine((v) => v === null || /^https?:\/\/[^\s]+$/i.test(v), 'نشانی باید با https:// یا http:// شروع شود.'),
    material_kind_id: optionalId,
    service_id: optionalId,
    is_essential: flag,
    minor: flag,
});

/** The entries of a book with the reader's state, active ones in the order they were written. No side effects. */
export async function bookItems(book: Book, readerStaffId: number, conn: Conn = db()): Promise<ItemView[]> {
    let q = conn
        .selectFrom('knowledge_items as k')
        .leftJoin('material_kinds as m', (j) => j.onRef('m.id', '=', 'k.material_kind_id').on('m.clinic_id', '=', book.clinicId))
        .leftJoin('services as s', (j) => j.onRef('s.id', '=', 'k.service_id').on('s.clinic_id', '=', book.clinicId))
        .leftJoin('knowledge_reads as r', (j) => j.onRef('r.item_id', '=', 'k.id').on('r.staff_id', '=', readerStaffId))
        .select(['k.id', 'k.kind', 'k.title', 'k.why', 'k.body', 'k.link_url', 'k.material_kind_id', 'm.name as material_name', 'k.service_id', 's.name as service_name', 'k.is_essential', 'k.version', 'k.updated_at', 'r.version as read_version'])
        .where('k.clinic_id', '=', book.clinicId)
        .where('k.is_active', '=', 1);
    q = book.doctorId === null ? q.where('k.doctor_id', 'is', null) : q.where('k.doctor_id', '=', book.doctorId);
    const rows = await q.orderBy('k.id').execute();
    const files = rows.length ? await conn.selectFrom('knowledge_files').select(['id', 'item_id', 'name', 'mime']).where('item_id', 'in', rows.map((r) => r.id)).orderBy('id').execute() : [];
    return rows.map((r) => ({
        id: r.id,
        kind: r.kind as ItemKind,
        title: r.title,
        why: r.why,
        body: r.body,
        link_url: r.link_url,
        material_kind: r.material_kind_id && r.material_name ? { id: r.material_kind_id, name: r.material_name } : null,
        service: r.service_id && r.service_name ? { id: r.service_id, name: r.service_name } : null,
        is_essential: r.is_essential === 1,
        version: r.version,
        files: files.filter((f) => f.item_id === r.id).map(({ id, name, mime }) => ({ id, name, mime })),
        read: r.read_version === null ? 'unread' : r.read_version >= r.version ? 'current' : 'changed',
        updated_at: r.updated_at,
    }));
}

/** An entry of this clinic, active, with the book it belongs to. Throws HttpError 404 otherwise. */
async function itemOf(clinicId: number, itemId: number, conn: Conn): Promise<{ id: number; doctor_id: number | null; kind: string; title: string; why: string | null; body: string | null; link_url: string | null; version: number }> {
    const i = await conn.selectFrom('knowledge_items').select(['id', 'doctor_id', 'kind', 'title', 'why', 'body', 'link_url', 'version']).where('id', '=', itemId).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
    if (!i) throw new HttpError(404);
    return i;
}

async function checkLinks(clinicId: number, v: { material_kind_id: number | null; service_id: number | null }, conn: Conn): Promise<void> {
    if (v.material_kind_id && !(await conn.selectFrom('material_kinds').select('id').where('id', '=', v.material_kind_id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw ValidationError.of('material_kind_id', 'این نوع ماده پیدا نشد.');
    if (v.service_id && !(await conn.selectFrom('services').select('id').where('id', '=', v.service_id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw ValidationError.of('service_id', 'این درمان پیدا نشد.');
}

/** Refuses an eighth line on a side of the card. */
async function checkCardRoom(book: Book, kind: ItemKind, exceptId: number | null, conn: Conn): Promise<void> {
    if (kind === 'note') return;
    let q = conn.selectFrom('knowledge_items').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', book.clinicId).where('is_active', '=', 1).where('kind', '=', kind);
    q = book.doctorId === null ? q.where('doctor_id', 'is', null) : q.where('doctor_id', '=', book.doctorId);
    if (exceptId) q = q.where('id', '!=', exceptId);
    const { n } = await q.executeTakeFirstOrThrow();
    if (Number(n) >= MAX_CARD_LINES) throw ValidationError.of('kind', `هر بخش کارت حداکثر ${MAX_CARD_LINES.toLocaleString('fa-IR')} مورد دارد؛ کارت کوتاه خوانده می‌شود. موردی را حذف کنید یا آن را نکته بنویسید.`);
}

/** The stored values of a parsed entry: a card line keeps only its sentence and «چرا», and is always essential. */
function valuesOf(v: z.infer<typeof itemSchema>) {
    const card = v.kind !== 'note';
    return {
        kind: v.kind,
        title: v.title,
        why: card ? v.why : null,
        body: card ? null : v.body,
        link_url: card ? null : v.link_url,
        material_kind_id: card ? null : v.material_kind_id,
        service_id: card ? null : v.service_id,
        is_essential: card || v.is_essential ? 1 : 0,
    };
}

/**
 * Add an entry to a book. Input: the doctor's staff id (null for the clinic's book) and the entry's fields. Result: its
 * id. Errors: 404 not a doctor of this clinic; 403 a book the person may not write; 422 bad input or a full side of the
 * card. Side effects: audit `knowledge.item.saved`; the writer has read it; reading tasks for the book's readers.
 */
export async function addItem(user: AuthUser, doctorId: number | null, input: unknown): Promise<number> {
    const { book } = await openBook(user, doctorId, true);
    const v = parse(itemSchema, input);
    return transaction(async (tx) => {
        await checkLinks(book.clinicId, v, tx);
        await checkCardRoom(book, v.kind, null, tx);
        const r = await tx.insertInto('knowledge_items').values({ clinic_id: book.clinicId, doctor_id: book.doctorId, ...valuesOf(v), created_by: user.id, updated_by: user.id }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await markWriterRead(tx, book.clinicId, id, user.clinic!.staffId, 1);
        await syncReadingTasks(book, tx);
        await audit('knowledge.item.saved', { type: 'knowledge_item', id }, { book: book.doctorId ?? 'clinic', kind: v.kind, essential: valuesOf(v).is_essential === 1 }, tx);
        return id;
    });
}

/**
 * Change an entry. Input as addItem, plus `minor` (a spelling fix that asks nobody to read again). Errors: 404 another
 * clinic's or a switched-off entry; 403 a book the person may not write; 422. Side effects: audit
 * `knowledge.item.saved` with whether the version went up; reading tasks re-opened for readers who must confirm again.
 */
export async function updateItem(user: AuthUser, itemId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const current = await itemOf(clinicId, itemId, db());
    const { book } = await openBook(user, current.doctor_id, true);
    const v = parse(itemSchema, input);
    const values = valuesOf(v);
    const changed = (['kind', 'title', 'why', 'body', 'link_url'] as const).some((k) => current[k] !== values[k]);
    const version = changed && !v.minor ? current.version + 1 : current.version;
    await transaction(async (tx) => {
        await checkLinks(clinicId, v, tx);
        if (values.kind !== current.kind) await checkCardRoom(book, v.kind, itemId, tx);
        await tx.updateTable('knowledge_items').set({ ...values, version, updated_by: user.id, updated_at: new Date() }).where('id', '=', itemId).execute();
        await markWriterRead(tx, clinicId, itemId, user.clinic!.staffId, version);
        await syncReadingTasks(book, tx);
        await audit('knowledge.item.saved', { type: 'knowledge_item', id: itemId }, { version, reread: version > current.version, essential: values.is_essential === 1 }, tx);
    });
}

/**
 * Switch an entry off («حذف» on the page): it leaves the book and its readers' lists. Errors: 404, 403. Side effects:
 * audit `knowledge.item.removed`; reading tasks that only waited for it close.
 */
export async function removeItem(user: AuthUser, itemId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const current = await itemOf(clinicId, itemId, db());
    const { book } = await openBook(user, current.doctor_id, true);
    await transaction(async (tx) => {
        await tx.updateTable('knowledge_items').set({ is_active: 0, updated_by: user.id, updated_at: new Date() }).where('id', '=', itemId).execute();
        await syncReadingTasks(book, tx);
        await audit('knowledge.item.removed', { type: 'knowledge_item', id: itemId }, null, tx);
    });
}

/**
 * Keep a picture or PDF with a note. Input: its name and the uploaded bytes. Result: the file's id. Errors: 404, 403;
 * 422 a card line (no files there), a full note, or a file that is not a picture or PDF. Side effect: audit
 * `knowledge.file.added`. A file does not raise the version: it shows the note's words, it does not change them.
 */
export async function attachItemFile(user: AuthUser, itemId: number, name: string, body: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const item = await itemOf(clinicId, itemId, db());
    await openBook(user, item.doctor_id, true);
    if (item.kind !== 'note') throw ValidationError.of('file', 'کارت باید و نباید فقط جملهٔ کوتاه دارد؛ عکس و فایل را در یک نکته بگذارید.');
    const { n } = await db().selectFrom('knowledge_files').select((eb) => eb.fn.countAll<number>().as('n')).where('item_id', '=', itemId).executeTakeFirstOrThrow();
    if (Number(n) >= MAX_ITEM_FILES) throw ValidationError.of('file', `هر نکته حداکثر ${MAX_ITEM_FILES.toLocaleString('fa-IR')} فایل دارد.`);
    const stored = await storeKnowledgeFile(clinicId, body);
    const r = await db().insertInto('knowledge_files').values({ clinic_id: clinicId, item_id: itemId, path: stored.path, mime: stored.mime, size: stored.size, name: (name.trim() || 'پیوست').slice(0, 160), created_by: user.id }).executeTakeFirstOrThrow();
    await audit('knowledge.file.added', { type: 'knowledge_item', id: itemId }, { file: Number(r.insertId) });
    return Number(r.insertId);
}

/** Take a file off a note. Errors: 404 (another note's or clinic's file), 403. Side effect: audit `knowledge.file.removed`. */
export async function removeItemFile(user: AuthUser, itemId: number, fileId: number): Promise<void> {
    const item = await itemOf(user.clinic!.clinicId, itemId, db());
    await openBook(user, item.doctor_id, true);
    const r = await db().deleteFrom('knowledge_files').where('id', '=', fileId).where('item_id', '=', itemId).executeTakeFirst();
    if (!Number(r.numDeletedRows)) throw new HttpError(404);
    await audit('knowledge.file.removed', { type: 'knowledge_item', id: itemId }, { file: fileId });
}

/** The plain bytes of a note's file, for whoever reads its book. Errors: 404, 403. No audit: it is the clinic's know-how, not a patient's record. */
export async function itemFile(user: AuthUser, itemId: number, fileId: number): Promise<{ body: Buffer; mime: string; name: string }> {
    const item = await itemOf(user.clinic!.clinicId, itemId, db());
    if (!(await canSeeBook(user, { doctorId: item.doctor_id }))) throw new HttpError(403);
    const f = await db().selectFrom('knowledge_files').select(['path', 'mime', 'name']).where('id', '=', fileId).where('item_id', '=', itemId).executeTakeFirst();
    if (!f) throw new HttpError(404);
    return { body: await readStored(f.path), mime: f.mime, name: f.name };
}
