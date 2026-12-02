/**
 * Received cheques («چک‌های دریافتی», decisions/0327, owner's ask 2026-11-13): a cheque a patient gives for an
 * installment, several installments or their account, and its life until the money arrives or the paper goes back.
 *
 * Rules it guarantees:
 * - a cheque is not money yet: the payment rows it stands for are `held`, so the patient's ledger, the till and the
 *   doctors' earnings see nothing until it clears; an installment it covers counts as covered (no overdue lock, no
 *   reminder, no second collection) while it is held;
 * - clearing turns its rows `paid` and writes them to the ledger in one transaction (a plan it settles completes);
 *   bouncing turns them `failed`, so the installments are owed again, and leaves a «پیگیری چک برگشتی» task;
 * - the states move one way: in_hand → deposited | transferred → cleared | bounced; in_hand | bounced → returned; only
 *   a cheque in the safe has its due date extended; each step is one `cheque_events` row and one audit row, under a
 *   row lock;
 * - a cheque passed on to a lab pays the lab at once (a `payment` in lab_ledger); if it bounces the lab's debt comes
 *   back (`reversal`) as well as the patient's (decisions/0328). A supplier or another payee has no account here, so
 *   only the name is kept;
 * - the Sayad number is unique per clinic.
 * Never: delete a cheque or a held row, take a cheque for a visit's fee (a visit is confirmed only by money), or ask the
 * Sayad system anything (the clinic has no access; the desk ticks «در صیاد ثبت شد» itself).
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { addDays, isIsoDate, jalaliLabel, localDate, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { closeTasksOn } from '../tasks/doneWhen.js';
import { createTask } from '../tasks/tasks.js';
import { CHEQUE_EVENT_LABELS, CHEQUE_PAYEE_KINDS, RECEIVED_CHEQUE_STATUSES, type ChequeEventKind, type ChequePayeeKind, type ReceivedChequeStatus } from '../../../../shared/cheques.js';
import { payLabByCheque, reverseLabCheque } from '../labwork/accounts.js';
import { activeBankAccount } from './bankAccounts.js';
import { postPayment } from './ledger.js';
import { completeIfSettled } from './plans.js';

const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const flag = z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean());

/** What the «ثبت دریافت» form asks about a cheque; the amount is the form's own. */
export const chequeFieldsSchema = z.object({
    sayad_id: z
        .string({ required_error: 'شمارهٔ صیادی را بنویسید.' })
        .transform((v) => latinDigits(v).replace(/[\s-]/g, ''))
        .refine((v) => /^\d{16}$/.test(v), 'شمارهٔ صیادی ۱۶ رقم است.'),
    serial: optionalText(30),
    bank: z.string({ required_error: 'بانک را بنویسید.' }).trim().min(2, 'بانک را بنویسید.').max(40),
    branch: optionalText(80),
    drawer: optionalText(120),
    due_on: z.string({ required_error: 'تاریخ سررسید را بنویسید.' }).refine(isIsoDate, 'تاریخ سررسید معتبر نیست.'),
    sayad_registered: flag,
});
export type ChequeFields = z.infer<typeof chequeFieldsSchema>;

/**
 * Write a received cheque in the safe, in the caller's transaction, before its held payment rows name it. Result: the
 * cheque's id. Errors: 422 `sayad_id` already used in this clinic.
 */
