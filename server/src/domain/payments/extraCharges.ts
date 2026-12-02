/**
 * Extra services charged from the doctor's signature (pricing stage 3, decisions/0185): a re-bond or
 * a mini-screw beyond what the treatment's price covers becomes a draft charge that the desk confirms.
 *
 * Rules:
 * - An extra is counted when a signed session of the treatment records the clinical action the extra
 *   names (`pricing.extras[].action`, decisions/0131); removed and not-performed actions do not count.
 * - What the price covers: the uses the treatment's frozen offer planned (its quote line, included and
 *   paid ones together), else what the treatment's level includes.
 * - Only the uses beyond that and beyond what earlier sessions already drafted are drafted for this
 *   session, at the frozen unit price (the offer's, else the pinned service version's).
 * - The doctor's signature never posts money: reception confirms (possibly changing the amount, with a
 *   reason) or dismisses with a reason (owner's decision 2026-11-01). A dismissed charge keeps its uses,
 *   so the next signature does not ask for them again.
 * - An amendment's signature recomputes a draft; a decided charge stays as decided (a correction is a
 *   ledger reversal by finance, as for any other row).
 * Never: write to the ledger at the signature; read another clinic's sessions or treatments.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { pricedTreatment, type PricedTreatment } from '../services/treatmentPrice.js';
import { postExtraCharge } from './ledger.js';
import { MAX_AMOUNT_RIALS } from './money.js';

export const EXTRA_CHARGE_STATUSES = { draft: 'در انتظار تأیید', posted: 'ثبت در حساب', dismissed: 'رد شد' } as const;
export type ExtraChargeStatus = keyof typeof EXTRA_CHARGE_STATUSES;

/** One extra of the treatment's catalogue as the counter needs it. */
export interface CountedExtra { key: string; label: string; action: string; unit: number; covered: number; share_percent_bp: number; share_fixed: number }

/** How many uses of one extra this session should draft. */
export interface DraftLine { extra: CountedExtra; qty: number }

/**
 * The uses to draft for one session: for each extra, all signed uses on the treatment minus what the
 * price covers minus what other sessions already drafted (whatever became of those drafts). Pure.
 */
export function usesToDraft(extras: CountedExtra[], uses: Map<string, number>, draftedElsewhere: Map<string, number>): DraftLine[] {
    return extras.map((extra) => ({ extra, qty: Math.max(0, (uses.get(extra.action) ?? 0) - extra.covered - (draftedElsewhere.get(extra.key) ?? 0)) }));
}

/**
 * The extras of a treatment that a signed action can trigger, with what its price covers and the unit
 * price, from the treatment's frozen price (decisions/0132) or else its pinned service version.
 */
export function countedExtras(t: Pick<PricedTreatment, 'pricing' | 'level' | 'frozen'>): CountedExtra[] {
    return t.pricing.extras
        .filter((x) => !!x.action)
        .map((x) => {
            const line = t.frozen?.lines.find((l) => l.kind === 'extra' && l.key === x.key);
            return {
                key: x.key,
                label: x.label,
                action: x.action!,
                unit: line?.unit ?? x.amount,
                covered: line ? line.qty : t.level?.included[x.key] ?? 0,
                share_percent_bp: Math.round(x.doctor_share.percent * 100),
                share_fixed: x.doctor_share.fixed,
            };
        });
}

/**
 * Draft the charges a just-signed session owes, in the signature's transaction (clinical/sessions.ts).
 * A session with no treatment, or a treatment whose catalogue names no action, drafts nothing.
 * Result: the number of draft rows written or changed. Side effect: audit `extra_charge.drafted`.
 */
