/**
 * The accounting export (phase 4.7, decisions/0079): the patient ledger of a period as journal rows
 * for Sepidar or Hesabfa, which the clinic's accountant imports. The clinic keeps no general ledger
 * of its own (owner's decision 2026-10-27).
 *
 * Rules: every ledger row becomes one balanced pair (debit and credit of the same amount), so the
 * export always balances; a charge or penalty is patients ← income, a discount or forgiveness the
 * opposite, a payment its method's account ← patients, a refund patients ← cash, a reversal the
 * reversed row's pair swapped; account codes are the clinic's own (`clinics.accounting_codes`), with
 * a placeholder until finance sets them; amounts are rials, dates Persian; one voucher per day.
 * The insurers' side (decisions/0225): each insurer has its own receivable account (`insurers.accounting_code`);
 * a claim is that insurer ← income on the day it became owed, the insurer's payment bank ← that insurer on
 * the day it came, and the shortfall at closing patients ← that insurer (it moves the debt, it is not new
 * income).
 * Cheques (decisions/0330): a received cheque is «چک‌های دریافتنی» ← patients on the day it is received; its clearing is
 * bank ← چک‌های دریافتنی (not patients again); passed on, it is payables ← چک‌های دریافتنی and its clearing writes nothing
 * more; a bounce or a return moves it back to the patient (and from the payee first, when it was passed on). The
 * clinic's own cheque is payables ← «چک‌های پرداختنی» when issued, چک‌های پرداختنی ← current bank when it passes, and
 * the issue reversed when it bounces or is voided. The app's patient balance still changes only on clearing; the
 * export follows the accountant's practice of carrying cheques in hand as notes.
 * A charge's line, and its correction's, names its invoice («صورت‌حساب 12», decisions/0262; owner 2026-11-08); a
 * pre-invoice moves no money and is never exported.
 * Payroll (decisions/0337): a payslip, on the day it was made final, is salaries ← each of its parts (net to salaries
 * payable, the worker's insurance and the tax to their payables, the advances taken back to staff advances) and the
 * employer's insurance its expense ← insurance payable; its payment is salaries payable ← the till or the bank; an
 * advance or loan given is staff advances ← the till or the bank. Each colleague's name is on the line.
 * Doctors (decisions/0339): a settlement, on the day it was recorded, is doctors' fees ← each of its parts (net to
 * doctors payable, the tax withheld to its payable, the advances and charges taken off to doctors' advances); each
 * payment is doctors payable ← the till or the bank; an advance given is doctors' advances ← the till or the bank, a
 * charge (a unit's rent) doctors' advances ← its income. The doctor's name is on the line.
 * Never: write to Sepidar or Hesabfa, or change a ledger row.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { daysBetween, isIsoDate, jalaliNumeric, localDate, zonedInstant, addDays, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { LEDGER_KINDS, type LedgerKind } from './ledger.js';
import { METHOD_LABELS } from './payments.js';

/** The accounts a journal row can name. */
export const ACCOUNT_KEYS = { patients: 'حساب‌های دریافتنی بیماران', income: 'درآمد خدمات درمانی', cash: 'صندوق', pos: 'بانک کارت‌خوان', card: 'بانک کارت‌به‌کارت', zarinpal: 'درگاه پرداخت آنلاین', cheque: 'بانک (وصول چک)', insurer_bank: 'بانک (واریز بیمه‌ها)', notes_receivable: 'چک‌های دریافتنی', notes_payable: 'چک‌های پرداختنی', payables: 'حساب‌های پرداختنی (لابراتوار و تأمین‌کنندگان)', bank_current: 'بانک جاری (پاس چک مطب)', salary_expense: 'هزینهٔ حقوق و دستمزد', insurance_expense: 'هزینهٔ بیمهٔ سهم کارفرما', salaries_payable: 'حقوق پرداختنی', insurance_payable: 'حق بیمهٔ پرداختنی', tax_payable: 'مالیات حقوق پرداختنی', staff_advances: 'مساعده و وام کارکنان', doctor_fee_expense: 'هزینهٔ سهم پزشکان', doctors_payable: 'سهم پرداختنی پزشکان', doctor_tax_payable: 'مالیات تکلیفی پرداختنی پزشکان', doctor_advances: 'علی‌الحساب پزشکان', doctor_charges_income: 'درآمد هزینه‌های کسرشده از پزشکان' } as const;
type Account = keyof typeof ACCOUNT_KEYS;