export async function receiveCheque(tx: Tx, user: AuthUser, patientId: number, amount: number, c: ChequeFields, note: string | null): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await refuseKnownSayad(tx, clinicId, c.sayad_id);
    const r = await tx
        .insertInto('cheques')
        .values({ clinic_id: clinicId, direction: 'in', status: 'in_hand', sayad_id: c.sayad_id, serial: c.serial, bank: c.bank, branch: c.branch, drawer: c.drawer, amount, due_on: c.due_on, patient_id: patientId, sayad_registered: c.sayad_registered ? 1 : 0, note, created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await addEvent(tx, clinicId, id, 'received', user.id, null, { due_on: c.due_on });
    await audit('cheque.received', { type: 'patient', id: patientId }, { cheque: id, amount, due_on: c.due_on }, tx);
    return id;
}

/** A Sayad number names one cheque in the country: seen here before, it is the same paper. Errors: 422 `sayad_id`. */
export async function refuseKnownSayad(conn: Conn, clinicId: number, sayadId: string): Promise<void> {
    const seen = await conn.selectFrom('cheques').select(['id', 'created_at']).where('clinic_id', '=', clinicId).where('sayad_id', '=', sayadId).executeTakeFirst();
    if (seen) throw ValidationError.of('sayad_id', `این چک در ${jalaliLabel(localDate(seen.created_at))} ثبت شده است.`);
}

/** One step in a cheque's history (`cheque_events`), in the step's transaction. */
export async function addEvent(tx: Tx, clinicId: number, chequeId: number, kind: ChequeEventKind, by: number, note: string | null, data: Record<string, unknown> | null = null): Promise<void> {
    await tx.insertInto('cheque_events').values({ clinic_id: clinicId, cheque_id: chequeId, kind, note, data: data ? toJson(data) : null, created_by: by }).execute();
}

/** A cheque as a step sees it, locked for the step's transaction. */
export interface LockedCheque {
    id: number;
    patient_id: number | null;
    amount: number;
    due_on: string;
    status: string;
    sayad_id: string | null;
    payee_kind: string | null;
    payee_lab_id: number | null;
}

/** What one step of a cheque does: the states it starts from, the state it leaves, its event and its own work. */
export interface ChequeStep<S extends string> {
    from: S[];
    to: S | null;
    event: ChequeEventKind;
    note?: string | null;
    data?: Record<string, unknown>;
    work?: (tx: Tx, c: LockedCheque) => Promise<Record<string, unknown> | void>;
}

/**
 * One step of a cheque, received (`in`) or issued (`out`, issuedCheques.ts): lock it, check it is in one of `from`,
 * run `work`, set `to`, write the event and the audit row. `labels` names the states for the error. Errors: 404
 * another clinic's cheque or one of the other direction; 422 field `cheque` when it is in another state.
 */
export async function chequeStep<S extends string>(user: AuthUser, chequeId: number, direction: 'in' | 'out', labels: Record<S, string>, s: ChequeStep<S>): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const c = await tx.selectFrom('cheques').select(['id', 'patient_id', 'amount', 'due_on', 'status', 'sayad_id', 'payee_kind', 'payee_lab_id']).where('id', '=', chequeId).where('clinic_id', '=', clinicId).where('direction', '=', direction).forUpdate().executeTakeFirst();
        if (!c) throw new HttpError(404);
        const locked: LockedCheque = { ...c, amount: Number(c.amount) };
        if (!s.from.includes(locked.status as S)) throw ValidationError.of('cheque', `این چک «${labels[locked.status as S] ?? locked.status}» است و «${CHEQUE_EVENT_LABELS[s.event]}» برایش ممکن نیست.`);
        const extra = (await s.work?.(tx, locked)) ?? {};
        if (s.to) await tx.updateTable('cheques').set({ status: s.to, updated_at: new Date() }).where('id', '=', chequeId).execute();
        const data = { ...(s.data ?? {}), ...extra };
        await addEvent(tx, clinicId, chequeId, s.event, user.id, s.note ?? null, Object.keys(data).length ? data : null);
        await audit(`cheque.${s.event}`, c.patient_id ? { type: 'patient', id: c.patient_id } : null, { cheque: chequeId, ...data }, tx);
    });
}

/** A received cheque's step (see chequeStep). */
const step = (user: AuthUser, chequeId: number, s: ChequeStep<ReceivedChequeStatus>) => chequeStep(user, chequeId, 'in', RECEIVED_CHEQUE_STATUSES, s);

/**
 * 404 unless the cheque of this direction is this clinic's. Called before the input is read, so another clinic's id
 * answers «not found» rather than a form error that would confirm the id exists.
 */
export async function assertOwnCheque(user: AuthUser, chequeId: number, direction: 'in' | 'out' = 'in'): Promise<void> {
    const found = await db().selectFrom('cheques').select('id').where('id', '=', chequeId).where('clinic_id', '=', user.clinic!.clinicId).where('direction', '=', direction).executeTakeFirst();
    if (!found) throw new HttpError(404);
}

/** The payment rows a cheque stands for that are still waiting for it. */
const heldRows = (tx: Tx, chequeId: number) => tx.selectFrom('payments').select(['id', 'installment_id']).where('cheque_id', '=', chequeId).where('status', '=', 'held').forUpdate().execute();

const depositSchema = z.object({ bank_account_id: z.coerce.number({ invalid_type_error: 'حساب را انتخاب کنید.' }).int().positive('حساب را انتخاب کنید.') });

