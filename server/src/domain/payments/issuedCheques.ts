/**
 * The clinic's own cheques («چک‌های پرداختی», decisions/0329, owner's ask 2026-11-13): its chequebooks, the cheques it
 * writes from them to a lab, a supplier or anyone named, and their life until the bank pays them.
 *
 * Rules it guarantees:
 * - a chequebook belongs to one of the clinic's active bank accounts; a leaf (chequebook, serial) is used once, by a
 *   cheque or by a spoiled leaf written off, and only serials inside the book are accepted;
 * - a cheque to a lab pays the lab at once (a `payment` in lab_ledger, as a received cheque passed on does); if it
 *   bounces or is taken back, a `reversal` row puts the lab's debt back;
 * - states move one way: issued → passed | bounced | void; each step is one `cheque_events` row and one audit row,
 *   under the cheque's row lock (chequeStep in cheques.ts).
 * Never: delete a cheque or a chequebook (a book is switched off), or reuse a leaf.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { addDays, isIsoDate, localDate, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { reverseLabCheque } from '../labwork/accounts.js';
import { CHEQUE_EVENT_LABELS, CHEQUE_PAYEE_KINDS, ISSUED_CHEQUE_STATUSES, type ChequeEventKind, type ChequePayeeKind, type IssuedChequeStatus } from '../../../../shared/cheques.js';
import { activeBankAccount } from './bankAccounts.js';
import { addEvent, assertOwnCheque, chequeStep, payeeOf, payeeSchema, refuseKnownSayad, type ChequeStep, type LockedCheque } from './cheques.js';
import { MAX_AMOUNT_RIALS } from './money.js';

/** One chequebook as the page shows it: its account, leaves used and the next free serial (null when full). */
export interface Chequebook {
    id: number;
    account: string;
    bank: string;
    series: string | null;
    first_serial: number;
    sheets: number;
    used: number;
    next_serial: number | null;
    is_active: boolean;
}

const chequebookSchema = z.object({
    bank_account_id: z.coerce.number({ invalid_type_error: 'حساب را انتخاب کنید.' }).int().positive('حساب را انتخاب کنید.'),
    series: z.string().trim().max(20).nullish().transform((v) => v || null),
    first_serial: z
        .union([z.string(), z.number()])
        .transform((v) => latinDigits(String(v)).trim())
        .refine((v) => /^\d{1,15}$/.test(v), 'شمارهٔ نخستین برگ را بنویسید.')
        .transform(Number),
    // Iranian chequebooks come in 10, 25, 50 and 100 leaves; 200 leaves room for any other.
    sheets: z.coerce.number().int().min(1, 'تعداد برگ‌ها را بنویسید.').max(200, 'بیش از ۲۰۰ برگ نیست.'),
});

/** The clinic's chequebooks, active ones first, newest first, with the leaves each has used. */
export async function clinicChequebooks(clinicId: number): Promise<Chequebook[]> {
    const books = await db()
        .selectFrom('chequebooks as k')
        .innerJoin('bank_accounts as b', 'b.id', 'k.bank_account_id')
        .select(['k.id', 'k.series', 'k.first_serial', 'k.sheets', 'k.is_active', 'b.title as account', 'b.bank'])
        .where('k.clinic_id', '=', clinicId)
        .orderBy('k.is_active', 'desc')
        .orderBy('k.id', 'desc')
        .execute();
    if (!books.length) return [];
    const leaves = await db().selectFrom('cheques').select(['chequebook_id', 'serial']).where('clinic_id', '=', clinicId).where('chequebook_id', 'in', books.map((b) => b.id)).execute();
    return books.map((b) => {
        const used = new Set(leaves.filter((l) => l.chequebook_id === b.id).map((l) => Number(l.serial)));
        const first = Number(b.first_serial);
        let next: number | null = null;
        for (let n = first; n < first + b.sheets; n++) {
            if (!used.has(n)) {
                next = n;
                break;
            }
        }
        return { id: b.id, account: b.account, bank: b.bank, series: b.series, first_serial: first, sheets: b.sheets, used: used.size, next_serial: next, is_active: b.is_active === 1 };
    });
}

/**
 * Add a chequebook (`id` null) or switch one on or off (`is_active`; a book's leaves never change once added).
 * Input: bank_account_id (an active account of the clinic), series, first_serial, sheets. Result: its id. Errors: 404
 * another clinic's book; 422 bad input or an inactive account. Side effect: audit `chequebook.saved`.
 */
