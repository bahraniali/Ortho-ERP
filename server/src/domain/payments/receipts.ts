/**
 * Receipts waiting to become payments («رسیدهای در انتظار ثبت», phase 4.3, decisions/0075).
 *
 * A receipt reaches the clinic as a document of kind `payment_receipt`: the patient sends a card
 * transfer's slip from the app, reception scans one into the inbox and files it, or someone uploads
 * it. Until a payment points at it (`payments.receipt_document_id`) it waits on «پرداخت‌ها». The worker
 * reads its picture with the kit's Persian OCR and keeps only what fills the form: the amount, the
 * tracking code and the card's last four digits.
 *
 * Rules (the phase's gate and the owner's decision 2026-10-27): no receipt becomes money by itself;
 * reception confirms each one through «ثبت دریافت» (receive.ts, with its duplicate check), or sets it
 * aside with a reason. The page's text is never kept or logged. The document is never deleted.
 * Never: read another clinic's receipts; record a receipt twice.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { latinDigits } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { ocrReadable, readPageText } from '../../connector/index.js';
import { audit } from '../audit/audit.js';
import { readStored } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { ledgerBalance } from './ledger.js';
import { receivePayment, receiveTargets } from './receive.js';

/** What a receipt's picture says, as far as the form needs it. Each part may be missing. */
export interface ReceiptHint {
    amount: number | null;
    tracking_code: string | null;
    card_last4: string | null;
}

const NUMBER = String.raw`(\d{1,3}(?:[,٬.]\d{3})+|\d{4,})`;
const plainNumber = (v: string) => Number(v.replace(/[,٬.]/g, ''));

/**
 * The amount, tracking code and card digits on a bank slip's text. The amount is in rials: a number
 * after «مبلغ», or one followed by «ریال» or «تومان» (tomans ×10). Bank slips print rials, so a bare
 * amount after «مبلغ» is taken as rials.
 */
export function readReceiptText(text: string): ReceiptHint {
    const t = latinDigits(text).replace(/‌/g, ' ');
    const unit = (m: RegExpMatchArray | null, at: number) => (m && /تومان/.test(m[at] ?? '') ? 10 : 1);
    const afterAmount = t.match(new RegExp(String.raw`مبلغ[^\d\n]{0,25}${NUMBER}\s*(ریال|تومان)?`));
    const withUnit = t.match(new RegExp(String.raw`${NUMBER}\s*(ریال|تومان)`));
    const amount = afterAmount ? plainNumber(afterAmount[1]) * unit(afterAmount, 2) : withUnit ? plainNumber(withUnit[1]) * unit(withUnit, 2) : null;
    const tracking = t.match(/(?:پیگیری|مرجع|ارجاع|شماره\s*سند|RRN|Trace)[^\d\n]{0,25}(\d{6,20})/i);
    const card = t.match(/[*xX]{2,}[\s-]*(\d{4})(?!\d)/);
    return { amount: amount && amount >= 1000 ? amount : null, tracking_code: tracking?.[1] ?? null, card_last4: card?.[1] ?? null };
}

/** Receipts no payment points at and nobody set aside: the waiting list, before any clinic filter. */
const waiting = () =>
    db()
        .selectFrom('documents as d')
        .where('d.kind', '=', 'payment_receipt')
        .where('d.template', 'is', null)
        .where('d.receipt_dismissed_at', 'is', null)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('payments as p').select('p.id').whereRef('p.receipt_document_id', '=', 'd.id'))));

/**
 * One worker step: read up to `limit` waiting receipts not read yet, oldest first. A PDF is
 * `skipped` (the kit reads pictures); a failure is logged without the text. Result: how many.
 */
export async function runReceiptReads(limit = 3): Promise<number> {
    const rows = await waiting().select(['d.id', 'd.file_path', 'd.mime']).where('d.receipt_read', 'is', null).where('d.file_path', 'is not', null).orderBy('d.id').limit(limit).execute();
    for (const d of rows) {
        if (!ocrReadable(d.mime ?? '')) {
            await db().updateTable('documents').set({ receipt_read: 'skipped' }).where('id', '=', d.id).execute();
            continue;
        }
        try {
            const hint = readReceiptText((await readPageText(await readStored(d.file_path!), d.mime!)).text);
            const found = hint.amount || hint.tracking_code || hint.card_last4;
            await db().updateTable('documents').set({ receipt_read: found ? 'done' : 'none', receipt_hint: found ? toJson(hint) : null }).where('id', '=', d.id).execute();
        } catch (e) {
            logger.warn({ document: d.id, err: (e as Error).message }, 'receipt read failed');
            await db().updateTable('documents').set({ receipt_read: 'failed' }).where('id', '=', d.id).execute();
        }
    }
    return rows.length;
}

