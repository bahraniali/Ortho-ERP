/**
 * Dental lab invoices («صورت‌حساب لابراتوار», decisions/0292; owner's decision 2026-11-09): the lab's real bill
 * for jobs that came back, reconciled against the price list on «حساب لابراتوارها».
 *
 * Rules it guarantees:
 * - an invoice names its lab, number (once per lab), date, amount, an optional due day and note, and the
 *   jobs it covers: this lab's jobs that came back and are on no other invoice, each job on one invoice only;
 * - the invoice's amount becomes what is owed for its jobs: each job's part is the amount typed for it, else
 *   the invoice split by the jobs' price-list figures; the difference from the price list is a new ledger row
 *   (`adjust`, one per job, dated when the invoice is recorded), so old rows are never changed;
 * - the lab cost read by earnings and «سود هر درمان» is cost + adjust, so it follows the invoice; dating the
 *   adjustment on the day the invoice is recorded keeps every settled doctor period as it was (a period is
 *   settled only up to yesterday);
 * - a payment may name one invoice; an invoice is «تسویه‌شده» once its payments reach its amount, «بخشی»
 *   before that, else «تسویه‌نشده»; it is overdue when unsettled after its due day;
 * - its photo or PDF is sealed like every file (domain/files) and served only to `labwork.pay`.
 * Side effects: audit `lab_invoice.recorded`, `lab_invoice.file`.
 * Never: edit or delete an invoice or a ledger row, put a job on two invoices, or read another clinic's.
 */
import { sql } from 'kysely';
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { readStored, storeLabInvoiceFile } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';

/** How settled an invoice is, by the payments made against it. */
export const INVOICE_STATUSES = { unpaid: 'تسویه‌نشده', partial: 'بخشی', paid: 'تسویه‌شده' } as const;
export type InvoiceStatus = keyof typeof INVOICE_STATUSES;

/** How many invoices one lab's page lists, newest first. */
const INVOICE_ROWS = 100;
/** How many jobs waiting for an invoice are offered to tick. */
const INVOICEABLE_ROWS = 300;

/** An invoice's status from its amount and what was paid against it. Pure. */
export function invoiceStatus(amount: number, paid: number): InvoiceStatus {
    if (paid >= amount) return 'paid';
    return paid > 0 ? 'partial' : 'unpaid';
}

/** Unsettled after its due day. Pure. */
export const isOverdue = (status: InvoiceStatus, dueOn: string | null, today: string = localDate()): boolean => status !== 'paid' && !!dueOn && dueOn < today;

/**
 * Split an invoice's total over its jobs by their price-list figures (evenly when none has one), in whole
 * rials; the last job takes the rounding so the parts always add up to the total. Pure.
 */
export function allocate(total: number, priced: number[]): number[] {
    if (!priced.length) return [];
    const base = priced.reduce((a, b) => a + b, 0);
    // BigInt: a total times a price can pass 2^53 at the largest amounts allowed.
    const parts = priced.map((p) => Number(base > 0 ? (BigInt(total) * BigInt(p)) / BigInt(base) : BigInt(total) / BigInt(priced.length)));
    parts[parts.length - 1] += total - parts.reduce((a, b) => a + b, 0);
    return parts;
}

/** A lab job's money for the job pages: what it owes (the invoice's part, else its cost) and its invoice. */
export interface JobBilling { amount: number; invoice: { id: number; number: string; status: InvoiceStatus; status_label: string } | null }

/** A job's billing from its row's cost and invoice columns (see jobs.ts `baseQuery`). Pure. */
export function jobBilling(r: { cost: number | string; invoiced: number | string | null; invoice_id: number | null; invoice_number: string | null; invoice_amount: number | string | null; invoice_paid: number | string | null }): JobBilling {
    if (r.invoice_id == null) return { amount: Number(r.cost), invoice: null };
    const status = invoiceStatus(Number(r.invoice_amount ?? 0), Number(r.invoice_paid ?? 0));
    return { amount: Number(r.invoiced ?? 0), invoice: { id: r.invoice_id, number: r.invoice_number ?? '', status, status_label: INVOICE_STATUSES[status] } };
}

/** What has been paid against an invoice: the sum of its payment rows (a subquery on `i.id`). */
const paidOf = sql<number | string | null>`(SELECT SUM(pl.amount) FROM lab_ledger pl WHERE pl.invoice_id = i.id AND pl.kind = 'payment')`;

/** A job of the lab that came back and waits for an invoice, with its price-list figure. */
export interface InvoiceableJob { id: number; title: string; patient: string; received_at: string; priced: number }

