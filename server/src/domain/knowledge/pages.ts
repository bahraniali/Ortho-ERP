/**
 * What the «دانشنامه» screens show (decisions/0340): the overview (the clinic's book, the doctors' books the person may
 * read, and for the manager every assistant's progress) and one book with its card, notes and readers.
 *
 * Rules: every list is cut by books.ts's access rules, so a person never sees a doctor's book or a reader's progress
 * they may not; the reader's own progress counts only books they must read. Read only.
 * Never: change anything; show another clinic's rows.
 */
import { db } from '../../db/index.js';
import type { AuthUser } from '../identity/users.js';
import { assistantChoices, openAssignments } from './assistants.js';
import { assignedDoctorIds, bookDoctors, canEditBook, openBook, requiredReaders, type Book } from './books.js';
import { bookItems, ITEM_KINDS, MAX_CARD_LINES, type ItemView } from './items.js';
import { progressOf, type Progress } from './reading.js';

/** A book's line on the overview. */
export interface BookLine {
    doctor: { id: number; name: string } | null;
    card: number;
    notes: number;
    /** The person's own progress, when they must read this book. */
    mine: Progress | null;
    can_edit: boolean;
}

/** One reader of a book and how far they are. */
export interface Reader {
    staff_id: number;
    name: string;
    progress: Progress;
    /** The assignment that makes them a reader of a doctor's book (null for the clinic's book). */
    assignment_id: number | null;
}

async function counts(clinicId: number): Promise<Map<string, { card: number; notes: number }>> {
    const rows = await db().selectFrom('knowledge_items').select(['doctor_id', 'kind']).select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('is_active', '=', 1).groupBy(['doctor_id', 'kind']).execute();
    const m = new Map<string, { card: number; notes: number }>();
    for (const r of rows) {
        const key = String(r.doctor_id ?? 'clinic');
        const c = m.get(key) ?? { card: 0, notes: 0 };
        if (r.kind === 'note') c.notes += Number(r.n);
        else c.card += Number(r.n);
        m.set(key, c);
    }
    return m;
}

/** The overview page: the clinic's book, the doctors' books the person reads, and (for the manager) every assignment. */
export async function knowledgeOverview(user: AuthUser) {
    const c = user.clinic!;
    const tally = await counts(c.clinicId);
    const isReader = c.role !== 'support';
    const clinicBook: Book = { clinicId: c.clinicId, doctorId: null };
    const manager = user.can('staff.manage');
    const assigned = await assignedDoctorIds(c.clinicId, c.staffId);
    const visible = (await bookDoctors(c.clinicId)).filter((d) => manager || d.id === c.staffId || assigned.includes(d.id));
    const doctors: BookLine[] = [];
    for (const d of visible) {
        const mine = assigned.includes(d.id) ? (await progressOf({ clinicId: c.clinicId, doctorId: d.id }, [c.staffId])).get(c.staffId)! : null;
        doctors.push({ doctor: d, ...(tally.get(String(d.id)) ?? { card: 0, notes: 0 }), mine, can_edit: canEditBook(user, { doctorId: d.id }) });
    }
    return {
        clinic: { doctor: null, ...(tally.get('clinic') ?? { card: 0, notes: 0 }), mine: isReader ? (await progressOf(clinicBook, [c.staffId])).get(c.staffId)! : null, can_edit: canEditBook(user, clinicBook) } satisfies BookLine,
        doctors,
        assignments: manager ? await openAssignments(c.clinicId) : [],
        assistant_choices: manager ? await assistantChoices(c.clinicId) : [],
        can_assign: manager,
    };
}

/** The readers of a book with their progress: all members for the clinic's book, the assigned assistants for a doctor's. */
async function readersOf(book: Book): Promise<Reader[]> {
    if (book.doctorId !== null) return (await openAssignments(book.clinicId, book.doctorId)).map((a) => ({ staff_id: a.assistant.id, name: a.assistant.name, progress: a.progress, assignment_id: a.id }));
    const people = await requiredReaders(book);
    const progress = await progressOf(book, people.map((p) => p.id));
    return people.map((p) => ({ staff_id: p.id, name: p.name, progress: progress.get(p.id)!, assignment_id: null }));
}

/**
 * One book's page. Input: the doctor's staff id or null for the clinic's book. Errors: 404 not a doctor of this
 * clinic, 403 a book the person may not read. Writers and the manager also get its readers' progress and the choices
 * the editor needs.
 */
export async function bookPage(user: AuthUser, doctorId: number | null) {
    const c = user.clinic!;
    const { book, doctor } = await openBook(user, doctorId);
    const items: ItemView[] = await bookItems(book, c.staffId);
    const canEdit = canEditBook(user, book);
    const canAssign = doctorId !== null && user.can('staff.manage');
    const readers = canEdit || canAssign ? await readersOf(book) : [];
    const mustRead = doctorId === null ? c.role !== 'support' : (await assignedDoctorIds(c.clinicId, c.staffId)).includes(doctorId);
    return {
        doctor,
        items,
        mine: mustRead ? (await progressOf(book, [c.staffId])).get(c.staffId)! : null,
        can_edit: canEdit,
        can_assign: canAssign,
        readers,
        assistant_choices: canAssign ? await assistantChoices(c.clinicId) : [],
        material_kinds: canEdit ? await db().selectFrom('material_kinds').select(['id', 'name']).where('clinic_id', '=', c.clinicId).orderBy('name').execute() : [],
        services: canEdit ? await db().selectFrom('services').select(['id', 'name']).where('clinic_id', '=', c.clinicId).where('is_active', '=', 1).orderBy('name').execute() : [],
        kinds: ITEM_KINDS,
        max_card_lines: MAX_CARD_LINES,
    };
}
