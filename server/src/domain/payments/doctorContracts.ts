/**
 * «قرارداد پزشک» (decisions/0339): each doctor's contract terms beside their share rule (earnings.ts), the money given
 * to them ahead or owed by them, the terms a settlement applies (doctorTerms.ts does the arithmetic), the payments of
 * a settlement's net and the settlement statement finance prints for the doctor's signature.
 * Rules it guarantees:
 * - one doctor's contract terms never overlap; a term a settlement used keeps its money terms and start (it can still
 *   end, not before the last day settled under it, and its text and file can change);
 * - the guaranteed minimum is off unless the contract sets it (owner's decision 2026-11-14);
 * - an advance or charge is taken off only by settlements, never beyond what is owed; once a settlement took some, it
 *   is never voided;
 * - a settlement's payments never add up to more than its net;
 * - every change is audited with its amounts, never with the contract's text.
 * Never: move money (a payment is a record; the money moves outside), change a settlement's figures, or read another
 * clinic's doctors.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate, localDate, type IsoDate } from '../../lib/time.js';
import { optionalText, parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { readStored, storeContractFile } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { settlementTerms, TAX_MODES, type ContractTerms, type DoctorDue, type SettlementTerms, type TaxMode } from './doctorTerms.js';

/** How money reaches a doctor: cash from the till or a bank transfer. */
export const DOCTOR_PAY_METHODS = { cash: 'نقد از صندوق', bank: 'واریز بانکی' } as const;

/** What a doctor's row in «علی‌الحساب و کسورات» is: money given ahead, or a cost they owe the clinic. */
export const DOCTOR_ADVANCE_KINDS = { advance: 'علی‌الحساب', charge: 'کسر هزینه' } as const;

const rials = z.coerce.number({ invalid_type_error: 'مبلغ را با عدد بنویسید.' }).int().min(0, 'منفی نمی‌شود.').max(1e14);
const day = z.string().refine(isIsoDate, 'روز را انتخاب کنید.');
const optionalDay = z.preprocess((v) => (v === '' || v === undefined ? null : v), day.nullable());

/** A doctor of this clinic, else 404 (another clinic's id is not found either). */
async function doctorOf(conn: Conn, clinicId: number, staffId: number): Promise<void> {
    const s = await conn.selectFrom('staff').select('is_clinician').where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    if (!s.is_clinician) throw ValidationError.of('staff_id', 'این فرد پزشک این مطب نیست.');
}

type ContractRow = { id: number; staff_id: number; starts_on: string; ends_on: string | null; fixed_monthly: number; minimum_monthly: number | null; tax_mode: string; tax_bp: number; terms: string | null; file_mime: string | null };

/** A contract row as the pages and the arithmetic read it. */
const contractView = (c: ContractRow) => ({ id: c.id, staff_id: c.staff_id, starts_on: c.starts_on, ends_on: c.ends_on, fixed_monthly: Number(c.fixed_monthly), minimum_monthly: c.minimum_monthly === null ? null : Number(c.minimum_monthly), tax_mode: c.tax_mode as TaxMode, tax_percent: c.tax_bp / 100, tax_bp: c.tax_bp, terms: c.terms, has_file: !!c.file_mime });

/** A doctor's contract as a page shows it. */
export type DoctorContract = ReturnType<typeof contractView>;

const CONTRACT_COLUMNS = ['id', 'staff_id', 'starts_on', 'ends_on', 'fixed_monthly', 'minimum_monthly', 'tax_mode', 'tax_bp', 'terms', 'file_mime'] as const;

/** The clinic's doctor contracts, newest term first; `staffId` narrows them to one doctor. No side effects. */
export async function doctorContracts(clinicId: number, staffId?: number): Promise<DoctorContract[]> {
    let q = db().selectFrom('doctor_contracts').select([...CONTRACT_COLUMNS]).where('clinic_id', '=', clinicId);
    if (staffId) q = q.where('staff_id', '=', staffId);
    return (await q.orderBy('starts_on', 'desc').execute()).map(contractView);
}

/** The contract in force on `day` for a doctor, or null. */
export async function contractOn(conn: Conn, clinicId: number, staffId: number, on: IsoDate): Promise<DoctorContract | null> {
    const c = await conn.selectFrom('doctor_contracts').select([...CONTRACT_COLUMNS]).where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).where('starts_on', '<=', on).where((eb) => eb.or([eb('ends_on', 'is', null), eb('ends_on', '>=', on)])).orderBy('starts_on', 'desc').executeTakeFirst();
    return c ? contractView(c) : null;
}

