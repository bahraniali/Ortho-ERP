/**
 * «طلب از بیمه» (decisions/0214, owner's ask 2026-11-02; owner's choice 2026-11-02 10:49Z: an insurer's
 * shortfall always goes to the patient's account): the insurer's part of a covered treatment, owed by the
 * insurer and never the patient's debt, from the start of the treatment to the last rial the insurer pays.
 *
 * Rules it guarantees:
 * - one claim per covered treatment, for the insurer's part frozen at start (patientCover.ts); it waits for
 *   the treatment's contract like the patient's plan (decisions/0171) and is cancelled if the treatment
 *   stops before that;
 * - the patient's plan is only the patient's part (franchise and free remainder); the insurer's part is
 *   here, so the patient is never asked to pay it twice;
 * - money the insurer pays is recorded per payment and never more than is still owed;
 * - closing a claim charges the patient whatever the insurer did not pay (`claim:<id>:shortfall` in their
 *   ledger), which the patient agreed to in the contract's clause (decisions/0213);
 * - the treatment's money (profit, the doctors' earnings) counts the claim as billed when it is opened and
 *   each insurer payment as collected when received; the shortfall moves from the claim to the patient
 *   at closing, so the treatment's billed total never changes (`claimMoney`);
 * - every step is audited `insurance_claim.<step>`.
 * Never: read or change another clinic's claims, change a payment row, or reopen a closed claim.
 */
import { sql } from 'kysely';
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { chargeShortfall } from './ledger.js';
import { MAX_AMOUNT_RIALS } from './money.js';
import type { TreatmentCover } from './patientCover.js';

export const CLAIM_STATUSES = { awaiting_contract: 'منتظر قرارداد', open: 'آمادهٔ ارسال', submitted: 'ارسال‌شده', closed: 'بسته', cancelled: 'لغو' } as const;
export type ClaimStatus = keyof typeof CLAIM_STATUSES;

/**
 * Open the claim of a treatment that just started with an insurer's part (startTreatment's transaction).
 * It waits for the contract when the patient's plan does. Nothing is written without a part to claim.
 * Side effect: audit `insurance_claim.opened`.
 */
export async function openClaim(tx: Tx, t: { clinicId: number; patientId: number; treatmentId: number; actor: number }, cover: TreatmentCover | null, awaitingContract: boolean): Promise<void> {
    if (!cover || cover.split.insurer <= 0) return;
    const status: ClaimStatus = awaitingContract ? 'awaiting_contract' : 'open';
    const r = await tx.insertInto('insurance_claims').values({ clinic_id: t.clinicId, insurer_id: cover.insurer_id, patient_id: t.patientId, treatment_id: t.treatmentId, amount: cover.split.insurer, status, activated_at: awaitingContract ? null : new Date(), created_by: t.actor }).executeTakeFirstOrThrow();
    await audit('insurance_claim.opened', { type: 'patient', id: t.patientId }, { claim: Number(r.insertId), treatment: t.treatmentId, insurer: cover.insurer_id, amount: cover.split.insurer, status }, tx);
}

/** The treatment's contract was signed (contractCharge.ts): its waiting claim becomes open. */
export async function activateClaim(tx: Tx, clinicId: number, treatmentId: number): Promise<void> {
    await tx.updateTable('insurance_claims').set({ status: 'open', activated_at: new Date() }).where('clinic_id', '=', clinicId).where('treatment_id', '=', treatmentId).where('status', '=', 'awaiting_contract').execute();
}

/** The treatment stopped (store.ts): a claim still waiting for its contract is cancelled. */
export async function cancelWaitingClaim(tx: Tx, clinicId: number, treatmentId: number): Promise<void> {
    await tx.updateTable('insurance_claims').set({ status: 'cancelled' }).where('clinic_id', '=', clinicId).where('treatment_id', '=', treatmentId).where('status', '=', 'awaiting_contract').execute();
}

/** One claim as «طلب از بیمه» lists it. */
export interface ClaimLine {
    id: number;
    insurer: { id: number; name: string };
    patient: { id: number; name: string };
    treatment: { id: number; service: string };
    amount: number;
    received: number;
    status: ClaimStatus;
    status_label: string;
    submitted_on: string | null;
    reference: string | null;
    shortfall: number;
    created_at: string;
}