/**
 * «واگذاری به بانک»: the cheque leaves the safe for one of the clinic's active accounts to collect. Input:
 * `bank_account_id`. Errors: 404 another clinic's cheque; 422 an account that is not this clinic's active one, or a
 * cheque not in the safe. Side effects: event `deposited`, audit `cheque.deposited`.
 */
export async function depositCheque(user: AuthUser, chequeId: number, input: unknown): Promise<void> {
    await assertOwnCheque(user, chequeId);
    const { bank_account_id } = parse(depositSchema, input);
    const account = await activeBankAccount(user.clinic!.clinicId, bank_account_id);
    if (!account) throw ValidationError.of('bank_account_id', 'این حساب در فهرست حساب‌های فعال مطب نیست.');
    await step(user, chequeId, {
        from: ['in_hand'],
        to: 'deposited',
        event: 'deposited',
        data: { bank_account: account.id },
        work: async (tx) => {
            await tx.updateTable('cheques').set({ bank_account_id: account.id }).where('id', '=', chequeId).execute();
        },
    });
}

/**
 * «وصول»: the money arrived. Its held rows become paid now and go to the patient's ledger; a plan they settle is
 * completed; the patient's tasks waiting for a payment close. For a cheque passed on, it means the payee cashed it.
 * Errors: 404; 422 a cheque neither in the safe, at the bank nor passed on. Side effects: the ledger rows and `payment.received` events (postPayment), event `cleared`, audit.
 */
export async function clearCheque(user: AuthUser, chequeId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await step(user, chequeId, {
        from: ['in_hand', 'deposited', 'transferred'],
        to: 'cleared',
        event: 'cleared',
        work: async (tx, c) => {
            const rows = await heldRows(tx, chequeId);
            const now = new Date();
            for (const p of rows) {
                await tx.updateTable('payments').set({ status: 'paid', paid_at: now, reviewed_by: user.id, reviewed_at: now }).where('id', '=', p.id).execute();
                await postPayment(tx, p.id);
            }
            await completePlansOf(tx, rows);
            if (c.patient_id) await closeTasksOn(tx, clinicId, 'payment_recorded', { patientId: c.patient_id, by: user.id });
            return { payments: rows.length };
        },
    });
}

/** Complete each plan whose installments the cleared rows paid, once nothing is left on it. */
async function completePlansOf(tx: Tx, rows: Array<{ installment_id: number | null }>): Promise<void> {
    const installments = [...new Set(rows.map((r) => r.installment_id).filter((id): id is number => id !== null))];
    if (!installments.length) return;
    const plans = await tx.selectFrom('plan_installments as i').innerJoin('payment_plans as p', 'p.id', 'i.plan_id').select(['p.id', 'p.total']).where('i.id', 'in', installments).groupBy(['p.id', 'p.total']).execute();
    for (const p of plans) await completeIfSettled(tx, p.id, p.total);
}

const reasonSchema = z.object({ reason: z.string().trim().min(3, 'دلیل را بنویسید.').max(300) });

/**
 * «برگشت خورد»: the bank refused the cheque. Its held rows fail, so the installments it covered are owed again (and
 * overdue ones lock booking as any overdue installment does), and finance gets a «پیگیری چک برگشتی» task for the
 * patient that closes when money is next recorded for them. A cheque passed on to a lab comes back from the lab: what
 * the clinic owes the lab grows again by its amount. Input: `reason`. Errors: 404; 422 no reason, or a cheque neither
 * in the safe, at the bank nor passed on. Side effects: the task, a lab `reversal` row, event `bounced`, audit.
 */
export async function bounceCheque(user: AuthUser, chequeId: number, input: unknown): Promise<void> {
    await assertOwnCheque(user, chequeId);
    const { reason } = parse(reasonSchema, input);
    const clinicId = user.clinic!.clinicId;
    await step(user, chequeId, {
        from: ['in_hand', 'deposited', 'transferred'],
        to: 'bounced',
        event: 'bounced',
        note: reason,
        work: async (tx, c) => {
            if (c.payee_kind === 'lab' && c.payee_lab_id) await reverseLabCheque(tx, user, c.payee_lab_id, c.amount, `برگشت چک ${c.sayad_id ?? ''}: ${reason}`.slice(0, 300));
            const rows = await heldRows(tx, chequeId);
            if (rows.length) await tx.updateTable('payments').set({ status: 'failed', note: `چک برگشتی: ${reason}`.slice(0, 300) }).where('id', 'in', rows.map((r) => r.id)).execute();
            if (c.patient_id) {
                await createTask(
                    { clinicId, patientId: c.patient_id, category: 'collection', role: 'finance', source: 'data', sourceRef: `cheque:${chequeId}:bounced`, doneWhen: 'payment_recorded', link: `/cheques?patient=${c.patient_id}`, title: 'پیگیری چک برگشتی', body: `مبلغ ${Math.round(c.amount / 10).toLocaleString('fa-IR')} تومان، سررسید ${jalaliLabel(c.due_on)}. دلیل: ${reason}`, createdBy: user.id },
                    tx,
                );
            }
            return { payments: rows.length };
        },
    });
}

