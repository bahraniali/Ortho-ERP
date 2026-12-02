/**
 * «حقوق و دستمزد» (decisions/0337): the year's legal rates, each colleague's contract, advances and loans, and the
 * month's payslips computed from «حضور و غیاب» (calc.ts does the arithmetic), finalised, then paid.
 * Rules it guarantees: a draft is recomputed as often as needed and a final or paid payslip never changes (a final one
 * can go back to draft until it is paid); an advance or loan is taken back only by payslips, never beyond what was
 * given; an advance some payslip took back is never voided; every change is audited with amounts, never with the
 * contract's other details.
 * Never: send the insurance list to Social Security (no access, owner's plan 2026-11-13), pay anyone (recording a
 * payment is a record, the money moves outside), or read another clinic's people.
 */
import { db, transaction } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate, localDate } from '../../lib/time.js';
import { parse, optionalText, z } from '../../lib/validate.js';
import { attendanceSettings } from '../attendance/settings.js';
import { monthReport, monthRange } from '../attendance/report.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { computeSlip, type Contract, type Due, type Line, type Rates, type TaxBracket, type Work, type YearEnd } from './calc.js';

/** How a payslip or an advance was paid out: cash from the till or a bank transfer. */
export const PAYROLL_METHODS = { cash: 'نقد از صندوق', bank: 'واریز بانکی' } as const;
export type PayrollMethod = keyof typeof PAYROLL_METHODS;

/** A payslip's state: computed, checked by finance, paid. */
export const PAYSLIP_STATES = { draft: 'پیش‌نویس', final: 'قطعی', paid: 'پرداخت‌شده' } as const;

/**
 * The labour law's shares, factor and days (7% and 23% insurance, ×1.4 overtime, 220 hours a month, 60 days' pay of
 * «عیدی», 30 of «سنوات» a year); amounts the government sets each year (caps, exemptions, brackets) the clinic sets.
 */
const DEFAULT_RATES: Rates = { child_allowance: 0, worker_insurance_pm: 70, employer_insurance_pm: 230, overtime_factor_pc: 140, month_hours: 220, tax_brackets: [], eidi_days: 60, eidi_cap: null, eidi_tax_free: null, sanavat_days: 30 };

/** The clinic's payroll rates; the law's shares until it saves its own. */
export async function payrollRates(clinicId: number): Promise<Rates> {
    const r = await db().selectFrom('payroll_settings').selectAll().where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!r) return DEFAULT_RATES;
    return { child_allowance: Number(r.child_allowance), worker_insurance_pm: r.worker_insurance_pm, employer_insurance_pm: r.employer_insurance_pm, overtime_factor_pc: r.overtime_factor_pc, month_hours: r.month_hours, tax_brackets: readJson<TaxBracket[]>(r.tax_brackets, []), eidi_days: r.eidi_days, eidi_cap: r.eidi_cap === null ? null : Number(r.eidi_cap), eidi_tax_free: r.eidi_tax_free === null ? null : Number(r.eidi_tax_free), sanavat_days: r.sanavat_days };
}

const rials = z.coerce.number({ invalid_type_error: 'مبلغ را با عدد بنویسید.' }).int().min(0, 'منفی نمی‌شود.').max(1e14);
const ratesSchema = z.object({
    child_allowance: rials,
    worker_insurance_pm: z.coerce.number().int().min(0).max(1000),
    employer_insurance_pm: z.coerce.number().int().min(0).max(1000),
    overtime_factor_pc: z.coerce.number().int().min(100, 'اضافه‌کار کمتر از ساعت عادی نمی‌شود.').max(300),
    month_hours: z.coerce.number().int().min(100).max(300),
    eidi_days: z.coerce.number().int().min(0).max(365),
    eidi_cap: z.preprocess((v) => (v === '' || v === undefined || v === 0 || v === '0' ? null : v), rials.nullable()),
    eidi_tax_free: z.preprocess((v) => (v === '' || v === undefined ? null : v), rials.nullable()),
    sanavat_days: z.coerce.number().int().min(0).max(365),
    tax_brackets: z
        .array(z.object({ up_to: z.preprocess((v) => (v === '' || v === undefined ? null : v), rials.nullable()), pct: z.coerce.number().min(0).max(100) }))
        .max(10)
        .refine((bs) => bs.filter((b) => b.up_to === null).length <= 1, 'فقط پلهٔ آخر بدون سقف است.'),
});

