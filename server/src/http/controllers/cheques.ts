/**
 * «چک‌ها» (decisions/0327–0329): the received cheques by group and due window, the steps finance takes on each, the
 * clinic's bank accounts, and «چک‌های پرداختی»: its chequebooks and the cheques it writes. Every rule is in
 * domain/payments/cheques.ts, issuedCheques.ts and bankAccounts.ts; this layer reads the request and answers.
 */
import type { Request, Response } from 'express';
import { BANK_SUGGESTIONS, CHEQUE_PAYEE_KINDS } from '../../../../shared/cheques.js';
import { clinicBankAccounts, saveBankAccount } from '../../domain/payments/bankAccounts.js';
import { bounceCheque, CHEQUE_GROUPS, chequeSummary, clearCheque, depositCheque, DUE_WINDOWS, extendCheque, receivedCheques, returnCheque, transferCheque, type ChequeGroup, type DueWindow } from '../../domain/payments/cheques.js';
import { db } from '../../db/index.js';
import { bounceIssuedCheque, clinicChequebooks, issueCheque, issuedCheques, issuedSummary, ISSUED_GROUPS, passIssuedCheque, saveChequebook, voidIssuedCheque, voidLeaf, type IssuedGroup } from '../../domain/payments/issuedCheques.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

const pick = <T extends string>(v: unknown, keys: Record<T, string>, fallback: T): T => (typeof v === 'string' && v in keys ? (v as T) : fallback);

/**
 * GET /cheques?group=open|bounced|closed&window=all|overdue|week&patient= — the list, the totals above it, the
 * clinic's accounts (for «واگذاری به بانک»), its active labs and suppliers (for «انتقال به غیر») and whether this person may take the steps (`payments.review`) or manage
 * the accounts (`payments.adjust`).
 */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const group = pick<ChequeGroup>(req.query.group, CHEQUE_GROUPS, 'open');
    const window = pick<DueWindow>(req.query.window, DUE_WINDOWS, 'all');
    const patientId = Number(req.query.patient) || null;
    const patient = patientId ? await db().selectFrom('patients').select(['id', 'first_name', 'last_name']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst() : null;
    await render(req, res, 'Payments/Cheques', {
        cheques: await receivedCheques(clinicId, { group, window, patientId: patient?.id ?? null }),
        summary: await chequeSummary(clinicId),
        accounts: await clinicBankAccounts(clinicId),
        ...(await payees(clinicId)),
        group,
        window,
        patient: patient ? { id: patient.id, name: `${patient.first_name} ${patient.last_name}` } : null,
        groups: CHEQUE_GROUPS,
        windows: DUE_WINDOWS,
        banks: BANK_SUGGESTIONS,
        can_act: req.user().can('payments.review'),
        can_manage_accounts: req.user().can('payments.adjust'),
        can_issue: req.user().can('payments.review'),
    });
}

/** POST /cheques/:cheque/deposit — to one of the clinic's active accounts. Audited. */
export async function deposit(req: Request, res: Response) {
    await depositCheque(req.user(), idParam(req, 'cheque'), body(req));
    flash(req, { success: 'چک به بانک واگذار شد.' });
    back(req, res);
}

/** POST /cheques/:cheque/clear — the money arrived; its payments go to the patient's account. Audited. */
export async function clear(req: Request, res: Response) {
    await clearCheque(req.user(), idParam(req, 'cheque'));
    flash(req, { success: 'وصول چک ثبت شد و مبلغ به حساب بیمار رفت.' });
    back(req, res);
}

/** POST /cheques/:cheque/bounce — refused by the bank, with the reason; a follow-up task is made. Audited. */
export async function bounce(req: Request, res: Response) {
    await bounceCheque(req.user(), idParam(req, 'cheque'), body(req));
    flash(req, { success: 'برگشت چک ثبت شد و کار پیگیری آن ساخته شد.' });
    back(req, res);
}

/** POST /cheques/:cheque/return — the paper went back to its owner, with the reason. Audited. */
export async function giveBack(req: Request, res: Response) {
    await returnCheque(req.user(), idParam(req, 'cheque'), body(req));
    flash(req, { success: 'استرداد چک ثبت شد.' });
    back(req, res);
}

/** POST /cheques/:cheque/transfer — passed on to a lab (which it pays), a supplier or another payee. Audited. */
export async function transfer(req: Request, res: Response) {
    await transferCheque(req.user(), idParam(req, 'cheque'), body(req));
    flash(req, { success: 'انتقال چک ثبت شد.' });
    back(req, res);
}