/** The import layouts; the column names follow each program's voucher import sheet (to check with the reference clinic's accountant). */
export const FORMATS = {
    sepidar: { label: 'سپیدار', columns: ['شماره سند', 'تاریخ', 'کد حساب', 'شرح', 'بدهکار', 'بستانکار'] },
    hesabfa: { label: 'حسابفا', columns: ['تاریخ', 'شماره سند', 'شرح سند', 'کد حساب', 'شرح ردیف', 'بدهکار', 'بستانکار'] },
} as const;
type Format = keyof typeof FORMATS;

/** The clinic's codes, each one empty until finance sets it. */
export async function accountingCodes(clinicId: number): Promise<Record<Account, string>> {
    const c = await db().selectFrom('clinics').select('accounting_codes').where('id', '=', clinicId).executeTakeFirst();
    if (!c) throw new HttpError(404);
    const saved = readJson<Partial<Record<Account, string>>>(c.accounting_codes, {});
    return Object.fromEntries((Object.keys(ACCOUNT_KEYS) as Account[]).map((k) => [k, saved[k] ?? ''])) as Record<Account, string>;
}

const codesSchema = z.object(Object.fromEntries((Object.keys(ACCOUNT_KEYS) as Account[]).map((k) => [k, z.string().trim().max(30).regex(/^[\d\-/.]*$/, 'کد حساب فقط رقم است.').default('')])) as Record<Account, z.ZodDefault<z.ZodString>>);

/** Save the clinic's account codes. Errors: 422 a code with letters. Side effect: audit `accounting.codes_saved`. */
export async function saveAccountingCodes(user: AuthUser, input: unknown): Promise<void> {
    const v = parse(codesSchema, input);
    await db().updateTable('clinics').set({ accounting_codes: toJson(v) }).where('id', '=', user.clinic!.clinicId).execute();
    await audit('accounting.codes_saved', { type: 'clinic', id: user.clinic!.clinicId }, {});
}

/** Which accounts a row of this kind debits and credits (for a payment, its method's account). */
function pairOf(kind: Exclude<LedgerKind, 'reversal'>, method: string | null): [Account, Account] {
    if (kind === 'charge' || kind === 'penalty') return ['patients', 'income'];
    if (kind === 'discount' || kind === 'forgiveness') return ['income', 'patients'];
    if (kind === 'refund') return ['patients', 'cash'];
    return [method && method in ACCOUNT_KEYS ? (method as Account) : 'cash', 'patients'];
}

const exportSchema = z
    .object({
        format: z.enum(['sepidar', 'hesabfa'], { errorMap: () => ({ message: 'نرم‌افزار حسابداری را انتخاب کنید.' }) }),
        from: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
        to: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    })
    .refine((v) => v.from <= v.to, { path: ['to'], message: 'پایان بازه پیش از آغاز آن است.' })
    .refine((v) => daysBetween(v.from as IsoDate, v.to as IsoDate) <= 366, { path: ['to'], message: 'بازه حداکثر یک سال است.' });

export interface JournalLine { voucher: number; day: IsoDate; account: string; description: string; debit: number; credit: number }

/** One balanced entry before it is numbered: debit and credit accounts (codes) of one amount. */
interface Entry { at: Date; debit: string; credit: string; description: string; amount: number }

const SHORTFALL_REF = /^claim:(\d+):shortfall$/;

