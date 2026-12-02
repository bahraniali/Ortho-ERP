/**
 * «حساب‌های بانکی مطب» (decisions/0327): the clinic's own bank accounts, where a received cheque is deposited (and,
 * from step 3, the account the clinic's own cheques are drawn on).
 *
 * Rules: an account is switched off, never deleted, so a cheque keeps naming the account it went to; only active
 * accounts are offered for a new deposit; an IBAN is 24 digits after «IR».
 * Never: read or write another clinic's account; move money (this is a list of names, not a bank connection).
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/** One account as the pages show it. */
export interface BankAccount {
    id: number;
    title: string;
    bank: string;
    branch: string | null;
    account_no: string | null;
    iban: string | null;
    is_active: boolean;
}

const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

const accountSchema = z.object({
    title: z.string().trim().min(2, 'نامی برای حساب بنویسید.').max(80),
    bank: z.string().trim().min(2, 'بانک را بنویسید.').max(40),
    branch: optionalText(80),
    account_no: z
        .string()
        .nullish()
        .transform((v) => (v ? latinDigits(v).replace(/[\s-]/g, '') : null))
        .refine((v) => v === null || /^[\d.]{4,30}$/.test(v), 'شمارهٔ حساب معتبر نیست.'),
    iban: z
        .string()
        .nullish()
        .transform((v) => (v ? latinDigits(v).replace(/[\s-]/g, '').toUpperCase().replace(/^(?!IR)/, 'IR') : null))
        .refine((v) => v === null || /^IR\d{24}$/.test(v), 'شبا ۲۴ رقم بعد از IR است.'),
    is_active: z.preprocess((v) => v === undefined || v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
});

/** The clinic's accounts, active ones first, then by title. */
export async function clinicBankAccounts(clinicId: number): Promise<BankAccount[]> {
    const rows = await db().selectFrom('bank_accounts').select(['id', 'title', 'bank', 'branch', 'account_no', 'iban', 'is_active']).where('clinic_id', '=', clinicId).orderBy('is_active', 'desc').orderBy('title').execute();
    return rows.map((r) => ({ ...r, is_active: r.is_active === 1 }));
}

/**
 * Add an account (`id` absent) or change one, including switching it off. Input: title, bank, branch, account number,
 * IBAN (with or without «IR»), is_active. Result: the account's id. Errors: 404 another clinic's account; 422 bad
 * input. Side effect: audit `bank_account.saved`.
 */
export async function saveBankAccount(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    // Ownership before the form, so another clinic's id answers 404 rather than a form error.
    if (id && !(await db().selectFrom('bank_accounts').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(accountSchema, input);
    const row = { title: v.title, bank: v.bank, branch: v.branch, account_no: v.account_no, iban: v.iban, is_active: v.is_active ? 1 : 0 };
    let saved = id;
    if (saved) {
        await db().updateTable('bank_accounts').set(row).where('id', '=', saved).execute();
    } else {
        saved = Number((await db().insertInto('bank_accounts').values({ ...row, clinic_id: clinicId, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    }
    await audit('bank_account.saved', { type: 'clinic', id: clinicId }, { account: saved, active: v.is_active });
    return saved;
}

/** The clinic's active account `id`, or null when it is not one. */
export async function activeBankAccount(clinicId: number, id: number): Promise<{ id: number; title: string } | null> {
    return (await db().selectFrom('bank_accounts').select(['id', 'title']).where('id', '=', id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst()) ?? null;
}