/** Save the rates. Errors: 422. Side effect: audit `payroll.rates`. */
export async function savePayrollRates(user: AuthUser, input: unknown): Promise<void> {
    const v = parse(ratesSchema, input);
    const clinicId = user.clinic!.clinicId;
    const values = { ...v, tax_brackets: toJson(v.tax_brackets), updated_by: user.id, updated_at: new Date() };
    await db().insertInto('payroll_settings').values({ clinic_id: clinicId, ...values }).onDuplicateKeyUpdate(values).execute();
    await audit('payroll.rates', { type: 'clinic', id: clinicId }, { ...v });
}

/** A staff row of the clinic, else 404. */
async function clinicStaff(clinicId: number, staffId: number): Promise<void> {
    if (!(await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
}

const contractSchema = z.object({
    staff_id: z.coerce.number().int().positive(),
    pay_kind: z.enum(['monthly', 'hourly']),
    base: rials.refine((n) => n > 0, 'حقوق پایه را بنویسید.'),
    housing: rials,
    groceries: rials,
    other_allowance: rials,
    children: z.coerce.number().int().min(0).max(20),
    insured: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
});

/** Save a colleague's contract. Errors: 404 another clinic's colleague; 422. Side effect: audit `payroll.contract_saved`. */
export async function saveContract(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(contractSchema, input);
    await clinicStaff(clinicId, v.staff_id);
    const values = { pay_kind: v.pay_kind, base: v.base, housing: v.housing, groceries: v.groceries, other_allowance: v.other_allowance, children: v.children, insured: v.insured ? 1 : 0, updated_by: user.id, updated_at: new Date() };
    await db().insertInto('payroll_contracts').values({ clinic_id: clinicId, staff_id: v.staff_id, ...values }).onDuplicateKeyUpdate(values).execute();
    await audit('payroll.contract_saved', { type: 'staff', id: v.staff_id }, { pay_kind: v.pay_kind, base: v.base });
}

const advanceSchema = z.object({
    staff_id: z.coerce.number().int().positive(),
    kind: z.enum(['advance', 'loan']),
    amount: rials.refine((n) => n > 0, 'مبلغ را بنویسید.'),
    installments: z.coerce.number().int().min(1).max(60).default(1),
    given_on: z.string().refine(isIsoDate, 'روز را انتخاب کنید.'),
    method: z.enum(['cash', 'bank']),
    note: optionalText(200),
});

/** Record an advance or a loan given. Errors: 404, 422. Side effect: audit `payroll.advance_given`. */
export async function giveAdvance(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(advanceSchema, input);
    await clinicStaff(clinicId, v.staff_id);
    if (v.given_on > localDate()) throw ValidationError.of('given_on', 'روزی که هنوز نرسیده ثبت نمی‌شود.');
    const r = await db().insertInto('payroll_advances').values({ clinic_id: clinicId, staff_id: v.staff_id, kind: v.kind, amount: v.amount, installments: v.kind === 'advance' ? 1 : v.installments, given_on: v.given_on, method: v.method, note: v.note || null, created_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('payroll.advance_given', { type: 'staff', id: v.staff_id }, { advance: id, kind: v.kind, amount: v.amount });
    return id;
}

/** Void an advance recorded by mistake. Errors: 404; 422 once a payslip took some back. Side effect: audit `payroll.advance_voided`. */
export async function voidAdvance(user: AuthUser, advanceId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const a = await db().selectFrom('payroll_advances').select(['id', 'staff_id', 'amount', 'voided_at']).where('id', '=', advanceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!a || a.voided_at) throw new HttpError(404);
    if (await db().selectFrom('payslip_repayments').select('advance_id').where('clinic_id', '=', clinicId).where('advance_id', '=', a.id).executeTakeFirst()) throw ValidationError.of('advance', 'از این مبلغ در فیش حقوقی کم شده است؛ باطل نمی‌شود.');
    await db().updateTable('payroll_advances').set({ voided_at: new Date(), voided_by: user.id }).where('id', '=', a.id).execute();
    await audit('payroll.advance_voided', { type: 'staff', id: a.staff_id }, { advance: a.id, amount: Number(a.amount) });
}

/** A colleague's advances and loans with what is still owed. */
export async function openAdvances(clinicId: number, staffId: number | null = null) {
    let q = db()
        .selectFrom('payroll_advances as a')
        .leftJoin('payslip_repayments as r', 'r.advance_id', 'a.id')
        .select(['a.id', 'a.staff_id', 'a.kind', 'a.amount', 'a.installments', 'a.given_on', 'a.method', 'a.note', (eb) => eb.fn.coalesce(eb.fn.sum<number>('r.amount'), eb.lit(0)).as('repaid')])
        .where('a.clinic_id', '=', clinicId)
        .where('a.voided_at', 'is', null)
        .groupBy('a.id')
        .orderBy('a.given_on');
    if (staffId !== null) q = q.where('a.staff_id', '=', staffId);
    const rows = await q.execute();
    return rows.map((a) => ({ id: a.id, staff_id: a.staff_id, kind: a.kind as 'advance' | 'loan', amount: Number(a.amount), installments: a.installments, given_on: String(a.given_on).slice(0, 10), method: a.method, note: a.note, owed: Number(a.amount) - Number(a.repaid) })).filter((a) => a.owed > 0);
}

/** This month's instalment of each open advance or loan: an advance whole, a loan its equal part (the last one the rest). */
const duesOf = (advances: Awaited<ReturnType<typeof openAdvances>>): Due[] =>
    advances.map((a) => ({ advance_id: a.id, label: a.kind === 'advance' ? 'مساعده' : `قسط وام (${a.installments} قسط)`, amount: a.kind === 'advance' ? a.owed : Math.min(a.owed, Math.ceil(a.amount / a.installments)) }));

/** The month's attendance of each colleague, when the clinic keeps it. */
async function monthWork(clinicId: number, month: string): Promise<Map<number, Work> | null> {
    if (!(await attendanceSettings(clinicId)).enabled) return null;
    const report = await monthReport(clinicId, month);
    return new Map(report.people.map((p) => [p.staff_id, { worked_min: p.worked_min, overtime_min: p.overtime_min, absent_days: p.absent_days }]));
}

/**
 * Esfand's share of the year for «عیدی» and «سنوات»: the months of this Persian year with a payslip, this one
 * included; null for any other month.
 */
async function yearEndOf(conn: Parameters<Parameters<typeof transaction>[0]>[0], clinicId: number, staffId: number, month: string): Promise<YearEnd | null> {
    if (!month.endsWith('-12')) return null;
    const year = month.slice(0, 4);
    const before = await conn.selectFrom('payslips').select('month').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).where('month', '>=', `${year}-01`).where('month', '<', month).execute();
    return { months: before.length + 1 };
}

const monthSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'ماه را انتخاب کنید.') });