/** The lab's jobs that came back and are on no invoice yet, last back first. Throws 404 for another clinic's lab. No side effects. */
export async function invoiceableJobs(clinicId: number, labId: number): Promise<InvoiceableJob[]> {
    await labOf(db(), clinicId, labId);
    const rows = await db()
        .selectFrom('lab_jobs as j')
        .innerJoin('patients as p', 'p.id', 'j.patient_id')
        .leftJoin('lab_ledger as g', (join) => join.onRef('g.job_id', '=', 'j.id').on('g.kind', '=', 'cost'))
        .select(['j.id', 'j.title', 'j.received_at', 'p.first_name', 'p.last_name', 'g.amount as priced'])
        .where('j.clinic_id', '=', clinicId)
        .where('j.lab_id', '=', labId)
        .where('j.received_at', 'is not', null)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('lab_invoice_jobs as ij').select('ij.job_id').whereRef('ij.job_id', '=', 'j.id'))))
        .orderBy('j.received_at', 'desc')
        .orderBy('j.id', 'desc')
        .limit(INVOICEABLE_ROWS)
        .execute();
    return rows.map((r) => ({ id: r.id, title: r.title, patient: `${r.first_name} ${r.last_name}`.trim(), received_at: (r.received_at as Date).toISOString(), priced: Number(r.priced ?? 0) }));
}

/** An invoice as «حساب لابراتوارها» shows it, with its jobs and how far it is settled. */
export interface LabInvoiceView {
    id: number;
    lab: { id: number; name: string };
    number: string;
    issued_on: string;
    due_on: string | null;
    amount: number;
    /** The price list's total of its jobs; `difference` = amount − priced (+ the lab asked more). */
    priced: number;
    difference: number;
    paid: number;
    remaining: number;
    status: InvoiceStatus;
    status_label: string;
    overdue: boolean;
    note: string | null;
    has_file: boolean;
    jobs: Array<{ id: number; title: string; patient: string; priced: number; amount: number }>;
}

/** One lab's invoices, newest first, with their jobs. Throws 404 for another clinic's lab. No side effects. */
export async function labInvoices(clinicId: number, labId: number): Promise<LabInvoiceView[]> {
    await labOf(db(), clinicId, labId);
    return invoiceViews(clinicId, (q) => q.where('i.lab_id', '=', labId).orderBy('i.issued_on', 'desc').orderBy('i.id', 'desc').limit(INVOICE_ROWS));
}

/** Every lab's unsettled invoices past their due day, the oldest due first. No side effects. */
export async function overdueInvoices(clinicId: number): Promise<LabInvoiceView[]> {
    return invoiceViews(clinicId, (q) => q.where('i.due_on', '<', localDate()).where(sql<boolean>`i.amount > COALESCE(${paidOf}, 0)`).orderBy('i.due_on').orderBy('i.id'));
}

function invoiceQuery(clinicId: number) {
    return db()
        .selectFrom('lab_invoices as i')
        .innerJoin('dental_labs as l', 'l.id', 'i.lab_id')
        .select(['i.id', 'i.lab_id', 'l.name as lab_name', 'i.number', 'i.issued_on', 'i.due_on', 'i.amount', 'i.priced', 'i.note', 'i.file_path', paidOf.as('paid')])
        .where('i.clinic_id', '=', clinicId);
}

async function invoiceViews(clinicId: number, narrow: (q: ReturnType<typeof invoiceQuery>) => ReturnType<typeof invoiceQuery>): Promise<LabInvoiceView[]> {
    const rows = await narrow(invoiceQuery(clinicId)).execute();
    if (!rows.length) return [];
    const jobs = await db()
        .selectFrom('lab_invoice_jobs as ij')
        .innerJoin('lab_jobs as j', 'j.id', 'ij.job_id')
        .innerJoin('patients as p', 'p.id', 'j.patient_id')
        .select(['ij.invoice_id', 'j.id', 'j.title', 'p.first_name', 'p.last_name', 'ij.priced', 'ij.amount'])
        .where('ij.clinic_id', '=', clinicId)
        .where('ij.invoice_id', 'in', rows.map((r) => r.id))
        .orderBy('j.id')
        .execute();
    const today = localDate();
    return rows.map((r) => {
        const amount = Number(r.amount);
        const paid = Number(r.paid ?? 0);
        const status = invoiceStatus(amount, paid);
        const dueOn = r.due_on ? String(r.due_on).slice(0, 10) : null;
        return {
            id: r.id,
            lab: { id: r.lab_id, name: r.lab_name },
            number: r.number,
            issued_on: String(r.issued_on).slice(0, 10),
            due_on: dueOn,
            amount,
            priced: Number(r.priced),
            difference: amount - Number(r.priced),
            paid,
            remaining: Math.max(0, amount - paid),
            status,
            status_label: INVOICE_STATUSES[status],
            overdue: isOverdue(status, dueOn, today),
            note: r.note,
            has_file: !!r.file_path,
            jobs: jobs.filter((j) => j.invoice_id === r.id).map((j) => ({ id: j.id, title: j.title, patient: `${j.first_name} ${j.last_name}`.trim(), priced: Number(j.priced), amount: Number(j.amount) })),
        };
    });
}