/**
 * «استرداد»: the paper goes back to its owner, unpaid: a cheque still in the safe (the patient pays another way, or it
 * was written by mistake) or one that bounced. Held rows are cancelled. Input: `reason`. Errors: 404; 422 no reason,
 * or a cheque at the bank, cleared or already returned. Side effects: event `returned`, audit.
 */
export async function returnCheque(user: AuthUser, chequeId: number, input: unknown): Promise<void> {
    await assertOwnCheque(user, chequeId);
    const { reason } = parse(reasonSchema, input);
    await step(user, chequeId, {
        from: ['in_hand', 'bounced'],
        to: 'returned',
        event: 'returned',
        note: reason,
        work: async (tx) => {
            const rows = await heldRows(tx, chequeId);
            if (rows.length) await tx.updateTable('payments').set({ status: 'cancelled', note: `چک مسترد شد: ${reason}`.slice(0, 300) }).where('id', 'in', rows.map((r) => r.id)).execute();
        },
    });
}

/** Who a cheque goes to: a lab, a supplier or a named payee (transfer here, issue in issuedCheques.ts). */
export const payeeSchema = z
    .object({
        payee_kind: z.enum(Object.keys(CHEQUE_PAYEE_KINDS) as [ChequePayeeKind, ...ChequePayeeKind[]], { errorMap: () => ({ message: 'به چه کسی؟ را انتخاب کنید.' }) }),
        lab_id: z.preprocess((v) => (v === '' || v === 0 || v === '0' ? null : v), z.coerce.number().int().positive().nullish()),
        supplier_id: z.preprocess((v) => (v === '' || v === 0 || v === '0' ? null : v), z.coerce.number().int().positive().nullish()),
        payee_name: optionalText(120),
        note: optionalText(300),
    })
    .superRefine((v, ctx) => {
        if (v.payee_kind === 'lab' && !v.lab_id) ctx.addIssue({ code: 'custom', path: ['lab_id'], message: 'لابراتوار را انتخاب کنید.' });
        if (v.payee_kind === 'supplier' && !v.supplier_id) ctx.addIssue({ code: 'custom', path: ['supplier_id'], message: 'تأمین‌کننده را انتخاب کنید.' });
        if (v.payee_kind === 'other' && (v.payee_name ?? '').length < 2) ctx.addIssue({ code: 'custom', path: ['payee_name'], message: 'نام گیرنده را بنویسید.' });
    });

/**
 * «انتقال به غیر» (decisions/0328): a cheque in the safe is endorsed to someone the clinic owes. To a lab it pays the
 * lab now (a `payment` in lab_ledger, so «حساب لابراتوارها» shows it); to a supplier or another payee only the name is
 * kept. The patient's rows stay held until finance hears it was cashed («وصول شد») or bounced. Input: `payee_kind`
 * (lab | supplier | other), `lab_id` / `supplier_id` / `payee_name`, `note`. Errors: 404; 422 no payee, an inactive
 * or another clinic's lab or supplier, or a cheque not in the safe. Side effects: the lab payment, event
 * `transferred`, audit.
 */
export async function transferCheque(user: AuthUser, chequeId: number, input: unknown): Promise<void> {
    await assertOwnCheque(user, chequeId);
    const v = parse(payeeSchema, input);
    const clinicId = user.clinic!.clinicId;
    await step(user, chequeId, {
        from: ['in_hand'],
        to: 'transferred',
        event: 'transferred',
        note: v.note,
        work: async (tx, c) => {
            const payee = await payeeOf(tx, user, c.amount, `چک صیادی ${c.sayad_id ?? ''}`, v);
            await tx.updateTable('cheques').set({ payee_kind: v.payee_kind, payee_lab_id: payee.lab_id, payee_supplier_id: payee.supplier_id, payee_name: payee.name }).where('id', '=', chequeId).where('clinic_id', '=', clinicId).execute();
            return { payee_kind: v.payee_kind, payee: payee.name };
        },
    });
}