/**
 * Compute (or recompute) the month's draft payslips for every active colleague with a contract; final and paid
 * payslips are left as they are. Input: month (`1405-08`). Result: how many drafts were written. Errors: 422 a month
 * not begun. Side effects: payslips, their repayments; audit `payroll.computed`.
 */
export async function computeMonth(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const { month } = parse(monthSchema, input);
    if (monthRange(month).from > localDate()) throw ValidationError.of('month', 'این ماه هنوز شروع نشده است.');
    const rates = await payrollRates(clinicId);
    const work = await monthWork(clinicId, month);
    const contracts = await db().selectFrom('payroll_contracts as c').innerJoin('staff as s', 's.id', 'c.staff_id').selectAll('c').where('c.clinic_id', '=', clinicId).where('s.is_active', '=', 1).execute();
    const settled = new Set((await db().selectFrom('payslips').select('staff_id').where('clinic_id', '=', clinicId).where('month', '=', month).where('status', '!=', 'draft').execute()).map((s) => s.staff_id));
    let written = 0;
    for (const c of contracts.filter((x) => !settled.has(x.staff_id))) {
        await transaction(async (tx) => {
            const draft = await tx.selectFrom('payslips').select('id').where('clinic_id', '=', clinicId).where('staff_id', '=', c.staff_id).where('month', '=', month).forUpdate().executeTakeFirst();
            if (draft) await tx.deleteFrom('payslip_repayments').where('payslip_id', '=', draft.id).execute();
            const contract: Contract = { pay_kind: c.pay_kind as Contract['pay_kind'], base: Number(c.base), housing: Number(c.housing), groceries: Number(c.groceries), other_allowance: Number(c.other_allowance), children: c.children, insured: c.insured === 1 };
            const w = work ? (work.get(c.staff_id) ?? { worked_min: 0, overtime_min: 0, absent_days: 0 }) : null;
            const slip = computeSlip(contract, rates, w, duesOf(await openAdvances(clinicId, c.staff_id)), await yearEndOf(tx, clinicId, c.staff_id, month));
            const values = { status: 'draft', items: toJson(slip.lines), attendance: toJson(w), gross: slip.gross, deductions: slip.deductions, net: slip.net, employer_insurance: slip.employer_insurance, created_by: user.id, created_at: new Date() };
            const id = draft ? (await tx.updateTable('payslips').set(values).where('id', '=', draft.id).execute(), draft.id) : Number((await tx.insertInto('payslips').values({ clinic_id: clinicId, staff_id: c.staff_id, month, ...values }).executeTakeFirstOrThrow()).insertId);
            if (slip.repaid.length) await tx.insertInto('payslip_repayments').values(slip.repaid.map((r) => ({ clinic_id: clinicId, payslip_id: id, advance_id: r.advance_id, amount: r.amount }))).execute();
        });
        written++;
    }
    await audit('payroll.computed', { type: 'clinic', id: clinicId }, { month, payslips: written });
    return written;
}