/**
 * «رسیدهای در انتظار ثبت» on «پرداخت‌ها»: each waiting receipt of this clinic with its patient, what was
 * read from it, the patient's balance and what the money can be for. Oldest first.
 */
export async function pendingReceipts(clinicId: number) {
    const rows = await waiting()
        .innerJoin('patients as pt', 'pt.id', 'd.patient_id')
        .select(['d.id', 'd.title', 'd.mime', 'd.source', 'd.created_at', 'd.receipt_read', 'd.receipt_hint', 'pt.id as patient_id', 'pt.first_name', 'pt.last_name', 'pt.mobile'])
        .where('d.clinic_id', '=', clinicId)
        .orderBy('d.id')
        .limit(50)
        .execute();
    return Promise.all(
        rows.map(async (r) => ({
            id: r.id,
            title: r.title,
            mime: r.mime,
            source: r.source,
            created_at: r.created_at,
            reading: r.receipt_read === null,
            hint: readJson<ReceiptHint | null>(r.receipt_hint, null),
            patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`, mobile: r.mobile },
            balance: await ledgerBalance(db(), clinicId, r.patient_id),
            targets: await receiveTargets(clinicId, r.patient_id),
        })),
    );
}

/** The patients of the waiting receipts, oldest first, without reading anything else (the exception queue, decisions/0084). */
export async function waitingReceiptPatients(clinicId: number): Promise<string[]> {
    const rows = await waiting().innerJoin('patients as pt', 'pt.id', 'd.patient_id').select(['pt.first_name', 'pt.last_name']).where('d.clinic_id', '=', clinicId).orderBy('d.id').execute();
    return rows.map((r) => `${r.first_name} ${r.last_name}`.trim());
}

async function waitingReceipt(clinicId: number, documentId: number) {
    const d = await db().selectFrom('documents').select(['id', 'patient_id', 'kind', 'template', 'receipt_dismissed_at']).where('id', '=', documentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!d || d.kind !== 'payment_receipt' || d.template) throw new HttpError(404);
    const linked = await db().selectFrom('payments').select('id').where('receipt_document_id', '=', d.id).executeTakeFirst();
    if (linked || d.receipt_dismissed_at) throw ValidationError.of('receipt', 'این رسید قبلاً بررسی شده است.');
    return d;
}

/**
 * Reception records the payment a receipt shows: «ثبت دریافت» for the receipt's patient, with the
 * receipt attached to the payment. Result: the payment's id. Errors: 404 another clinic's document
 * or not a receipt; 422 a receipt already recorded or set aside; the rest as receivePayment.
 * Side effects: receivePayment's; audit `receipt.recorded`.
 */
export async function recordReceipt(user: AuthUser, documentId: number, input: unknown): Promise<number> {
    const d = await waitingReceipt(user.clinic!.clinicId, documentId);
    const id = await receivePayment(user, d.patient_id, input, { receiptDocumentId: d.id });
    await audit('receipt.recorded', { type: 'document', id: d.id }, { payment: id });
    return id;
}

/**
 * Set a receipt aside when it is not a payment to record (a duplicate, another clinic's, unreadable).
 * Needs a reason; the document stays in the record. Errors as recordReceipt. Audit `receipt.dismissed`.
 */
export async function dismissReceipt(user: AuthUser, documentId: number, input: unknown): Promise<void> {
    const d = await waitingReceipt(user.clinic!.clinicId, documentId);
    const { note } = parse(z.object({ note: z.string().trim().min(3, 'دلیل را بنویسید.').max(300) }), input);
    await db().updateTable('documents').set({ receipt_dismissed_at: new Date(), receipt_dismissed_by: user.id, receipt_dismiss_note: note }).where('id', '=', d.id).execute();
    await audit('receipt.dismissed', { type: 'document', id: d.id }, { note });
}