/** An empty field of the form means no due day. */
const optionalDay = z.preprocess((v) => (v === '' ? null : v), z.string().refine(isIsoDate, 'تاریخ درست نیست.').nullable().optional());
const amountField = z.coerce.number().int().max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.');

const recordSchema = z
    .object({
        number: z.string().trim().min(1, 'شمارهٔ صورت‌حساب را بنویسید.').max(60),
        issued_on: z.string().refine(isIsoDate, 'تاریخ صورت‌حساب را بنویسید.'),
        due_on: optionalDay,
        amount: amountField.min(1, 'مبلغ صورت‌حساب را بنویسید.'),
        note: z.string().trim().max(300).optional(),
        jobs: z
            .array(z.object({ id: z.coerce.number().int().positive(), amount: z.preprocess((v) => (v === '' ? null : v), amountField.min(0).nullable().optional()) }))
            .min(1, 'کارهایی را که این صورت‌حساب دربر دارد انتخاب کنید.')
            .max(INVOICEABLE_ROWS),
    })
    .refine((v) => !v.due_on || v.due_on >= v.issued_on, { path: ['due_on'], message: 'سررسید پیش از تاریخ صورت‌حساب است.' });

/**
 * Record a lab's invoice (`labwork.pay`). Input: number, issued_on, due_on, amount (rials), note, and
 * `jobs` [{id, amount?}]: the jobs it covers, each with its part of the invoice or none (then the invoice
 * is split by their price-list figures; either every job has a part or none). Result: the invoice id.
 * Throws 404 for another clinic's lab; ValidationError `number` (used for this lab), `due_on`, `amount`,
 * `jobs` (a job not this lab's, not back yet or already invoiced; parts that do not add up). Side effects:
 * the invoice and its jobs, one `adjust` ledger row per job whose part differs from its price-list figure,
 * audit `lab_invoice.recorded`.
 */
export async function recordInvoice(user: AuthUser, labId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await labOf(db(), clinicId, labId);
    const v = parse(recordSchema, input);
    const ids = v.jobs.map((j) => j.id);
    if (new Set(ids).size !== ids.length) throw ValidationError.of('jobs', 'یک کار دو بار انتخاب شده است.');
    return transaction(async (tx) => {
        const jobs = await coveredJobs(tx, clinicId, labId, ids);
        if (await tx.selectFrom('lab_invoices').select('id').where('clinic_id', '=', clinicId).where('lab_id', '=', labId).where('number', '=', v.number).executeTakeFirst()) {
            throw ValidationError.of('number', 'صورت‌حسابی با این شماره برای این لابراتوار ثبت شده است.');
        }
        const parts = partsOf(v.amount, v.jobs, jobs);
        const priced = jobs.reduce((sum, j) => sum + j.priced, 0);
        const r = await tx.insertInto('lab_invoices').values({ clinic_id: clinicId, lab_id: labId, number: v.number, issued_on: v.issued_on, due_on: v.due_on ?? null, amount: v.amount, priced, note: v.note || null, created_by: user.id }).executeTakeFirstOrThrow();
        const invoiceId = Number(r.insertId);
        await tx.insertInto('lab_invoice_jobs').values(jobs.map((j, i) => ({ invoice_id: invoiceId, job_id: j.id, clinic_id: clinicId, priced: j.priced, amount: parts[i] }))).execute();
        const adjustments = jobs.map((j, i) => ({ job: j, difference: parts[i] - j.priced })).filter((a) => a.difference !== 0);
        if (adjustments.length) {
            await tx
                .insertInto('lab_ledger')
                .values(adjustments.map((a) => ({ clinic_id: clinicId, lab_id: labId, job_id: a.job.id, invoice_id: invoiceId, kind: 'adjust', amount: Math.abs(a.difference), effect: a.difference, note: `صورت‌حساب ${v.number} · ${a.job.title}`.slice(0, 300), created_by: user.id })))
                .execute();
        }
        await audit('lab_invoice.recorded', { type: 'clinic', id: clinicId }, { invoice: invoiceId, lab: labId, number: v.number, amount: v.amount, priced, jobs: ids }, tx);
        return invoiceId;
    });
}