/** A payslip of the clinic, else 404. */
async function slipOf(clinicId: number, id: number) {
    const s = await db().selectFrom('payslips').select(['id', 'staff_id', 'month', 'status', 'net']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return s;
}

/**
 * Move a payslip on: `final` (from draft), back to `draft` (from final, before it is paid), or `paid` (from final,
 * with the method). Errors: 404; 422 a move its state does not allow. Side effect: audit `payroll.<state>`.
 */
export async function moveSlip(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const s = await slipOf(clinicId, id);
    const v = parse(z.object({ to: z.enum(['final', 'draft', 'paid']), method: z.enum(['cash', 'bank']).optional() }), input);
    const from = { final: 'draft', draft: 'final', paid: 'final' }[v.to];
    if (s.status !== from) throw ValidationError.of('status', s.status === 'paid' ? 'این فیش پرداخت شده و دیگر تغییر نمی‌کند.' : v.to === 'paid' ? 'فیش را اول قطعی کنید.' : 'وضعیت این فیش اجازهٔ این کار را نمی‌دهد.');
    if (v.to === 'paid' && !v.method) throw ValidationError.of('method', 'روش پرداخت را انتخاب کنید.');
    const set = v.to === 'final' ? { status: 'final', finalized_at: new Date(), finalized_by: user.id } : v.to === 'draft' ? { status: 'draft', finalized_at: null, finalized_by: null } : { status: 'paid', paid_at: new Date(), paid_by: user.id, paid_method: v.method! };
    await db().updateTable('payslips').set(set).where('id', '=', s.id).where('status', '=', from).execute();
    await audit(`payroll.${v.to}`, { type: 'staff', id: s.staff_id }, { payslip: s.id, month: s.month, net: Number(s.net) });
}

/** The month's board: each active colleague, their contract and payslip, and their open advances. */
export async function payrollBoard(clinicId: number, month: string) {
    const staff = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').leftJoin('payroll_contracts as c', (j) => j.onRef('c.staff_id', '=', 's.id').on('c.clinic_id', '=', clinicId)).select(['s.id', 'u.name', 'c.pay_kind', 'c.base', 'c.housing', 'c.groceries', 'c.other_allowance', 'c.children', 'c.insured']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).orderBy('u.name').execute();
    const slips = await db().selectFrom('payslips').select(['id', 'staff_id', 'status', 'gross', 'deductions', 'net']).where('clinic_id', '=', clinicId).where('month', '=', month).execute();
    const advances = await openAdvances(clinicId);
    return staff.map((s) => ({
        staff_id: s.id,
        name: s.name,
        contract: s.pay_kind ? { pay_kind: s.pay_kind as Contract['pay_kind'], base: Number(s.base), housing: Number(s.housing), groceries: Number(s.groceries), other_allowance: Number(s.other_allowance), children: s.children ?? 0, insured: s.insured === 1 } : null,
        slip: slips.filter((x) => x.staff_id === s.id).map((x) => ({ id: x.id, status: x.status, gross: Number(x.gross), deductions: Number(x.deductions), net: Number(x.net) }))[0] ?? null,
        advances: advances.filter((a) => a.staff_id === s.id),
    }));
}

/** One payslip for its page and print, with the clinic's and the colleague's names. Errors: 404. */
export async function payslip(clinicId: number, id: number) {
    const s = await db().selectFrom('payslips as p').innerJoin('staff as st', 'st.id', 'p.staff_id').innerJoin('users as u', 'u.id', 'st.user_id').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.id', 'p.staff_id', 'p.month', 'p.status', 'p.items', 'p.attendance', 'p.gross', 'p.deductions', 'p.net', 'p.employer_insurance', 'p.finalized_at', 'p.paid_at', 'p.paid_method', 'u.name', 'c.name as clinic']).where('p.id', '=', id).where('p.clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return { id: s.id, staff_id: s.staff_id, name: s.name, clinic: s.clinic, month: s.month, status: s.status, lines: readJson<Line[]>(s.items, []), attendance: readJson<Work | null>(s.attendance, null), gross: Number(s.gross), deductions: Number(s.deductions), net: Number(s.net), employer_insurance: Number(s.employer_insurance), finalized_at: s.finalized_at, paid_at: s.paid_at, paid_method: s.paid_method };
}
