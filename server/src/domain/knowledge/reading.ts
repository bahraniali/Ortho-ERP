/**
 * Reading a «دانشنامه» (decisions/0340): the essentials each reader must confirm, how far they are, and the one task
 * that reminds them. The essentials of a book are its «باید و نباید» lines and the notes marked «ضروری».
 *
 * Rules:
 * - a confirmation holds for the version it was given at; when an entry's content changes its version goes up and the
 *   entry is «تغییر کرده» for the reader until they confirm again (items.ts decides what changes the version);
 * - each reader who still has essentials to confirm in a book has one open task for that book, in their own name, and
 *   it closes by itself when they are done, when the entry is removed or when their assignment ends;
 * - the assignment is never blocked by unread essentials (owner's go 2026-11-14: a busy day must not lock the clinic):
 *   the manager and the doctor see the progress instead.
 * Never: confirm on someone else's behalf, or confirm an entry of a book the person may not read.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { bookDoctor, bookKey, canSeeBook, requiredReaders, type Book } from './books.js';

/** Where a reader stands with a book's essentials. */
export interface Progress {
    /** Essentials in the book. */
    essentials: number;
    /** Confirmed at their current version. */
    read: number;
    /** Confirmed once, but changed since. */
    changed: number;
}

/** The reference of a reader's reading task for a book (`knowledge:clinic:12`, `knowledge:doctor:3:12`). */
export const readingTaskRef = (book: Pick<Book, 'doctorId'>, staffId: number): string => `knowledge:${bookKey(book)}:${staffId}`;

/** The active essential entries of a book with their current version. */
async function essentialsOf(book: Book, conn: Conn): Promise<Array<{ id: number; version: number }>> {
    let q = conn.selectFrom('knowledge_items').select(['id', 'version']).where('clinic_id', '=', book.clinicId).where('is_active', '=', 1).where('is_essential', '=', 1);
    q = book.doctorId === null ? q.where('doctor_id', 'is', null) : q.where('doctor_id', '=', book.doctorId);
    return q.execute();
}

/** Each reader's progress through a book's essentials, by staff id. No side effects. */
export async function progressOf(book: Book, staffIds: number[], conn: Conn = db()): Promise<Map<number, Progress>> {
    const essentials = await essentialsOf(book, conn);
    const result = new Map<number, Progress>(staffIds.map((id) => [id, { essentials: essentials.length, read: 0, changed: 0 }]));
    if (!essentials.length || !staffIds.length) return result;
    const versions = new Map(essentials.map((e) => [e.id, e.version]));
    const reads = await conn.selectFrom('knowledge_reads').select(['item_id', 'staff_id', 'version']).where('item_id', 'in', [...versions.keys()]).where('staff_id', 'in', staffIds).execute();
    for (const r of reads) {
        const p = result.get(r.staff_id)!;
        if (r.version >= versions.get(r.item_id)!) p.read++;
        else p.changed++;
    }
    return result;
}

/** Whether a reader is done with a book. */
export const isDone = (p: Progress): boolean => p.read >= p.essentials;

/**
 * Bring a book's reading tasks in line with its essentials: one open task for every required reader who has something
 * left to confirm, none for anyone else (done, no longer assigned, no longer active). Safe to run any number of times.
 * Side effects: tasks created and closed (by the data, `doneBy` null).
 */
export async function syncReadingTasks(book: Book, conn: Conn = db()): Promise<void> {
    const readers = await requiredReaders(book, conn);
    const progress = await progressOf(book, readers.map((r) => r.id), conn);
    const title = book.doctorId === null ? 'خواندن نکته‌های ضروری دانشنامهٔ مطب' : `خواندن دانشنامهٔ ${(await bookDoctor(book.clinicId, book.doctorId, conn)).name}`;
    const link = book.doctorId === null ? '/knowledge/clinic' : `/knowledge/doctors/${book.doctorId}`;
    const wanted = new Set<string>();
    for (const r of readers) {
        if (isDone(progress.get(r.id)!)) continue;
        const ref = readingTaskRef(book, r.id);
        wanted.add(ref);
        await createTask({ clinicId: book.clinicId, title, body: 'باید و نبایدها و نکته‌های ضروری را بخوانید و تأیید کنید.', kind: 'back', staffId: r.id, source: 'data', sourceRef: ref, link }, conn);
    }
    const prefix = `knowledge:${bookKey(book)}:`;
    const open = await conn.selectFrom('tasks').select('open_ref').where('clinic_id', '=', book.clinicId).where('open_ref', 'like', `${prefix}%`).execute();
    for (const t of open) if (t.open_ref && !wanted.has(t.open_ref)) await closeTasks(conn, { clinicId: book.clinicId, sourceRef: t.open_ref, doneBy: null });
}

/**
 * The person confirms entries they have read («خواندم», or «خواندم و رعایت می‌کنم» for the whole card): each at its
 * current version. Input: the entries' ids. Errors: 422 no entries; 404 an entry that is not this clinic's or no longer
 * active; 403 an entry of a book the person may not read. Side effects: audit `knowledge.read`; the reading task of
 * each book closes when it is done.
 */
export async function confirmRead(user: AuthUser, itemIds: number[]): Promise<void> {
    const c = user.clinic!;
    const ids = [...new Set(itemIds.filter((i) => Number.isInteger(i) && i > 0))];
    if (!ids.length) throw ValidationError.of('item_ids', 'موردی برای تأیید انتخاب نشده است.');
    await transaction(async (tx) => {
        const items = await tx.selectFrom('knowledge_items').select(['id', 'doctor_id', 'version']).where('clinic_id', '=', c.clinicId).where('is_active', '=', 1).where('id', 'in', ids).execute();
        if (items.length !== ids.length) throw new HttpError(404);
        const doctorIds = [...new Set(items.map((i) => i.doctor_id))];
        for (const doctorId of doctorIds) if (!(await canSeeBook(user, { doctorId }, tx))) throw new HttpError(403);
        for (const i of items) {
            const row = { version: i.version, read_at: new Date() };
            await tx.insertInto('knowledge_reads').values({ clinic_id: c.clinicId, item_id: i.id, staff_id: c.staffId, ...row }).onDuplicateKeyUpdate(row).execute();
        }
        for (const doctorId of doctorIds) await syncReadingTasks({ clinicId: c.clinicId, doctorId }, tx);
        await audit('knowledge.read', { type: 'staff', id: c.staffId }, { items: items.map((i) => i.id) }, tx);
    });
}

/** The writer of an entry has read it as written: their own confirmation at the new version. No audit (the save is). */
export async function markWriterRead(conn: Conn, clinicId: number, itemId: number, staffId: number, version: number): Promise<void> {
    const row = { version, read_at: new Date() };
    await conn.insertInto('knowledge_reads').values({ clinic_id: clinicId, item_id: itemId, staff_id: staffId, ...row }).onDuplicateKeyUpdate(row).execute();
}
