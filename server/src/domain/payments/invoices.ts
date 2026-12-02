/**
 * Numbered invoices and pre-invoices (decisions/0262; owner's decisions 2026-11-08: a numbered invoice, a separate
 * series for pre-invoices, the invoice number in the accounting export).
 *
 * The ledger (ledger.ts) stays the only source of what a patient owes; an invoice is the numbered paper for one
 * ledger charge, so the patient, an insurer and the accountant can name it.
 *
 * Rules:
 * - every `charge` row written from the day this ships gets an invoice in the `invoice` series, in the charge's
 *   own transaction; older rows keep no number (numbers are never given in the past);
 * - numbers are gap-free per clinic and series, taken under the clinic row's lock (like file numbers,
 *   patients/status.ts), so a rolled-back charge leaves no hole;
 * - an issued invoice never changes: a reversed charge gets a numbered correction in the same series that names
 *   the invoice it corrects and carries the reversal row;
 * - a pre-invoice (`pre` series) is issued once per open offer and per plan waiting for its contract; it moves no
 *   money and is never exported.
 * Never: update or delete an invoice row, or number anything that is not a ledger charge or a quote.
 */
import { db, type Tx } from '../../db/index.js';
import { emit } from '../events/events.js';

/** The two number series. */
export const INVOICE_SERIES = { invoice: 'صورت‌حساب', pre: 'پیش‌فاکتور' } as const;
export type InvoiceSeries = keyof typeof INVOICE_SERIES;

/** What an invoice is for: a ledger charge, the correction of one, or a quote (an offer, a plan before its contract). */
export type InvoiceKind = 'charge' | 'correction' | 'offer' | 'plan';

interface NewInvoice {
    clinicId: number;
    patientId: number;
    series: InvoiceSeries;
    kind: InvoiceKind;
    amount: number;
    title: string;
    ledgerId?: number | null;
    correctsId?: number | null;
    sourceRef?: string | null;
    treatmentId?: number | null;
    createdBy?: number | null;
}

/** The next number of a series, with the clinic row locked until the caller's transaction ends. */
async function nextNumber(tx: Tx, clinicId: number, series: InvoiceSeries): Promise<number> {
    await tx.selectFrom('clinics').select('id').where('id', '=', clinicId).forUpdate().executeTakeFirstOrThrow();
    const last = await tx.selectFrom('patient_invoices').select((eb) => eb.fn.max('number').as('n')).where('clinic_id', '=', clinicId).where('series', '=', series).executeTakeFirst();
    return Number(last?.n ?? 0) + 1;
}

async function issue(tx: Tx, i: NewInvoice): Promise<{ id: number; number: number }> {
    const number = await nextNumber(tx, i.clinicId, i.series);
    const r = await tx
        .insertInto('patient_invoices')
        .values({
            clinic_id: i.clinicId,
            patient_id: i.patientId,
            series: i.series,
            number,
            kind: i.kind,
            ledger_id: i.ledgerId ?? null,
            corrects_id: i.correctsId ?? null,
            source_ref: i.sourceRef ?? null,
            treatment_id: i.treatmentId ?? null,
            amount: i.amount,
            title: i.title.slice(0, 200),
            created_by: i.createdBy ?? null,
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await emit(tx, { clinicId: i.clinicId, type: 'invoice.issued', subjectId: id, patientId: i.patientId, payload: { series: i.series, number, kind: i.kind, amount: i.amount, treatment_id: i.treatmentId ?? null }, actorId: i.createdBy ?? null });
    return { id, number };
}

/**
 * The invoice of a ledger charge just written, in its transaction (ledger.ts `post`). Result: the invoice's number.
 * Side effect: the clinic row stays locked until the transaction ends.
 */
export async function invoiceCharge(tx: Tx, c: { ledgerId: number; clinicId: number; patientId: number; treatmentId: number | null; amount: number; title: string | null; createdBy: number | null }): Promise<number> {
    const made = await issue(tx, { clinicId: c.clinicId, patientId: c.patientId, series: 'invoice', kind: 'charge', amount: c.amount, title: c.title || 'هزینه', ledgerId: c.ledgerId, treatmentId: c.treatmentId, createdBy: c.createdBy });
    return made.number;
}

/**
 * A reversal row was written (ledger.ts `reverseEntry`): when the reversed row has an invoice, issue its numbered
 * correction, carrying the reversal row. Result: the correction's number, or null when the reversed row had no
 * invoice (a row from before invoices, or not a charge).
 */
export async function invoiceCorrection(tx: Tx, r: { reversalId: number; reversedId: number; createdBy: number | null }): Promise<number | null> {
    const original = await tx.selectFrom('patient_invoices').selectAll().where('ledger_id', '=', r.reversedId).executeTakeFirst();
    if (!original) return null;
    const made = await issue(tx, {
        clinicId: original.clinic_id,
        patientId: original.patient_id,
        series: 'invoice',
        kind: 'correction',
        amount: Number(original.amount),
        title: `اصلاح صورت‌حساب ${original.number}`,
        ledgerId: r.reversalId,
        correctsId: original.id,
        treatmentId: original.treatment_id,
        createdBy: r.createdBy,
    });
    return made.number;
}

/**
 * A pre-invoice for a quote (`offer:<id>`, or `plan:<id>` while the plan waits for its contract), once per quote.
 * Result: its number, the existing one's when the quote already has one.
 */
export async function preInvoice(tx: Tx, q: { clinicId: number; patientId: number; kind: 'offer' | 'plan'; sourceId: number; amount: number; title: string; treatmentId?: number | null; createdBy: number | null }): Promise<number> {
    const sourceRef = `${q.kind}:${q.sourceId}`;
    const existing = await tx.selectFrom('patient_invoices').select('number').where('clinic_id', '=', q.clinicId).where('series', '=', 'pre').where('source_ref', '=', sourceRef).executeTakeFirst();
    if (existing) return existing.number;
    const made = await issue(tx, { clinicId: q.clinicId, patientId: q.patientId, series: 'pre', kind: q.kind, amount: q.amount, title: q.title, sourceRef, treatmentId: q.treatmentId ?? null, createdBy: q.createdBy });
    return made.number;
}

/** The invoice number of each of these ledger rows that has one (charges and corrections). No side effects. */
export async function invoiceNumbers(clinicId: number, ledgerIds: number[]): Promise<Map<number, number>> {
    if (!ledgerIds.length) return new Map();
    const rows = await db().selectFrom('patient_invoices').select(['ledger_id', 'number']).where('clinic_id', '=', clinicId).where('series', '=', 'invoice').where('ledger_id', 'in', ledgerIds).execute();
    return new Map(rows.map((r) => [r.ledger_id!, r.number]));
}