/** The jobs an invoice is to cover, locked, in the order given, with their price-list figures; throws `jobs` when one cannot be. */
async function coveredJobs(tx: Tx, clinicId: number, labId: number, ids: number[]): Promise<Array<{ id: number; title: string; priced: number }>> {
    const rows = await tx.selectFrom('lab_jobs').select(['id', 'title', 'lab_id', 'received_at']).where('clinic_id', '=', clinicId).where('id', 'in', ids).forUpdate().execute();
    const byId = new Map(rows.map((r) => [r.id, r]));
    // Only work that came back: its price-list cost is already owed, so the invoice can only correct it,
    // never owe it a second time when the work later returns (decided by the development team, 2026-11-09).
    if (ids.some((id) => byId.get(id)?.lab_id !== labId || !byId.get(id)?.received_at)) throw ValidationError.of('jobs', 'فقط کارهای برگشته از همین لابراتوار در صورت‌حساب می‌آیند.');
    const invoiced = await tx.selectFrom('lab_invoice_jobs as ij').innerJoin('lab_invoices as i', 'i.id', 'ij.invoice_id').select(['ij.job_id', 'i.number']).where('ij.job_id', 'in', ids).executeTakeFirst();
    if (invoiced) throw ValidationError.of('jobs', `کار «${byId.get(invoiced.job_id)!.title}» در صورت‌حساب ${invoiced.number} آمده است.`);
    const costs = await tx.selectFrom('lab_ledger').select(['job_id', 'amount']).where('kind', '=', 'cost').where('job_id', 'in', ids).execute();
    const costOf = new Map(costs.map((c) => [c.job_id, Number(c.amount)]));
    return ids.map((id) => ({ id, title: byId.get(id)!.title, priced: costOf.get(id) ?? 0 }));
}

/** Each job's part of the invoice: as typed (all of them, adding up to the total), else split by price. */
function partsOf(total: number, given: Array<{ amount?: number | null }>, jobs: Array<{ priced: number }>): number[] {
    const typed = given.filter((j) => j.amount != null).length;
    if (typed === 0) return allocate(total, jobs.map((j) => j.priced));
    if (typed !== given.length) throw ValidationError.of('jobs', 'مبلغ همهٔ کارها را بنویسید یا هیچ‌کدام را.');
    const parts = given.map((j) => j.amount!);
    if (parts.reduce((a, b) => a + b, 0) !== total) throw ValidationError.of('jobs', 'جمع مبلغ کارها با مبلغ صورت‌حساب برابر نیست.');
    return parts;
}

/** Keep the invoice's photo or PDF, replacing an earlier one. Throws 404, ValidationError `file`. Side effect: audit `lab_invoice.file`. */
export async function attachInvoiceFile(user: AuthUser, id: number, body: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await invoiceOf(db(), clinicId, id);
    const stored = await storeLabInvoiceFile(clinicId, body);
    await db().updateTable('lab_invoices').set({ file_path: stored.path, file_mime: stored.mime }).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    await audit('lab_invoice.file', { type: 'clinic', id: clinicId }, { invoice: id, size: stored.size });
}

/** The invoice's photo or PDF. Throws 404 when there is none or it is another clinic's. No side effects. */
export async function invoiceFile(clinicId: number, id: number): Promise<{ body: Buffer; mime: string; name: string }> {
    const i = await db().selectFrom('lab_invoices').select(['file_path', 'file_mime']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!i?.file_path) throw new HttpError(404);
    const mime = i.file_mime ?? 'application/octet-stream';
    return { body: await readStored(i.file_path), mime, name: `lab-invoice-${id}.${mime === 'application/pdf' ? 'pdf' : 'jpg'}` };
}

/**
 * The invoice a payment to `labId` names, checked: it must be this clinic's and this lab's. Throws
 * ValidationError `invoice_id`. No side effects.
 */
export async function invoiceForPayment(conn: Conn, clinicId: number, labId: number, invoiceId: number): Promise<{ id: number; number: string }> {
    const i = await conn.selectFrom('lab_invoices').select(['id', 'number', 'lab_id']).where('id', '=', invoiceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!i || i.lab_id !== labId) throw ValidationError.of('invoice_id', 'این صورت‌حساب از این لابراتوار نیست.');
    return { id: i.id, number: i.number };
}

async function labOf(conn: Conn, clinicId: number, labId: number): Promise<void> {
    if (!(await conn.selectFrom('dental_labs').select('id').where('id', '=', labId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
}

async function invoiceOf(conn: Conn, clinicId: number, id: number): Promise<void> {
    if (!(await conn.selectFrom('lab_invoices').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
}