export async function draftSessionCharges(tx: Tx, clinicId: number, sessionId: number): Promise<number> {
    const s = await tx.selectFrom('clinical_sessions').select(['id', 'treatment_id', 'patient_id']).where('id', '=', sessionId).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow();
    if (!s.treatment_id) return 0;
    const t = (await pricedTreatment(tx, clinicId, s.treatment_id))!;
    const extras = countedExtras(t);
    if (!extras.length) return 0;
    const lines = usesToDraft(extras, await signedUses(tx, t.id, extras.map((x) => x.action)), await draftedElsewhere(tx, t.id, sessionId));
    const existing = await tx.selectFrom('extra_charges').select(['id', 'extra_key', 'status', 'qty']).where('session_id', '=', sessionId).execute();
    let written = 0;
    for (const { extra, qty } of lines) {
        const row = existing.find((e) => e.extra_key === extra.key);
        if (row && row.status !== 'draft') continue;
        if (row && !qty) await tx.deleteFrom('extra_charges').where('id', '=', row.id).execute();
        else if (row && row.qty !== qty) await tx.updateTable('extra_charges').set({ qty, amount: qty * extra.unit }).where('id', '=', row.id).execute();
        else if (!row && qty)
            await tx
                .insertInto('extra_charges')
                .values({ clinic_id: clinicId, patient_id: s.patient_id, treatment_id: t.id, session_id: sessionId, extra_key: extra.key, label: extra.label, qty, unit_amount: extra.unit, amount: qty * extra.unit, share_percent_bp: extra.share_percent_bp, share_fixed: extra.share_fixed })
                .execute();
        else continue;
        written++;
    }
    if (written) await audit('extra_charge.drafted', { type: 'clinical_session', id: sessionId }, { treatment: t.id, lines: written }, tx);
    return written;
}

/** Performed actions with these codes in the treatment's signed sessions, by code. */
async function signedUses(conn: Conn, treatmentId: number, codes: string[]): Promise<Map<string, number>> {
    const rows = await conn
        .selectFrom('clinical_actions as a')
        .innerJoin('clinical_sessions as s', 's.id', 'a.session_id')
        .select(['a.code', (eb) => eb.fn.countAll<number>().as('n')])
        .where('s.treatment_id', '=', treatmentId)
        .where('s.status', '=', 'signed')
        .where('a.status', '=', 'performed')
        .where('a.removed_at', 'is', null)
        .where('a.code', 'in', codes)
        .groupBy('a.code')
        .execute();
    return new Map(rows.map((r) => [r.code, Number(r.n)]));
}

/** Uses already drafted for the treatment by other sessions, whatever their status, by extra. */
async function draftedElsewhere(conn: Conn, treatmentId: number, sessionId: number): Promise<Map<string, number>> {
    const rows = await conn
        .selectFrom('extra_charges')
        .select(['extra_key', (eb) => eb.fn.sum<number>('qty').as('n')])
        .where('treatment_id', '=', treatmentId)
        .where('session_id', '!=', sessionId)
        .groupBy('extra_key')
        .execute();
    return new Map(rows.map((r) => [r.extra_key, Number(r.n)]));
}

/** A charge as the patient's «دفتر بیمار» lists it. */
export interface ExtraChargeView { id: number; label: string; qty: number; unit_amount: number; amount: number; status: ExtraChargeStatus; treatment: string; signed_at: Date | null; note: string | null }