/** POST /cheques/:cheque/extend — a new due date, with the reason. Audited. */
export async function extend(req: Request, res: Response) {
    await extendCheque(req.user(), idParam(req, 'cheque'), body(req));
    flash(req, { success: 'سررسید چک تمدید شد.' });
    back(req, res);
}

/** POST /bank-accounts — add one of the clinic's accounts. Audited. */
export async function accountStore(req: Request, res: Response) {
    await saveBankAccount(req.user(), null, body(req));
    flash(req, { success: 'حساب بانکی اضافه شد.' });
    back(req, res);
}

/** PUT /bank-accounts/:bank_account — change one, or switch it off. Audited. */
export async function accountUpdate(req: Request, res: Response) {
    await saveBankAccount(req.user(), idParam(req, 'bank_account'), body(req));
    flash(req, { success: 'حساب بانکی ذخیره شد.' });
    back(req, res);
}

/** The clinic's active labs and suppliers, for a cheque's payee. */
async function payees(clinicId: number) {
    return {
        labs: await db().selectFrom('dental_labs').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute(),
        suppliers: await db().selectFrom('suppliers').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute(),
        payee_kinds: CHEQUE_PAYEE_KINDS,
    };
}

/**
 * GET /cheques/issued?group=open|closed — «چک‌های پرداختی»: the clinic's cheques by group, the totals, its chequebooks
 * and accounts, the payees, and whether this person may manage chequebooks (`payments.adjust`).
 */
export async function issuedIndex(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const group = pick<IssuedGroup>(req.query.group, ISSUED_GROUPS, 'open');
    await render(req, res, 'Payments/IssuedCheques', {
        cheques: await issuedCheques(clinicId, group),
        summary: await issuedSummary(clinicId),
        chequebooks: await clinicChequebooks(clinicId),
        accounts: (await clinicBankAccounts(clinicId)).filter((a) => a.is_active),
        ...(await payees(clinicId)),
        group,
        groups: ISSUED_GROUPS,
        can_manage_books: req.user().can('payments.adjust'),
    });
}

/** POST /cheques/issued — write a cheque from a chequebook. Audited; a lab payee is paid now. */
export async function issue(req: Request, res: Response) {
    await issueCheque(req.user(), body(req));
    flash(req, { success: 'چک صادر شد.' });
    back(req, res);
}

/** POST /cheques/issued/:cheque/pass — the bank paid it. Audited. */
export async function issuedPass(req: Request, res: Response) {
    await passIssuedCheque(req.user(), idParam(req, 'cheque'));
    flash(req, { success: 'پاس شدن چک ثبت شد.' });
    back(req, res);
}

/** POST /cheques/issued/:cheque/bounce — the bank refused it, with the reason. Audited. */
export async function issuedBounce(req: Request, res: Response) {
    await bounceIssuedCheque(req.user(), idParam(req, 'cheque'), body(req));
    flash(req, { success: 'برگشت چک مطب ثبت شد.' });
    back(req, res);
}

/** POST /cheques/issued/:cheque/void — taken back unpaid, with the reason. Audited. */
export async function issuedVoid(req: Request, res: Response) {
    await voidIssuedCheque(req.user(), idParam(req, 'cheque'), body(req));
    flash(req, { success: 'چک باطل شد.' });
    back(req, res);
}

/** POST /chequebooks — add a chequebook to one of the clinic's accounts. Audited. */
export async function chequebookStore(req: Request, res: Response) {
    await saveChequebook(req.user(), null, body(req));
    flash(req, { success: 'دسته‌چک اضافه شد.' });
    back(req, res);
}

/** PUT /chequebooks/:chequebook — switch a chequebook on or off. Audited. */
export async function chequebookUpdate(req: Request, res: Response) {
    await saveChequebook(req.user(), idParam(req, 'chequebook'), body(req));
    flash(req, { success: 'دسته‌چک ذخیره شد.' });
    back(req, res);
}

/** POST /chequebooks/:chequebook/void-leaf — write off a spoiled leaf, with the reason. Audited. */
export async function leafVoid(req: Request, res: Response) {
    await voidLeaf(req.user(), idParam(req, 'chequebook'), body(req));
    flash(req, { success: 'برگ باطل شد.' });
    back(req, res);
}
