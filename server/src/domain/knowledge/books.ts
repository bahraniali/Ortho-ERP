/**
 * «دانشنامه» (decisions/0340, owner's go 2026-11-14): who may read and write which book. The clinic has one book, written
 * by its manager and read by everyone; each doctor has one, written by the doctor (or the manager) and read by the
 * assistants the manager assigned to that doctor.
 *
 * Rules: the clinic's book is open to every active member of the clinic; a doctor's book only to that doctor, whoever
 * manages the staff (`staff.manage`) and the doctor's assistants while their assignment is open, because its «نباید»
 * lines can be private («دربارهٔ فلان مسئله حرف نزن»). A book that belongs to another clinic is 404, one the person may
 * not open 403.
 * Never: decide anything from the client's word; read another clinic's rows.
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { DOCTOR_ROLES } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';

/** Which book: the clinic's (`doctorId` null) or one doctor's (their staff id). */
export interface Book {
    clinicId: number;
    doctorId: number | null;
}

/** A doctor whose book it is. */
export interface BookDoctor {
    id: number;
    name: string;
}

/** The book a «دانشنامه» entry or a reading task belongs to, as the task's reference names it. */
export const bookKey = (b: Pick<Book, 'doctorId'>): string => (b.doctorId ? `doctor:${b.doctorId}` : 'clinic');

/** The clinic's active doctors, by name: the people a book can belong to. No side effects. */
export async function bookDoctors(clinicId: number, conn: Conn = db()): Promise<BookDoctor[]> {
    return conn
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['s.id', 'u.name'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_clinician', '=', 1)
        .where('s.role', 'in', [...DOCTOR_ROLES])
        .where('s.is_active', '=', 1)
        .orderBy('u.name')
        .execute();
}

/** One active doctor of the clinic. Throws HttpError 404 for anyone else (another clinic's staff, a non-doctor). */
export async function bookDoctor(clinicId: number, doctorId: number, conn: Conn = db()): Promise<BookDoctor> {
    const d = (await bookDoctors(clinicId, conn)).find((x) => x.id === doctorId);
    if (!d) throw new HttpError(404);
    return d;
}

/** The doctors whose assistant this staff member is now, by assignment. No side effects. */
export async function assignedDoctorIds(clinicId: number, staffId: number, conn: Conn = db()): Promise<number[]> {
    const rows = await conn.selectFrom('assistant_assignments').select('doctor_id').where('clinic_id', '=', clinicId).where('assistant_id', '=', staffId).where('ended_at', 'is', null).execute();
    return rows.map((r) => r.doctor_id);
}

/** Whether the person writes this book: the manager for the clinic's, the doctor or whoever manages staff for a doctor's. */
export function canEditBook(user: AuthUser, book: Pick<Book, 'doctorId'>): boolean {
    if (book.doctorId === null) return user.can('settings.manage');
    return user.clinic?.staffId === book.doctorId || user.can('staff.manage');
}

/** Whether the person reads this book (writers always do). */
export async function canSeeBook(user: AuthUser, book: Pick<Book, 'doctorId'>, conn: Conn = db()): Promise<boolean> {
    if (book.doctorId === null || canEditBook(user, book)) return true;
    const c = user.clinic!;
    return (await assignedDoctorIds(c.clinicId, c.staffId, conn)).includes(book.doctorId);
}

/**
 * The book a person asks for, checked. Input: the doctor's staff id or null. Result: the book and its doctor.
 * Errors: 404 not a doctor of this clinic; 403 a book the person may not read (or write, with `write`).
 */
export async function openBook(user: AuthUser, doctorId: number | null, write = false): Promise<{ book: Book; doctor: BookDoctor | null }> {
    const clinicId = user.clinic!.clinicId;
    const doctor = doctorId === null ? null : await bookDoctor(clinicId, doctorId);
    const book = { clinicId, doctorId };
    if (write ? !canEditBook(user, book) : !(await canSeeBook(user, book))) throw new HttpError(403);
    return { book, doctor };
}

/**
 * Who must read a book's essentials: every active member of the clinic for the clinic's book (but Ortho's temporary
 * support, who only looks), the doctor's assistants with an open assignment for a doctor's. No side effects.
 */
export async function requiredReaders(book: Book, conn: Conn = db()): Promise<Array<{ id: number; name: string }>> {
    let q = conn
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['s.id', 'u.name'])
        .where('s.clinic_id', '=', book.clinicId)
        .where('s.is_active', '=', 1)
        .where('s.role', '!=', 'support');
    if (book.doctorId !== null) {
        const doctorId = book.doctorId;
        q = q.where('s.id', 'in', (eb) => eb.selectFrom('assistant_assignments').select('assistant_id').where('clinic_id', '=', book.clinicId).where('doctor_id', '=', doctorId).where('ended_at', 'is', null));
    }
    return q.orderBy('u.name').execute();
}