export async function saveChequebook(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    if (id) {
        const book = await db().selectFrom('chequebooks').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!book) throw new HttpError(404);
        const active = parse(z.object({ is_active: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()) }), input).is_active;
        await db().updateTable('chequebooks').set({ is_active: active ? 1 : 0 }).where('id', '=', id).execute();
        await audit('chequebook.saved', { type: 'clinic', id: clinicId }, { chequebook: id, active });
        return id;
    }
    const v = parse(chequebookSchema, input);
    if (!(await activeBankAccount(clinicId, v.bank_account_id))) throw ValidationError.of('bank_account_id', 'این حساب در فهرست حساب‌های فعال مطب نیست.');
    const saved = Number((await db().insertInto('chequebooks').values({ clinic_id: clinicId, bank_account_id: v.bank_account_id, series: v.series, first_serial: v.first_serial, sheets: v.sheets, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    await audit('chequebook.saved', { type: 'clinic', id: clinicId }, { chequebook: saved, account: v.bank_account_id, sheets: v.sheets });
    return saved;
}

const serialSchema = z
    .union([z.string(), z.number()])
    .transform((v) => latinDigits(String(v)).trim())
    .refine((v) => /^\d{1,15}$/.test(v), 'شمارهٔ برگ را بنویسید.')
    .transform(Number);

const issueSchema = z.intersection(
    payeeSchema,
    z.object({
        chequebook_id: z.coerce.number({ invalid_type_error: 'دسته‌چک را انتخاب کنید.' }).int().positive('دسته‌چک را انتخاب کنید.'),
        serial: serialSchema,
        sayad_id: z
            .string()
            .nullish()
            .transform((v) => (v ? latinDigits(v).replace(/[\s-]/g, '') : null))
            .refine((v) => v === null || /^\d{16}$/.test(v), 'شمارهٔ صیادی ۱۶ رقم است.'),
        amount: z.coerce.number().int().min(1, 'مبلغ را بنویسید.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.'),
        due_on: z.string({ required_error: 'تاریخ سررسید را بنویسید.' }).refine(isIsoDate, 'تاریخ سررسید معتبر نیست.'),
    }),
);

/** The clinic's active chequebook and its account, locked for the leaf about to be used; 422 otherwise. */
async function bookForLeaf(tx: Tx, clinicId: number, chequebookId: number, serial: number) {
    const book = await tx
        .selectFrom('chequebooks as k')
        .innerJoin('bank_accounts as b', 'b.id', 'k.bank_account_id')
        .select(['k.id', 'k.first_serial', 'k.sheets', 'k.bank_account_id', 'b.bank', 'b.branch', 'b.title'])
        .where('k.id', '=', chequebookId)
        .where('k.clinic_id', '=', clinicId)
        .where('k.is_active', '=', 1)
        .forUpdate()
        .executeTakeFirst();
    if (!book) throw ValidationError.of('chequebook_id', 'دسته‌چک را از دسته‌چک‌های فعال مطب انتخاب کنید.');
    const first = Number(book.first_serial);
    if (serial < first || serial >= first + book.sheets) throw ValidationError.of('serial', `برگ‌های این دسته‌چک از ${first} تا ${first + book.sheets - 1} است.`);
    const used = await tx.selectFrom('cheques').select('status').where('chequebook_id', '=', chequebookId).where('serial', '=', String(serial)).executeTakeFirst();
    if (used) throw ValidationError.of('serial', used.status === 'void' ? 'این برگ باطل شده است.' : 'این برگ پیش‌تر صادر شده است.');
    return book;
}

/**
 * «صدور چک»: write a cheque from one of the clinic's chequebooks to a lab (which it pays now), a supplier or anyone
 * named. Input: chequebook_id, serial (a free leaf of the book), sayad_id (optional; the Sayad system gives it when the
 * cheque is registered), amount, due_on, payee_kind and lab_id / supplier_id / payee_name, note. Result: the cheque's
 * id. Errors: 422 a bad field, an inactive book, a used or outside leaf, a known Sayad number, an inactive payee.
 * Side effects: the lab payment, event `issued`, audit `cheque.issued`.
 */
export async function issueCheque(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(issueSchema, input);
    return transaction(async (tx) => {
        const book = await bookForLeaf(tx, clinicId, v.chequebook_id, v.serial);
        if (v.sayad_id) await refuseKnownSayad(tx, clinicId, v.sayad_id);
        const payee = await payeeOf(tx, user, v.amount, `چک مطب، برگ ${v.serial}`, v);
        const r = await tx
            .insertInto('cheques')
            .values({ clinic_id: clinicId, direction: 'out', status: 'issued', sayad_id: v.sayad_id, serial: String(v.serial), bank: book.bank, branch: book.branch, drawer: book.title, amount: v.amount, due_on: v.due_on, bank_account_id: book.bank_account_id, chequebook_id: book.id, payee_kind: v.payee_kind, payee_lab_id: payee.lab_id, payee_supplier_id: payee.supplier_id, payee_name: payee.name, note: v.note, created_by: user.id })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await addEvent(tx, clinicId, id, 'issued', user.id, v.note, { payee: payee.name, due_on: v.due_on });
        await audit('cheque.issued', { type: 'clinic', id: clinicId }, { cheque: id, amount: v.amount, payee_kind: v.payee_kind, due_on: v.due_on }, tx);
        return id;
    });
}

/**
 * «ابطال برگ»: a leaf spoiled before it was handed over (a mistake, a torn leaf), written off so it is never issued.
 * Input: serial, reason. Errors: 404 another clinic's book; 422 a used or outside leaf, no reason. Side effects: a
 * `void` cheque row of amount 0 holding the leaf, event `voided`, audit.
 */
export async function voidLeaf(user: AuthUser, chequebookId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (!(await db().selectFrom('chequebooks').select('id').where('id', '=', chequebookId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(z.object({ serial: serialSchema, reason: reasonText }), input);
    await transaction(async (tx) => {
        const book = await bookForLeaf(tx, clinicId, chequebookId, v.serial);
        const r = await tx
            .insertInto('cheques')
            .values({ clinic_id: clinicId, direction: 'out', status: 'void', serial: String(v.serial), bank: book.bank, branch: book.branch, drawer: book.title, amount: 0, due_on: localDate(), bank_account_id: book.bank_account_id, chequebook_id: book.id, note: v.reason, created_by: user.id })
            .executeTakeFirstOrThrow();
        await addEvent(tx, clinicId, Number(r.insertId), 'voided', user.id, v.reason, { leaf: true });
        await audit('cheque.voided', { type: 'clinic', id: clinicId }, { cheque: Number(r.insertId), chequebook: chequebookId, serial: v.serial }, tx);
    });
}

const reasonText = z.string().trim().min(3, 'دلیل را بنویسید.').max(300);

/** An issued cheque's step (see chequeStep in cheques.ts). */
const step = (user: AuthUser, chequeId: number, s: ChequeStep<IssuedChequeStatus>) => chequeStep(user, chequeId, 'out', ISSUED_CHEQUE_STATUSES, s);

/** A cheque that did not pay a lab after all puts the lab's debt back. */
async function unpayLab(tx: Tx, user: AuthUser, c: LockedCheque, why: string): Promise<void> {
    if (c.payee_kind === 'lab' && c.payee_lab_id) await reverseLabCheque(tx, user, c.payee_lab_id, c.amount, why.slice(0, 300));
}

/** «پاس شد»: the bank paid the cheque from the clinic's account. Errors: 404; 422 not an issued cheque. Side effects: event `passed`, audit. */
export async function passIssuedCheque(user: AuthUser, chequeId: number): Promise<void> {
    await step(user, chequeId, { from: ['issued'], to: 'passed', event: 'passed' });
}

/**
 * «برگشت خورد»: the bank refused the clinic's cheque (the account did not cover it). A lab paid with it is owed again.
 * Input: reason. Errors: 404; 422 no reason or not an issued cheque. Side effects: a lab `reversal` row, event
 * `bounced`, audit.
 */
export async function bounceIssuedCheque(user: AuthUser, chequeId: number, input: unknown): Promise<void> {
    await assertOwnCheque(user, chequeId, 'out');
    const reason = parse(z.object({ reason: reasonText }), input).reason;
    await step(user, chequeId, { from: ['issued'], to: 'bounced', event: 'bounced', note: reason, work: (tx, c) => unpayLab(tx, user, c, `برگشت چک مطب: ${reason}`) });
}

/**
 * «ابطال»: the cheque was taken back unpaid (or replaced by another). A lab paid with it is owed again. Input: reason.
 * Errors: 404; 422 no reason or not an issued cheque. Side effects: a lab `reversal` row, event `voided`, audit.
 */
export async function voidIssuedCheque(user: AuthUser, chequeId: number, input: unknown): Promise<void> {
    await assertOwnCheque(user, chequeId, 'out');
    const reason = parse(z.object({ reason: reasonText }), input).reason;
    await step(user, chequeId, { from: ['issued'], to: 'void', event: 'voided', note: reason, work: (tx, c) => unpayLab(tx, user, c, `ابطال چک مطب: ${reason}`) });
}

/** Which issued cheques the page lists: waiting for the bank, or done (passed, bounced, void). */
export const ISSUED_GROUPS = { open: 'در انتظار پاس شدن', closed: 'پاس‌شده، برگشتی یا باطل' } as const;
export type IssuedGroup = keyof typeof ISSUED_GROUPS;

/**
 * The clinic's issued cheques for «چک‌های پرداختی»: open ones by due date, closed ones newest first (200 at most), each
 * with its payee, book and history. No side effects.
 */
export async function issuedCheques(clinicId: number, group: IssuedGroup, today: IsoDate = localDate()) {
    const q = db()
        .selectFrom('cheques as c')
        .leftJoin('chequebooks as k', 'k.id', 'c.chequebook_id')
        .select(['c.id', 'c.status', 'c.serial', 'c.sayad_id', 'c.bank', 'c.drawer as account', 'c.amount', 'c.due_on', 'c.payee_kind', 'c.payee_name', 'c.note', 'k.series'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.direction', '=', 'out')
        .where('c.status', group === 'open' ? '=' : '!=', 'issued');
    const rows = await (group === 'open' ? q.orderBy('c.due_on').orderBy('c.id') : q.orderBy('c.updated_at', 'desc').orderBy('c.id', 'desc').limit(200)).execute();
    const history = await historyOf(rows.map((r) => r.id));
    return rows.map((r) => ({
        id: r.id,
        status: r.status as IssuedChequeStatus,
        status_label: ISSUED_CHEQUE_STATUSES[r.status as IssuedChequeStatus] ?? r.status,
        serial: r.serial,
        series: r.series,
        sayad_id: r.sayad_id,
        bank: r.bank,
        account: r.account,
        amount: Number(r.amount),
        due_on: r.due_on,
        overdue: r.status === 'issued' && r.due_on < today,
        payee: r.payee_kind ? { kind: r.payee_kind as ChequePayeeKind, kind_label: CHEQUE_PAYEE_KINDS[r.payee_kind as ChequePayeeKind] ?? r.payee_kind, name: r.payee_name } : null,
        note: r.note,
        history: history.get(r.id) ?? [],
    }));
}

async function historyOf(ids: number[]) {
    const out = new Map<number, Array<{ kind: ChequeEventKind; label: string; note: string | null; by: string | null; at: Date }>>();
    if (!ids.length) return out;
    const rows = await db().selectFrom('cheque_events as e').leftJoin('users as u', 'u.id', 'e.created_by').select(['e.cheque_id', 'e.kind', 'e.note', 'e.created_at', 'u.name as by']).where('e.cheque_id', 'in', ids).orderBy('e.id').execute();
    for (const r of rows) {
        const kind = r.kind as ChequeEventKind;
        out.set(r.cheque_id, [...(out.get(r.cheque_id) ?? []), { kind, label: CHEQUE_EVENT_LABELS[kind] ?? r.kind, note: r.note, by: r.by, at: r.created_at }]);
    }
    return out;
}

/** The totals above the list: what the clinic's issued cheques still owe, due within seven days and past due. Rials. */
export async function issuedSummary(clinicId: number, today: IsoDate = localDate()) {
    const rows = await db().selectFrom('cheques').select(['due_on', 'amount']).where('clinic_id', '=', clinicId).where('direction', '=', 'out').where('status', '=', 'issued').execute();
    const sum = (keep: (r: (typeof rows)[number]) => boolean) => rows.filter(keep).reduce((n, r) => n + Number(r.amount), 0);
    const week = addDays(today, 7);
    return { outstanding: sum(() => true), due_week: sum((r) => r.due_on >= today && r.due_on <= week), overdue: sum((r) => r.due_on < today) };
}