export type Payee = z.infer<typeof payeeSchema>;

/**
 * Check the payee and, for a lab, pay it with the cheque (a `payment` row in lab_ledger). Errors: 422 `lab_id` /
 * `supplier_id` not an active one of the clinic. `label` names the cheque in the lab's statement. Result: the columns to keep on the cheque.
 */
export async function payeeOf(tx: Tx, user: AuthUser, amount: number, label: string, v: Payee): Promise<{ lab_id: number | null; supplier_id: number | null; name: string }> {
    if (v.payee_kind === 'lab') {
        const name = await payLabByCheque(tx, user, v.lab_id!, amount, `${label}${v.note ? ` · ${v.note}` : ''}`.slice(0, 300));
        return { lab_id: v.lab_id!, supplier_id: null, name };
    }
    if (v.payee_kind === 'supplier') {
        const supplier = await tx.selectFrom('suppliers').select('name').where('id', '=', v.supplier_id!).where('clinic_id', '=', user.clinic!.clinicId).where('is_active', '=', 1).executeTakeFirst();
        if (!supplier) throw ValidationError.of('supplier_id', 'تأمین‌کننده را از فهرست تأمین‌کنندگان فعال مطب انتخاب کنید.');
        return { lab_id: null, supplier_id: v.supplier_id!, name: supplier.name };
    }
    return { lab_id: null, supplier_id: null, name: v.payee_name! };
}

const extendSchema = reasonSchema.extend({ due_on: z.string().refine(isIsoDate, 'تاریخ سررسید معتبر نیست.') });

/**
 * «تمدید سررسید»: the owner asked for more time on a cheque still in the safe. Input: `due_on`, `reason`. Errors: 404;
 * 422 the same date, no reason, or a cheque not in the safe. Side effects: event `extended` with the old date, audit.
 */
export async function extendCheque(user: AuthUser, chequeId: number, input: unknown): Promise<void> {
    await assertOwnCheque(user, chequeId);
    const v = parse(extendSchema, input);
    await step(user, chequeId, {
        from: ['in_hand'],
        to: null,
        event: 'extended',
        note: v.reason,
        work: async (tx, c) => {
            if (c.due_on === v.due_on) throw ValidationError.of('due_on', 'تاریخ تازه با سررسید فعلی یکی است.');
            await tx.updateTable('cheques').set({ due_on: v.due_on, updated_at: new Date() }).where('id', '=', chequeId).execute();
            return { from: c.due_on, to: v.due_on };
        },
    });
}

/** Which received cheques the page lists: still open (in the safe, at the bank or passed on), bounced, or done. */
export const CHEQUE_GROUPS = { open: 'جاری', bounced: 'برگشتی', closed: 'وصول یا استرداد شده' } as const;
export type ChequeGroup = keyof typeof CHEQUE_GROUPS;
const OPEN_STATUSES: ReceivedChequeStatus[] = ['in_hand', 'deposited', 'transferred'];
const GROUP_STATUSES: Record<ChequeGroup, ReceivedChequeStatus[]> = { open: OPEN_STATUSES, bounced: ['bounced'], closed: ['cleared', 'returned'] };

/** Due-date windows for open cheques. */
export const DUE_WINDOWS = { all: 'همه', overdue: 'سررسید گذشته', week: 'تا هفت روز آینده' } as const;
export type DueWindow = keyof typeof DUE_WINDOWS;

/**
 * Received cheques of the clinic for «چک‌ها»: one group, optionally one patient and a due window (open cheques only),
 * by due date (closed ones newest first). Each row carries what it pays for and its history.
 */