/** The period's journal lines, voucher by voucher (one per day), each entry a debit and a credit. */
export async function journal(clinicId: number, from: IsoDate, to: IsoDate): Promise<JournalLine[]> {
    const codes = await accountingCodes(clinicId);
    const code = (a: Account) => codes[a] || `«${ACCOUNT_KEYS[a]}»`;
    const window = { start: zonedInstant(from, 0), end: zonedInstant(addDays(to, 1), 0) };
    const insurers = await insurerAccounts(clinicId);
    const entries = [...(await ledgerEntries(clinicId, window, code, insurers)), ...(await claimEntries(clinicId, from, to, window, code, insurers)), ...(await chequeEntries(clinicId, window, code)), ...(await payrollEntries(clinicId, window, code)), ...(await doctorEntries(clinicId, window, code))].sort((a, b) => a.at.getTime() - b.at.getTime());
    const days: IsoDate[] = [];
    return entries.flatMap((e) => {
        const day = localDate(e.at);
        if (!days.includes(day)) days.push(day);
        const voucher = days.indexOf(day) + 1;
        return [
            { voucher, day, account: e.debit, description: e.description, debit: e.amount, credit: 0 },
            { voucher, day, account: e.credit, description: e.description, debit: 0, credit: e.amount },
        ];
    });
}

/** Each insurer's receivable account: its own code, else a placeholder naming it. */
async function insurerAccounts(clinicId: number): Promise<Map<number, string>> {
    const rows = await db().selectFrom('insurers').select(['id', 'name', 'accounting_code']).where('clinic_id', '=', clinicId).execute();
    return new Map(rows.map((r) => [r.id, r.accounting_code || `«طلب از بیمه، ${r.name}»`]));
}

/** The insurer a shortfall row moved from, by its claim. */
async function shortfallInsurers(clinicId: number, refs: Array<string | null>): Promise<Map<string, number>> {
    const ids = refs.map((r) => SHORTFALL_REF.exec(r ?? '')?.[1]).filter((x): x is string => !!x).map(Number);
    if (!ids.length) return new Map();
    const rows = await db().selectFrom('insurance_claims').select(['id', 'insurer_id']).where('clinic_id', '=', clinicId).where('id', 'in', ids).execute();
    return new Map(rows.map((r) => [`claim:${r.id}:shortfall`, r.insurer_id]));
}