const dayOf = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/** The clinic's claims in one status group, newest first: open ones (waiting, ready, sent) or closed ones. No side effects. */
export async function claimList(clinicId: number, group: 'open' | 'closed' = 'open', insurerId?: number): Promise<ClaimLine[]> {
    const statuses: ClaimStatus[] = group === 'open' ? ['awaiting_contract', 'open', 'submitted'] : ['closed'];
    let q = db()
        .selectFrom('insurance_claims as c')
        .innerJoin('insurers as i', 'i.id', 'c.insurer_id')
        .innerJoin('patients as p', 'p.id', 'c.patient_id')
        .innerJoin('patient_treatments as t', 't.id', 'c.treatment_id')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select((eb) => [
            'c.id', 'c.insurer_id', 'i.name as insurer', 'c.patient_id', 'p.first_name', 'p.last_name', 'c.treatment_id', 's.name as service', 'c.amount', 'c.status', 'c.submitted_on', 'c.reference', 'c.shortfall', 'c.created_at',
            eb.selectFrom('insurance_claim_payments as cp').whereRef('cp.claim_id', '=', 'c.id').select((x) => x.fn.coalesce(x.fn.sum<number>('cp.amount'), sql<number>`0`).as('r')).as('received'),
        ])
        .where('c.clinic_id', '=', clinicId)
        .where('c.status', 'in', statuses)
        .orderBy('c.id', 'desc')
        .limit(200);
    if (insurerId) q = q.where('c.insurer_id', '=', insurerId);
    return (await q.execute()).map((r) => ({
        id: r.id,
        insurer: { id: r.insurer_id, name: r.insurer },
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() },
        treatment: { id: r.treatment_id, service: r.service },
        amount: Number(r.amount),
        received: Number(r.received ?? 0),
        status: r.status as ClaimStatus,
        status_label: CLAIM_STATUSES[r.status as ClaimStatus],
        submitted_on: dayOf(r.submitted_on),
        reference: r.reference,
        shortfall: Number(r.shortfall),
        created_at: dayOf(r.created_at)!,
    }));
}

/** A claim of this clinic locked for a step, with what the insurer has paid. Throws 404. */
async function claimFor(tx: Tx, clinicId: number, id: number) {
    const c = await tx.selectFrom('insurance_claims as c').innerJoin('insurers as i', 'i.id', 'c.insurer_id').select(['c.id', 'c.patient_id', 'c.treatment_id', 'c.amount', 'c.status', 'i.name as insurer']).where('c.id', '=', id).where('c.clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!c) throw new HttpError(404);
    const paid = await tx.selectFrom('insurance_claim_payments').select((eb) => eb.fn.coalesce(eb.fn.sum<number>('amount'), sql<number>`0`).as('s')).where('claim_id', '=', id).executeTakeFirstOrThrow();
    return { ...c, amount: Number(c.amount), received: Number(paid.s), status: c.status as ClaimStatus };
}

const day = z.string().refine(isIsoDate, 'تاریخ معتبر نیست.');
const submitSchema = z.object({ submitted_on: day.default(() => localDate()), reference: z.string().trim().max(60).nullish().transform((v) => v || null) });

/**
 * Mark a claim as sent to the insurer, with the day and the insurer's reference. Throws 404; 422 `claim`
 * unless it is ready to send (or already sent, to correct the day or reference). Side effect: audit `insurance_claim.submitted`.
 */
export async function submitClaim(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const c = await claimFor(tx, clinicId, id);
        const v = parse(submitSchema, input);
        if (!['open', 'submitted'].includes(c.status)) throw ValidationError.of('claim', c.status === 'awaiting_contract' ? 'قرارداد این درمان هنوز امضا نشده است.' : 'این طلب بسته است.');
        await tx.updateTable('insurance_claims').set({ status: 'submitted', submitted_on: v.submitted_on, reference: v.reference }).where('id', '=', id).execute();
        await audit('insurance_claim.submitted', { type: 'patient', id: c.patient_id }, { claim: id, ...v }, tx);
    });
}

const receiveSchema = z.object({ amount: z.coerce.number().int().min(1, 'مبلغ را بنویسید.').max(MAX_AMOUNT_RIALS), received_on: day.default(() => localDate()), note: z.string().trim().max(300).nullish().transform((v) => v || null) });