/** The patient's charges waiting for the desk, oldest first. No side effects. */
export async function pendingExtraCharges(clinicId: number, patientId: number): Promise<ExtraChargeView[]> {
    const rows = await db()
        .selectFrom('extra_charges as c')
        .innerJoin('patient_treatments as t', 't.id', 'c.treatment_id')
        .innerJoin('services as sv', 'sv.id', 't.service_id')
        .innerJoin('clinical_sessions as s', 's.id', 'c.session_id')
        .select(['c.id', 'c.label', 'c.qty', 'c.unit_amount', 'c.amount', 'c.status', 'c.note', 'sv.name as treatment', 's.signed_at'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.patient_id', '=', patientId)
        .where('c.status', '=', 'draft')
        .orderBy('c.id')
        .execute();
    return rows.map((r) => ({ ...r, qty: Number(r.qty), unit_amount: Number(r.unit_amount), amount: Number(r.amount), status: r.status as ExtraChargeStatus }));
}

const confirmSchema = z.object({
    amount: z.coerce.number().int().min(0, 'مبلغ منفی نمی‌شود.').max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.'),
    note: z.string().trim().max(300).default(''),
});

/**
 * The desk confirms a draft: the charge goes on the patient's account with its treatment. A changed
 * amount needs a reason; 0 is a dismissal. Result: the ledger row's id (null when dismissed).
 * Throws HttpError 404 (another clinic's or no such charge), ValidationError 'charge' (decided
 * already), 'note' (a changed amount without a reason). Side effects: a `charge` ledger row
 * (ref `extra:<id>`); audit `extra_charge.posted`.
 */
export async function confirmExtraCharge(user: AuthUser, chargeId: number, input: unknown): Promise<number | null> {
    await chargeOf(user.clinic!.clinicId, chargeId);
    const v = parse(confirmSchema, input);
    if (v.amount === 0) {
        await dismissExtraCharge(user, chargeId, { reason: v.note });
        return null;
    }
    return transaction(async (tx) => {
        const c = await lockDraft(tx, user.clinic!.clinicId, chargeId);
        if (v.amount !== Number(c.amount) && v.note.length < 3) throw ValidationError.of('note', 'برای تغییر مبلغ دلیل را بنویسید.');
        const ledgerId = await postExtraCharge(tx, { clinic_id: c.clinic_id, patient_id: c.patient_id, treatment_id: c.treatment_id, amount: v.amount, ref: `extra:${c.id}`, note: chargeNote(c.label, c.qty, v.note), created_by: user.id });
        await tx.updateTable('extra_charges').set({ status: 'posted', amount: v.amount, ledger_id: ledgerId, note: v.note || null, decided_by: user.id, decided_at: new Date() }).where('id', '=', c.id).execute();
        await audit('extra_charge.posted', { type: 'patient', id: c.patient_id }, { charge: c.id, amount: v.amount, drafted: Number(c.amount), ledger: ledgerId }, tx);
        return ledgerId;
    });
}

/**
 * The desk dismisses a draft with a reason (a goodwill re-bond, a wrongly recorded action). Its uses
 * stay counted. Throws HttpError 404, ValidationError 'charge' (decided already), 'reason'. Side
 * effect: audit `extra_charge.dismissed`.
 */
export async function dismissExtraCharge(user: AuthUser, chargeId: number, input: unknown): Promise<void> {
    await chargeOf(user.clinic!.clinicId, chargeId);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'دلیل را بنویسید.').max(300) }), input);
    await transaction(async (tx) => {
        const c = await lockDraft(tx, user.clinic!.clinicId, chargeId);
        await tx.updateTable('extra_charges').set({ status: 'dismissed', note: reason, decided_by: user.id, decided_at: new Date() }).where('id', '=', c.id).execute();
        await audit('extra_charge.dismissed', { type: 'patient', id: c.patient_id }, { charge: c.id, amount: Number(c.amount) }, tx);
    });
}

/** Another clinic's charge is not found before its input is read, so nothing about it leaks (HttpError 404). */
async function chargeOf(clinicId: number, chargeId: number): Promise<void> {
    if (!(await db().selectFrom('extra_charges').select('id').where('id', '=', chargeId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
}

/** A draft of this clinic, locked; 404 when not found, 422 'charge' when already decided. */
async function lockDraft(tx: Tx, clinicId: number, chargeId: number) {
    const c = await tx.selectFrom('extra_charges').selectAll().where('id', '=', chargeId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!c) throw new HttpError(404);
    if (c.status !== 'draft') throw ValidationError.of('charge', 'دربارهٔ این هزینه قبلاً تصمیم گرفته شده است.');
    return c;
}

/** «مینی‌اسکرو ×۲ · <reason>» as the ledger row's note. */
function chargeNote(label: string, qty: number, reason: string): string {
    return [qty > 1 ? `${label} ×${qty}` : label, reason].filter(Boolean).join(' · ');
}