/** The patient ledger's rows as entries; a shortfall is patients ← its insurer, not new income. */
async function ledgerEntries(clinicId: number, w: { start: Date; end: Date }, code: (a: Account) => string, insurers: Map<number, string>): Promise<Entry[]> {
    const rows = await db()
        .selectFrom('patient_ledger as l')
        .innerJoin('patients as p', 'p.id', 'l.patient_id')
        .leftJoin('payments as pay', 'pay.id', 'l.payment_id')
        .leftJoin('patient_ledger as r', 'r.id', 'l.reverses_id')
        .leftJoin('payments as rpay', 'rpay.id', 'r.payment_id')
        .leftJoin('patient_invoices as inv', (j) => j.onRef('inv.ledger_id', '=', 'l.id').on('inv.series', '=', 'invoice'))
        .select(['l.id', 'l.kind', 'l.amount', 'l.note', 'l.ref', 'l.occurred_at', 'p.first_name', 'p.last_name', 'pay.method', 'pay.cheque_id', 'r.kind as reversed_kind', 'r.ref as reversed_ref', 'rpay.method as reversed_method', 'rpay.cheque_id as reversed_cheque_id', 'inv.number as invoice_no'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.occurred_at', '>=', w.start)
        .where('l.occurred_at', '<', w.end)
        .orderBy('l.occurred_at')
        .orderBy('l.id')
        .execute();
    const shortfalls = await shortfallInsurers(clinicId, rows.flatMap((r) => [r.ref, r.reversed_ref]));
    const passedOn = await transferredCheques(rows.flatMap((r) => [r.cheque_id, r.reversed_cheque_id]));
    // A cleared cheque passed on was settled with the payee when it was passed on (chequeEntries); nothing more here.
    const kept = rows.filter((r) => !passedOn.has((r.kind === 'reversal' ? r.reversed_cheque_id : r.cheque_id) ?? 0));
    return kept.map((r) => {
        const reversal = r.kind === 'reversal';
        const kind = (reversal ? r.reversed_kind : r.kind) as Exclude<LedgerKind, 'reversal'>;
        const from = shortfalls.get((reversal ? r.reversed_ref : r.ref) ?? '');
        const byCheque = (reversal ? r.reversed_cheque_id : r.cheque_id) !== null;
        // A cheque's payment clears the note received, not the patient, who was credited when it was received.
        const [dr, cr] = from ? [code('patients'), insurers.get(from)!] : byCheque && kind === 'payment' ? [code('cheque'), code('notes_receivable')] : pairOf(kind, reversal ? r.reversed_method : r.method).map(code);
        const [debit, credit] = reversal ? [cr, dr] : [dr, cr];
        const label = `${reversal ? 'برگشت ' : ''}${LEDGER_KINDS[kind].label}${kind === 'payment' && r.method ? ` (${METHOD_LABELS[r.method as keyof typeof METHOD_LABELS] ?? r.method})` : ''}`;
        // The invoice number comes right after the label, before the free note, so cutting a long line never loses it (decisions/0262).
        const invoice = r.invoice_no ? ` صورت‌حساب ${r.invoice_no}` : '';
        return { at: new Date(r.occurred_at), debit, credit, amount: Number(r.amount), description: `${label}${invoice} ${r.first_name} ${r.last_name}${r.note ? `، ${r.note}` : ''}`.slice(0, 200) };
    });
}

/** Which of these received cheques were ever passed on. */
async function transferredCheques(ids: Array<number | null>): Promise<Set<number>> {
    const wanted = [...new Set(ids.filter((id): id is number => id !== null))];
    if (!wanted.length) return new Set();
    const rows = await db().selectFrom('cheque_events').select('cheque_id').where('cheque_id', 'in', wanted).where('kind', '=', 'transferred').execute();
    return new Set(rows.map((r) => r.cheque_id));
}

/**
 * The period's cheque steps as entries (see the module's rules): received, passed on, bounced and returned cheques
 * from patients; issued, passed, bounced and voided cheques of the clinic. A spoiled leaf (amount 0) writes nothing.
 */
async function chequeEntries(clinicId: number, w: { start: Date; end: Date }, code: (a: Account) => string): Promise<Entry[]> {
    const rows = await db()
        .selectFrom('cheque_events as e')
        .innerJoin('cheques as c', 'c.id', 'e.cheque_id')
        .leftJoin('patients as p', 'p.id', 'c.patient_id')
        .select(['e.id', 'e.cheque_id', 'e.kind', 'e.created_at', 'c.direction', 'c.amount', 'c.sayad_id', 'c.serial', 'c.payee_name', 'p.first_name', 'p.last_name'])
        .where('e.clinic_id', '=', clinicId)
        .where('e.created_at', '>=', w.start)
        .where('e.created_at', '<', w.end)
        .where('c.amount', '>', 0)
        .orderBy('e.id')
        .execute();
    const earlier = await priorSteps(rows.map((r) => r.cheque_id));
    const out: Entry[] = [];
    for (const r of rows) {
        const at = new Date(r.created_at);
        const amount = Number(r.amount);
        const before = (earlier.get(r.cheque_id) ?? []).filter((x) => x.id < r.id).map((x) => x.kind);
        const entry = (debit: Account, credit: Account, what: string) => out.push({ at, debit: code(debit), credit: code(credit), amount, description: what.slice(0, 200) });
        if (r.direction === 'in') {
            const who = `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim();
            const paper = `چک صیادی ${r.sayad_id ?? ''} ${who}`;
            const wasPassedOn = before.includes('transferred') && !before.includes('bounced');
            if (r.kind === 'received') entry('notes_receivable', 'patients', `دریافت ${paper}`);
            if (r.kind === 'transferred') entry('payables', 'notes_receivable', `انتقال ${paper} به ${r.payee_name ?? ''}`);
            if (r.kind === 'bounced' && wasPassedOn) entry('notes_receivable', 'payables', `برگشت ${paper} از ${r.payee_name ?? ''}`);
            if (r.kind === 'bounced' || (r.kind === 'returned' && !before.includes('bounced'))) entry('patients', 'notes_receivable', `${r.kind === 'bounced' ? 'برگشت' : 'استرداد'} ${paper}`);
        } else {
            const paper = `چک مطب برگ ${r.serial ?? ''} در وجه ${r.payee_name ?? ''}`;
            if (r.kind === 'issued') entry('payables', 'notes_payable', `صدور ${paper}`);
            if (r.kind === 'passed') entry('notes_payable', 'bank_current', `پاس ${paper}`);
            if (r.kind === 'bounced' || r.kind === 'voided') entry('notes_payable', 'payables', `${r.kind === 'bounced' ? 'برگشت' : 'ابطال'} ${paper}`);
        }
    }
    return out;
}

/** Every step of these cheques, to tell what came before a step in the period. */
async function priorSteps(ids: number[]): Promise<Map<number, Array<{ id: number; kind: string }>>> {
    const out = new Map<number, Array<{ id: number; kind: string }>>();
    if (!ids.length) return out;
    const rows = await db().selectFrom('cheque_events').select(['id', 'cheque_id', 'kind']).where('cheque_id', 'in', [...new Set(ids)]).orderBy('id').execute();
    for (const r of rows) out.set(r.cheque_id, [...(out.get(r.cheque_id) ?? []), { id: r.id, kind: r.kind }]);
    return out;
}

/** Claims that became owed in the period (insurer ← income) and the insurers' payments in it (bank ← insurer). */
async function claimEntries(clinicId: number, from: IsoDate, to: IsoDate, w: { start: Date; end: Date }, code: (a: Account) => string, insurers: Map<number, string>): Promise<Entry[]> {
    const claims = await db()
        .selectFrom('insurance_claims as c')
        .innerJoin('insurers as i', 'i.id', 'c.insurer_id')
        .innerJoin('patients as p', 'p.id', 'c.patient_id')
        .select(['c.insurer_id', 'c.amount', 'c.activated_at', 'i.name', 'p.first_name', 'p.last_name'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.status', 'in', ['open', 'submitted', 'closed'])
        .where('c.activated_at', '>=', w.start)
        .where('c.activated_at', '<', w.end)
        .execute();
    const paid = await db()
        .selectFrom('insurance_claim_payments as cp')
        .innerJoin('insurance_claims as c', 'c.id', 'cp.claim_id')
        .innerJoin('insurers as i', 'i.id', 'c.insurer_id')
        .innerJoin('patients as p', 'p.id', 'c.patient_id')
        .select(['c.insurer_id', 'cp.amount', 'cp.received_on', 'i.name', 'p.first_name', 'p.last_name'])
        .where('cp.clinic_id', '=', clinicId)
        .where('cp.received_on', '>=', from)
        .where('cp.received_on', '<=', to)
        .execute();
    return [
        ...claims.map((c) => ({ at: new Date(c.activated_at!), debit: insurers.get(c.insurer_id)!, credit: code('income'), amount: Number(c.amount), description: `طلب از ${c.name} ${c.first_name} ${c.last_name}`.slice(0, 200) })),
        // A payment's day is a date: noon in Tehran keeps it on that day.
        ...paid.map((p) => ({ at: zonedInstant(String(p.received_on).slice(0, 10) as IsoDate, 12 * 60), debit: code('insurer_bank'), credit: insurers.get(p.insurer_id)!, amount: Number(p.amount), description: `واریز ${p.name} ${p.first_name} ${p.last_name}`.slice(0, 200) })),
    ];
}

/** The salary voucher of each payslip made final, its payment, and each advance or loan given (decisions/0337). */
async function payrollEntries(clinicId: number, w: { start: Date; end: Date }, code: (a: Account) => string): Promise<Entry[]> {
    const paidFrom = (method: string | null) => code(method === 'bank' ? 'bank_current' : 'cash');
    const slips = await db()
        .selectFrom('payslips as p')
        .innerJoin('staff as s', 's.id', 'p.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['p.id', 'p.month', 'p.items', 'p.net', 'p.employer_insurance', 'p.finalized_at', 'p.paid_at', 'p.paid_method', 'u.name'])
        .where('p.clinic_id', '=', clinicId)
        .where('p.status', 'in', ['final', 'paid'])
        .where((eb) => eb.or([eb.and([eb('p.finalized_at', '>=', w.start), eb('p.finalized_at', '<', w.end)]), eb.and([eb('p.paid_at', '>=', w.start), eb('p.paid_at', '<', w.end)])]))
        .execute();
    const inWindow = (at: Date | null): at is Date => !!at && at >= w.start && at < w.end;
    const entries: Entry[] = [];
    for (const p of slips) {
        const label = `حقوق ${p.month} ${p.name}`.slice(0, 200);
        if (inWindow(p.finalized_at)) {
            const lines = readJson<Array<{ key: string; kind: string; amount: number }>>(p.items, []).filter((l) => l.kind === 'deduction');
            const part = (credit: Account, amount: number) => amount > 0 && entries.push({ at: p.finalized_at!, debit: code('salary_expense'), credit: code(credit), amount, description: label });
            part('salaries_payable', Number(p.net));
            part('insurance_payable', lines.filter((l) => l.key === 'insurance').reduce((n, l) => n + l.amount, 0));
            part('tax_payable', lines.filter((l) => l.key === 'tax').reduce((n, l) => n + l.amount, 0));
            part('staff_advances', lines.filter((l) => l.key.startsWith('advance:')).reduce((n, l) => n + l.amount, 0));
            if (Number(p.employer_insurance) > 0) entries.push({ at: p.finalized_at!, debit: code('insurance_expense'), credit: code('insurance_payable'), amount: Number(p.employer_insurance), description: `بیمهٔ سهم کارفرما ${p.month} ${p.name}`.slice(0, 200) });
        }
        if (inWindow(p.paid_at) && Number(p.net) > 0) entries.push({ at: p.paid_at, debit: code('salaries_payable'), credit: paidFrom(p.paid_method), amount: Number(p.net), description: `پرداخت ${label}`.slice(0, 200) });
    }
    const advances = await db()
        .selectFrom('payroll_advances as a')
        .innerJoin('staff as s', 's.id', 'a.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['a.kind', 'a.amount', 'a.given_on', 'a.method', 'u.name'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.voided_at', 'is', null)
        .where('a.given_on', '>=', localDate(w.start))
        .where('a.given_on', '<', localDate(w.end))
        .execute();
    for (const a of advances) entries.push({ at: zonedInstant(String(a.given_on).slice(0, 10) as IsoDate, 12 * 60), debit: code('staff_advances'), credit: paidFrom(a.method), amount: Number(a.amount), description: `${a.kind === 'loan' ? 'وام' : 'مساعده'} ${a.name}`.slice(0, 200) });
    return entries;
}

/** Each doctor settlement recorded, its payments, and each advance or charge (decisions/0339). */
async function doctorEntries(clinicId: number, w: { start: Date; end: Date }, code: (a: Account) => string): Promise<Entry[]> {
    const paidFrom = (method: string | null) => code(method === 'bank' ? 'bank_current' : 'cash');
    const noon = (day: unknown) => zonedInstant(String(day).slice(0, 10) as IsoDate, 12 * 60);
    const [fromDay, toDay] = [localDate(w.start), localDate(w.end)];
    const entries: Entry[] = [];
    const settlements = await db()
        .selectFrom('earning_settlements as e')
        .innerJoin('staff as s', 's.id', 'e.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['e.period_from', 'e.period_to', 'e.net', 'e.tax', 'e.deductions', 'e.created_at', 'u.name'])
        .where('e.clinic_id', '=', clinicId)
        .where('e.created_at', '>=', w.start)
        .where('e.created_at', '<', w.end)
        .execute();
    for (const e of settlements) {
        const label = `سهم ${e.name} ${jalali(String(e.period_from) as IsoDate)} تا ${jalali(String(e.period_to) as IsoDate)}`.slice(0, 200);
        const part = (credit: Account, amount: number) => amount > 0 && entries.push({ at: e.created_at, debit: code('doctor_fee_expense'), credit: code(credit), amount, description: label });
        part('doctors_payable', Number(e.net));
        part('doctor_tax_payable', Number(e.tax));
        part('doctor_advances', Number(e.deductions));
    }
    const payments = await db()
        .selectFrom('earning_payments as p')
        .innerJoin('earning_settlements as e', 'e.id', 'p.settlement_id')
        .innerJoin('staff as s', 's.id', 'e.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['p.amount', 'p.method', 'p.paid_on', 'u.name'])
        .where('p.clinic_id', '=', clinicId)
        .where('p.paid_on', '>=', fromDay)
        .where('p.paid_on', '<', toDay)
        .execute();
    for (const p of payments) entries.push({ at: noon(p.paid_on), debit: code('doctors_payable'), credit: paidFrom(p.method), amount: Number(p.amount), description: `پرداخت سهم ${p.name}`.slice(0, 200) });
    const advances = await db()
        .selectFrom('doctor_advances as a')
        .innerJoin('staff as s', 's.id', 'a.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['a.kind', 'a.amount', 'a.given_on', 'a.method', 'a.note', 'u.name'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.voided_at', 'is', null)
        .where('a.given_on', '>=', fromDay)
        .where('a.given_on', '<', toDay)
        .execute();
    for (const a of advances) {
        const charge = a.kind === 'charge';
        entries.push({ at: noon(a.given_on), debit: code('doctor_advances'), credit: charge ? code('doctor_charges_income') : paidFrom(a.method), amount: Number(a.amount), description: `${charge ? 'کسر هزینه' : 'علی‌الحساب'} ${a.name}${a.note ? ` ${a.note}` : ''}`.slice(0, 200) });
    }
    return entries;
}

const jalali = jalaliNumeric;
const cell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

/**
 * The export file. Input: `format` (sepidar | hesabfa), `from` and `to` (the clinic's days, at most a
 * year). Result: a UTF-8 CSV with a BOM (Excel opens it in Persian) and its name. Errors: 422 bad
 * input. Side effect: audit `accounting.exported` (format, period, line count), since the file holds
 * patients' names.
 */
export async function accountingExport(user: AuthUser, input: unknown): Promise<{ name: string; body: string }> {
    const v = parse(exportSchema, input);
    const format = v.format as Format;
    const lines = await journal(user.clinic!.clinicId, v.from as IsoDate, v.to as IsoDate);
    if (!lines.length) throw ValidationError.of('from', 'در این بازه ردیفی در دفتر بیماران، بیمه‌ها، حقوق و سهم پزشکان نیست.');
    const row = (l: JournalLine) =>
        format === 'sepidar'
            ? [l.voucher, jalali(l.day), l.account, l.description, l.debit, l.credit]
            : [jalali(l.day), l.voucher, `دفتر بیماران ${jalali(l.day)}`, l.account, l.description, l.debit, l.credit];
    const body = '﻿' + [FORMATS[format].columns, ...lines.map(row)].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
    await audit('accounting.exported', { type: 'clinic', id: user.clinic!.clinicId }, { format, from: v.from, to: v.to, lines: lines.length });
    return { name: `${format}-${v.from}-${v.to}.csv`, body };
}