/**
 * Record money the insurer paid on a claim. Throws 404; 422 `claim` unless it is open or sent, `amount`
 * above what is still owed. Side effect: a payment row; audit `insurance_claim.received`.
 */
export async function receiveClaim(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const c = await claimFor(tx, clinicId, id);
        const v = parse(receiveSchema, input);
        if (!['open', 'submitted'].includes(c.status)) throw ValidationError.of('claim', 'برای این طلب دریافتی ثبت نمی‌شود.');
        if (v.amount > c.amount - c.received) throw ValidationError.of('amount', 'بیش از مانده‌ی طلب است.');
        await tx.insertInto('insurance_claim_payments').values({ clinic_id: clinicId, claim_id: id, amount: v.amount, received_on: v.received_on, note: v.note, created_by: user.id }).execute();
        await audit('insurance_claim.received', { type: 'patient', id: c.patient_id }, { claim: id, amount: v.amount, received_on: v.received_on }, tx);
    });
}

/**
 * Close a claim: whatever the insurer did not pay is charged to the patient (owner's choice 2026-11-02, in
 * the signed contract). Result: that shortfall. Throws 404; 422 `claim` unless it is open or sent.
 * Side effects: the patient's ledger charge `claim:<id>:shortfall`; audit `insurance_claim.closed`.
 */
export async function closeClaim(user: AuthUser, id: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        const c = await claimFor(tx, clinicId, id);
        if (!['open', 'submitted'].includes(c.status)) throw ValidationError.of('claim', 'این طلب بسته یا منتظر قرارداد است.');
        const shortfall = c.amount - c.received;
        await tx.updateTable('insurance_claims').set({ status: 'closed', shortfall, closed_at: new Date(), closed_by: user.id }).where('id', '=', id).execute();
        if (shortfall > 0) await chargeShortfall(tx, { clinic_id: clinicId, patient_id: c.patient_id, treatment_id: c.treatment_id, claim_id: id, amount: shortfall, insurer: c.insurer, created_by: user.id });
        await audit('insurance_claim.closed', { type: 'patient', id: c.patient_id }, { claim: id, received: c.received, shortfall }, tx);
        return shortfall;
    });
}

/**
 * The claims' money as ledger-like rows for a treatment's figures and the doctors' earnings: + the claim's
 * amount when opened (billed), − the shortfall when closed (it moves to the patient's ledger), − each
 * insurer payment when received (collected, `kind: 'payment'`). Waiting and cancelled claims count
 * nothing. Filter by treatments, or by a [start, end) time window. No side effects.
 */
export async function claimMoney(conn: Conn, clinicId: number, f: { treatmentIds?: number[]; start?: Date; end?: Date }): Promise<Array<{ treatment_id: number; kind: 'charge' | 'payment'; effect: number; at: Date }>> {
    if (f.treatmentIds && !f.treatmentIds.length) return [];
    let claims = conn.selectFrom('insurance_claims').select(['id', 'treatment_id', 'amount', 'shortfall', 'status', 'created_at', 'closed_at']).where('clinic_id', '=', clinicId).where('status', 'in', ['open', 'submitted', 'closed']);
    if (f.treatmentIds) claims = claims.where('treatment_id', 'in', f.treatmentIds);
    const rows = await claims.execute();
    if (!rows.length) return [];
    const payments = await conn.selectFrom('insurance_claim_payments').select(['claim_id', 'amount', 'received_on']).where('clinic_id', '=', clinicId).where('claim_id', 'in', rows.map((r) => r.id)).execute();
    const out: Array<{ treatment_id: number; kind: 'charge' | 'payment'; effect: number; at: Date }> = [];
    for (const r of rows) {
        out.push({ treatment_id: r.treatment_id, kind: 'charge', effect: Number(r.amount), at: new Date(r.created_at) });
        if (r.status === 'closed' && Number(r.shortfall) > 0) out.push({ treatment_id: r.treatment_id, kind: 'charge', effect: -Number(r.shortfall), at: new Date(r.closed_at!) });
        for (const p of payments.filter((x) => x.claim_id === r.id)) out.push({ treatment_id: r.treatment_id, kind: 'payment', effect: -Number(p.amount), at: new Date(`${dayOf(p.received_on)}T12:00:00Z`) });
    }
    return out.filter((x) => (!f.start || x.at >= f.start) && (!f.end || x.at < f.end));
}