const contractSchema = z
    .object({
        staff_id: z.coerce.number().int().positive(),
        starts_on: day,
        ends_on: optionalDay,
        fixed_monthly: rials,
        minimum_on: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
        minimum_monthly: z.preprocess((v) => (v === '' || v === undefined || v === null ? 0 : v), rials),
        tax_mode: z.enum(['doctor', 'clinic'], { errorMap: () => ({ message: 'پرداخت مالیات را انتخاب کنید.' }) }),
        tax_percent: z.preprocess((v) => (v === '' || v === undefined || v === null ? 0 : v), z.coerce.number().min(0, 'منفی نمی‌شود.').max(100, 'بیشتر از ۱۰۰ نمی‌شود.')),
        terms: optionalText(5000),
    })
    .refine((v) => !v.ends_on || v.ends_on >= v.starts_on, { path: ['ends_on'], message: 'پایان قرارداد پیش از آغاز آن است.' })
    .refine((v) => !v.minimum_on || v.minimum_monthly > 0, { path: ['minimum_monthly'], message: 'مبلغ حداقل تضمینی را بنویسید.' })
    .refine((v) => v.tax_mode !== 'clinic' || v.tax_percent > 0, { path: ['tax_percent'], message: 'درصد مالیاتی که مطب کم می‌کند را بنویسید.' });

/** The last day a settlement used this contract, or null. */
async function lastSettledUnder(conn: Conn, contractId: number): Promise<IsoDate | null> {
    const r = await conn.selectFrom('earning_settlements').select((e) => e.fn.max('period_to').as('to')).where('contract_id', '=', contractId).executeTakeFirst();
    return r?.to ? String(r.to) : null;
}

/** 422 when [starts_on, ends_on] overlaps another term of the doctor's. */
async function refuseOverlap(conn: Conn, clinicId: number, staffId: number, startsOn: IsoDate, endsOn: IsoDate | null, exceptId: number | null): Promise<void> {
    let q = conn.selectFrom('doctor_contracts').select('id').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).where((eb) => eb.or([eb('ends_on', 'is', null), eb('ends_on', '>=', startsOn)]));
    if (endsOn) q = q.where('starts_on', '<=', endsOn);
    if (exceptId) q = q.where('id', '!=', exceptId);
    if (await q.executeTakeFirst()) throw ValidationError.of('starts_on', 'این دوره با قرارداد دیگری از همین پزشک هم‌پوشانی دارد؛ اول آن را پایان دهید.');
}

/**
 * Save a doctor's contract term: a new one (`id` null) or a change to one. Input: staff_id, starts_on, ends_on
 * (empty: open-ended), fixed_monthly, minimum_on + minimum_monthly (the guaranteed minimum, off by default),
 * tax_mode ('doctor' | 'clinic') + tax_percent (when the clinic withholds), terms. Result: the contract's id.
 * Errors: 404 another clinic's doctor or contract; 422 invalid input, an overlap, or a change a settlement forbids.
 * Side effect: audit `doctor_contract.saved`.
 */