export async function receivedCheques(clinicId: number, f: { group: ChequeGroup; window?: DueWindow; patientId?: number | null }, today: IsoDate = localDate()) {
    let q = db()
        .selectFrom('cheques as c')
        .leftJoin('patients as p', 'p.id', 'c.patient_id')
        .leftJoin('bank_accounts as b', 'b.id', 'c.bank_account_id')
        .select(['c.id', 'c.status', 'c.sayad_id', 'c.serial', 'c.bank', 'c.branch', 'c.drawer', 'c.amount', 'c.due_on', 'c.sayad_registered', 'c.note', 'c.created_at', 'p.id as patient_id', 'c.payee_kind', 'c.payee_name', 'p.first_name', 'p.last_name', 'b.title as account'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.direction', '=', 'in')
        .where('c.status', 'in', GROUP_STATUSES[f.group]);
    if (f.patientId) q = q.where('c.patient_id', '=', f.patientId);
    if (f.group === 'open' && f.window === 'overdue') q = q.where('c.due_on', '<', today);
    if (f.group === 'open' && f.window === 'week') q = q.where('c.due_on', '<=', addDays(today, 7));
    const rows = await (f.group === 'closed' ? q.orderBy('c.updated_at', 'desc').limit(200) : q.orderBy('c.due_on').orderBy('c.id')).execute();
    const [covers, history] = await Promise.all([coversOf(rows.map((r) => r.id)), historyOf(rows.map((r) => r.id))]);
    return rows.map((r) => ({
        id: r.id,
        status: r.status as ReceivedChequeStatus,
        status_label: RECEIVED_CHEQUE_STATUSES[r.status as ReceivedChequeStatus] ?? r.status,
        sayad_id: r.sayad_id,
        serial: r.serial,
        bank: r.bank,
        branch: r.branch,
        drawer: r.drawer,
        amount: Number(r.amount),
        due_on: r.due_on,
        overdue: OPEN_STATUSES.includes(r.status as ReceivedChequeStatus) && r.due_on < today,
        sayad_registered: r.sayad_registered === 1,
        note: r.note,
        account: r.account,
        payee: r.payee_kind ? { kind: r.payee_kind as ChequePayeeKind, kind_label: CHEQUE_PAYEE_KINDS[r.payee_kind as ChequePayeeKind] ?? r.payee_kind, name: r.payee_name } : null,
        patient: r.patient_id ? { id: r.patient_id, name: `${r.first_name} ${r.last_name}` } : null,
        covers: covers.get(r.id) ?? [],
        history: history.get(r.id) ?? [],
    }));
}

/** What each cheque pays for, in words: «قسط ۳ ارتودنسی» or «حساب بیمار». */
async function coversOf(ids: number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (!ids.length) return out;
    const rows = await db()
        .selectFrom('payments as pay')
        .leftJoin('plan_installments as i', 'i.id', 'pay.installment_id')
        .leftJoin('payment_plans as pl', 'pl.id', 'i.plan_id')
        .select(['pay.cheque_id', 'i.seq', 'pl.title'])
        .where('pay.cheque_id', 'in', ids)
        .orderBy('pay.id')
        .execute();
    for (const r of rows) out.set(r.cheque_id!, [...(out.get(r.cheque_id!) ?? []), r.seq ? `قسط ${r.seq} ${r.title}` : 'حساب بیمار']);
    return out;
}

/** Each cheque's steps, oldest first, with who took them. */
async function historyOf(ids: number[]) {
    const out = new Map<number, Array<{ kind: ChequeEventKind; label: string; note: string | null; data: Record<string, unknown> | null; by: string | null; at: Date }>>();
    if (!ids.length) return out;
    const rows = await db().selectFrom('cheque_events as e').leftJoin('users as u', 'u.id', 'e.created_by').select(['e.cheque_id', 'e.kind', 'e.note', 'e.data', 'e.created_at', 'u.name as by']).where('e.cheque_id', 'in', ids).orderBy('e.id').execute();
    for (const r of rows) {
        const kind = r.kind as ChequeEventKind;
        out.set(r.cheque_id, [...(out.get(r.cheque_id) ?? []), { kind, label: CHEQUE_EVENT_LABELS[kind] ?? r.kind, note: r.note, data: readJson<Record<string, unknown> | null>(r.data, null), by: r.by, at: r.created_at }]);
    }
    return out;
}

/**
 * The totals above the list: open cheques in the safe, at the bank and passed on, those past their due date and those due within
 * seven days. Rials.
 */
export async function chequeSummary(clinicId: number, today: IsoDate = localDate()) {
    const rows = await db().selectFrom('cheques').select(['status', 'due_on', 'amount']).where('clinic_id', '=', clinicId).where('direction', '=', 'in').where('status', 'in', OPEN_STATUSES).execute();
    const sum = (keep: (r: (typeof rows)[number]) => boolean) => rows.filter(keep).reduce((n, r) => n + Number(r.amount), 0);
    const week = addDays(today, 7);
    return {
        in_hand: sum((r) => r.status === 'in_hand'),
        deposited: sum((r) => r.status === 'deposited'),
        transferred: sum((r) => r.status === 'transferred'),
        overdue: sum((r) => r.due_on < today),
        due_week: sum((r) => r.due_on >= today && r.due_on <= week),
    };
}