export async function saveDoctorContract(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const existing = id ? await db().selectFrom('doctor_contracts').select([...CONTRACT_COLUMNS]).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst() : null;
    if (id && !existing) throw new HttpError(404);
    const v = parse(contractSchema, input);
    await doctorOf(db(), clinicId, v.staff_id);
    const values = { starts_on: v.starts_on, ends_on: v.ends_on, fixed_monthly: v.fixed_monthly, minimum_monthly: v.minimum_on ? v.minimum_monthly : null, tax_mode: v.tax_mode, tax_bp: v.tax_mode === 'clinic' ? Math.round(v.tax_percent * 100) : 0, terms: v.terms || null };
    if (existing) {
        if (existing.staff_id !== v.staff_id) throw ValidationError.of('staff_id', 'قرارداد به پزشک دیگری منتقل نمی‌شود.');
        const settled = await lastSettledUnder(db(), existing.id);
        if (settled) {
            const was = contractView(existing);
            if (was.starts_on !== values.starts_on || was.fixed_monthly !== values.fixed_monthly || was.minimum_monthly !== values.minimum_monthly || was.tax_mode !== values.tax_mode || was.tax_bp !== values.tax_bp) {
                throw ValidationError.of('fixed_monthly', 'با این قرارداد تسویه شده است؛ مبلغ‌ها، مالیات و آغاز آن تغییر نمی‌کند. آن را پایان دهید و قرارداد تازه‌ای از روز بعد ثبت کنید.');
            }
            if (values.ends_on && values.ends_on < settled) throw ValidationError.of('ends_on', 'تا این روز با این قرارداد تسویه شده است؛ پایان آن زودتر نمی‌شود.');
        }
    }
    await refuseOverlap(db(), clinicId, v.staff_id, values.starts_on, values.ends_on, existing?.id ?? null);
    let contractId = existing?.id ?? 0;
    if (existing) await db().updateTable('doctor_contracts').set({ ...values, updated_at: new Date() }).where('id', '=', existing.id).execute();
    else contractId = Number((await db().insertInto('doctor_contracts').values({ clinic_id: clinicId, staff_id: v.staff_id, ...values, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    await audit('doctor_contract.saved', { type: 'staff', id: v.staff_id }, { contract: contractId, starts_on: values.starts_on, ends_on: values.ends_on, fixed_monthly: values.fixed_monthly, minimum_monthly: values.minimum_monthly, tax_mode: values.tax_mode, tax_bp: values.tax_bp });
    return contractId;
}

/** A contract of the clinic, else 404. */
async function contractRow(clinicId: number, id: number) {
    const c = await db().selectFrom('doctor_contracts').select(['id', 'staff_id', 'file_path', 'file_mime']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!c) throw new HttpError(404);
    return c;
}

/** Keep the signed contract's photo or PDF, replacing an earlier one. Errors: 404; 422 `file`. Side effect: audit `doctor_contract.file`. */
export async function attachContractFile(user: AuthUser, id: number, body: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const c = await contractRow(clinicId, id);
    const stored = await storeContractFile(clinicId, body);
    await db().updateTable('doctor_contracts').set({ file_path: stored.path, file_mime: stored.mime }).where('id', '=', c.id).execute();
    await audit('doctor_contract.file', { type: 'staff', id: c.staff_id }, { contract: c.id, size: stored.size });
}

/** The signed contract's photo or PDF. Errors: 404 when there is none or it is another clinic's. No side effects. */
export async function contractFile(clinicId: number, id: number): Promise<{ body: Buffer; mime: string; name: string }> {
    const c = await contractRow(clinicId, id);
    if (!c.file_path) throw new HttpError(404);
    const mime = c.file_mime ?? 'application/octet-stream';
    return { body: await readStored(c.file_path), mime, name: `doctor-contract-${c.id}.${mime === 'application/pdf' ? 'pdf' : 'jpg'}` };
}

const advanceSchema = z
    .object({
        staff_id: z.coerce.number().int().positive(),
        kind: z.enum(['advance', 'charge']),
        amount: rials.refine((n) => n > 0, 'مبلغ را بنویسید.'),
        given_on: day,
        method: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.enum(['cash', 'bank']).optional()),
        note: optionalText(200),
    })
    .refine((v) => v.kind === 'charge' || !!v.method, { path: ['method'], message: 'روش پرداخت را انتخاب کنید.' });

/**
 * Record money given to a doctor ahead (`advance`, with its method) or a cost they owe (`charge`). Result: its id.
 * Errors: 404 another clinic's doctor; 422. Side effect: audit `doctor_advance.given`.
 */
export async function giveDoctorAdvance(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(advanceSchema, input);
    await doctorOf(db(), clinicId, v.staff_id);
    if (v.given_on > localDate()) throw ValidationError.of('given_on', 'روزی که هنوز نرسیده ثبت نمی‌شود.');
    const r = await db().insertInto('doctor_advances').values({ clinic_id: clinicId, staff_id: v.staff_id, kind: v.kind, amount: v.amount, given_on: v.given_on, method: v.kind === 'advance' ? v.method! : null, note: v.note || null, created_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('doctor_advance.given', { type: 'staff', id: v.staff_id }, { advance: id, kind: v.kind, amount: v.amount });
    return id;
}

/** Void an advance or charge recorded by mistake. Errors: 404; 422 once a settlement took some off. Side effect: audit `doctor_advance.voided`. */
export async function voidDoctorAdvance(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const a = await db().selectFrom('doctor_advances').select(['id', 'staff_id', 'amount', 'voided_at']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!a || a.voided_at) throw new HttpError(404);
    if (await db().selectFrom('doctor_advance_repayments').select('id').where('advance_id', '=', a.id).executeTakeFirst()) throw ValidationError.of('advance', 'از این مبلغ در تسویه کم شده است؛ باطل نمی‌شود.');
    await db().updateTable('doctor_advances').set({ voided_at: new Date(), voided_by: user.id }).where('id', '=', a.id).execute();
    await audit('doctor_advance.voided', { type: 'staff', id: a.staff_id }, { advance: a.id, amount: Number(a.amount) });
}

/** The doctors' advances and charges still owed, oldest first; `staffId` narrows them to one doctor. No side effects. */
export async function openDoctorAdvances(conn: Conn, clinicId: number, staffId?: number) {
    let q = conn
        .selectFrom('doctor_advances as a')
        .leftJoin('doctor_advance_repayments as r', 'r.advance_id', 'a.id')
        .select(['a.id', 'a.staff_id', 'a.kind', 'a.amount', 'a.given_on', 'a.method', 'a.note', (eb) => eb.fn.coalesce(eb.fn.sum<number>('r.amount'), eb.lit(0)).as('repaid')])
        .where('a.clinic_id', '=', clinicId)
        .where('a.voided_at', 'is', null)
        .groupBy('a.id')
        .orderBy('a.given_on')
        .orderBy('a.id');
    if (staffId) q = q.where('a.staff_id', '=', staffId);
    const rows = await q.execute();
    return rows.map((a) => ({ id: a.id, staff_id: a.staff_id, kind: a.kind as keyof typeof DOCTOR_ADVANCE_KINDS, amount: Number(a.amount), given_on: String(a.given_on), method: a.method, note: a.note, owed: Number(a.amount) - Number(a.repaid) })).filter((a) => a.owed > 0);
}

/**
 * The contract terms and deductions of a doctor's settlement of [from, to] with `share` from the earning rules: the
 * contract in force on `to` (null: none), and what is still owed. Call it inside the settlement's transaction, after
 * locking the doctor. No side effects.
 */
export async function termsFor(conn: Conn, clinicId: number, staffId: number, from: IsoDate, to: IsoDate, share: number): Promise<{ contract: DoctorContract | null; terms: SettlementTerms }> {
    const contract = await contractOn(conn, clinicId, staffId, to);
    const dues: DoctorDue[] = (await openDoctorAdvances(conn, clinicId, staffId)).map((a) => ({ advance_id: a.id, owed: a.owed }));
    const money: ContractTerms | null = contract && { starts_on: contract.starts_on, ends_on: contract.ends_on, fixed_monthly: contract.fixed_monthly, minimum_monthly: contract.minimum_monthly, tax_mode: contract.tax_mode, tax_bp: contract.tax_bp };
    return { contract, terms: settlementTerms(share, money, from, to, dues) };
}

/** Write what a settlement took off each advance or charge. */
export async function recordRepayments(conn: Conn, clinicId: number, settlementId: number, repaid: SettlementTerms['repaid']): Promise<void> {
    if (repaid.length) await conn.insertInto('doctor_advance_repayments').values(repaid.map((r) => ({ clinic_id: clinicId, settlement_id: settlementId, advance_id: r.advance_id, amount: r.amount }))).execute();
}

/** What has been paid of each settlement, by id. No side effects. */
export async function paidOfSettlements(ids: number[]): Promise<Map<number, number>> {
    if (!ids.length) return new Map();
    const rows = await db().selectFrom('earning_payments').select(['settlement_id', (eb) => eb.fn.sum<number>('amount').as('paid')]).where('settlement_id', 'in', ids).groupBy('settlement_id').execute();
    return new Map(rows.map((r) => [r.settlement_id, Number(r.paid)]));
}

/**
 * One settlement for its page and print: the share's figures, the contract's parts, the tax, each advance or charge
 * taken off, the payments and what is left. `staffId` limits it to that doctor's own (their «کارکرد من»). Errors: 404.
 */
export async function settlementStatement(clinicId: number, id: number, staffId?: number) {
    let q = db()
        .selectFrom('earning_settlements as e')
        .innerJoin('staff as s', 's.id', 'e.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .innerJoin('users as by', 'by.id', 'e.created_by')
        .innerJoin('clinics as c', 'c.id', 'e.clinic_id')
        .leftJoin('earning_rules as r', 'r.id', 'e.rule_id')
        .select(['e.id', 'e.staff_id', 'u.name', 'c.name as clinic', 'e.period_from', 'e.period_to', 'e.billed', 'e.collected', 'e.materials', 'e.lab_cost', 'e.amount', 'e.contract_id', 'e.fixed', 'e.top_up', 'e.tax_mode', 'e.tax', 'e.deductions', 'e.net', 'e.note', 'e.created_at', 'by.name as settled_by', 'r.version as rule_version'])
        .where('e.id', '=', id)
        .where('e.clinic_id', '=', clinicId);
    if (staffId) q = q.where('e.staff_id', '=', staffId);
    const e = await q.executeTakeFirst();
    if (!e) throw new HttpError(404);
    const repaid = await db().selectFrom('doctor_advance_repayments as r').innerJoin('doctor_advances as a', 'a.id', 'r.advance_id').select(['r.amount', 'a.kind', 'a.given_on', 'a.note']).where('r.settlement_id', '=', e.id).orderBy('r.id').execute();
    const payments = await db().selectFrom('earning_payments as p').innerJoin('users as u', 'u.id', 'p.created_by').select(['p.id', 'p.amount', 'p.method', 'p.paid_on', 'p.note', 'u.name as by']).where('p.settlement_id', '=', e.id).orderBy('p.id').execute();
    const paid = payments.reduce((sum, p) => sum + Number(p.amount), 0);
    const net = Number(e.net);
    return {
        id: e.id, staff_id: e.staff_id, name: e.name, clinic: e.clinic, period_from: e.period_from, period_to: e.period_to, note: e.note, created_at: e.created_at, settled_by: e.settled_by, rule_version: e.rule_version,
        billed: Number(e.billed), collected: Number(e.collected), materials: Number(e.materials), lab_cost: Number(e.lab_cost),
        share: Number(e.amount), fixed: Number(e.fixed), top_up: Number(e.top_up), tax_mode: e.tax_mode as TaxMode | null, tax: Number(e.tax), deductions: Number(e.deductions), net,
        has_contract: e.contract_id !== null,
        repaid: repaid.map((r) => ({ amount: Number(r.amount), label: DOCTOR_ADVANCE_KINDS[r.kind as keyof typeof DOCTOR_ADVANCE_KINDS] ?? r.kind, given_on: String(r.given_on), note: r.note })),
        payments: payments.map((p) => ({ id: p.id, amount: Number(p.amount), method: p.method, paid_on: String(p.paid_on), note: p.note, by: p.by })),
        paid, left: net - paid,
    };
}

const paymentSchema = z.object({ amount: rials.refine((n) => n > 0, 'مبلغ را بنویسید.'), method: z.enum(['cash', 'bank'], { errorMap: () => ({ message: 'روش پرداخت را انتخاب کنید.' }) }), paid_on: day, note: optionalText(200) });

/**
 * Record a payment of a settlement's net, whole or a part. Errors: 404 another clinic's settlement; 422 more than
 * what is left, or a day not yet come. Side effect: audit `earning.paid`.
 */
export async function paySettlement(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (!(await db().selectFrom('earning_settlements').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(paymentSchema, input);
    if (v.paid_on > localDate()) throw ValidationError.of('paid_on', 'روزی که هنوز نرسیده ثبت نمی‌شود.');
    await transaction(async (tx) => {
        // Two clicks at once: the second waits here and then sees the first payment in what is left.
        const e = await tx.selectFrom('earning_settlements').select(['id', 'staff_id', 'net']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
        const paid = await tx.selectFrom('earning_payments').select((eb) => eb.fn.coalesce(eb.fn.sum<number>('amount'), eb.lit(0)).as('paid')).where('settlement_id', '=', e.id).executeTakeFirstOrThrow();
        const left = Number(e.net) - Number(paid.paid);
        if (v.amount > left) throw ValidationError.of('amount', left > 0 ? 'بیشتر از ماندهٔ این تسویه است.' : 'این تسویه کامل پرداخت شده است.');
        const r = await tx.insertInto('earning_payments').values({ clinic_id: clinicId, settlement_id: e.id, amount: v.amount, method: v.method, paid_on: v.paid_on, note: v.note || null, created_by: user.id }).executeTakeFirstOrThrow();
        await audit('earning.paid', { type: 'staff', id: e.staff_id }, { settlement: e.id, payment: Number(r.insertId), amount: v.amount, method: v.method }, tx);
    });
}


/**
 * What «کارکرد پزشکان» and the doctor's «مالی» show beside the board: the contracts, the advances and charges still
 * owed, and the choices the forms offer. `staffId` narrows it to one doctor. No side effects.
 */
export async function contractsPanel(clinicId: number, staffId?: number) {
    const [contracts, advances] = await Promise.all([doctorContracts(clinicId, staffId), openDoctorAdvances(db(), clinicId, staffId)]);
    return { contracts, advances, tax_modes: TAX_MODES, methods: DOCTOR_PAY_METHODS, advance_kinds: DOCTOR_ADVANCE_KINDS };
}
