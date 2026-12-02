/**
 * «درمان با بیمه یا بدون بیمه» (decisions/0224, owner's ask 2026-11-03): what «درمان جدید» does with the
 * patient's insurance when a level's price is above the insurer's tariff (decisions/0223), and the signed
 * consent that makes the difference («مابه‌التفاوت») the patient's.
 *
 * Rules it guarantees:
 * - the desk may always start a treatment without insurance (the patient's choice); with insurance and a
 *   difference, a tariff set to «به انتخاب بیمار» needs the choice said out loud: nothing is assumed;
 * - a treatment started with insurance and a difference owes nothing until the patient signs the consent
 *   («رضایت‌نامهٔ مابه‌التفاوت بیمه», generated.ts): its plan and the insurer's claim wait, and the treatment's
 *   contract cannot be sent for signing before it; where the clinic charges without a contract
 *   (`contract.before_charge` off), the consent's signature is what activates them;
 * - the difference is never a separate charge: it is part of the patient's plan, written apart in the
 *   consent and the contract.
 * Never: change a cover already frozen on a treatment; read another clinic's treatments or documents.
 */
import { db, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import type { AuthUser } from '../identity/users.js';
import { chargeAfterContract, onContractSigned } from './contractCharge.js';
import { coverOutcome, frozenCover, patientCovers, type TreatmentCover } from './patientCover.js';

/** What the desk chose at «درمان جدید»: use the patient's insurance, or give the service without it. */
export type InsuranceChoice = 'with' | 'without';

/** The template code of the consent (generated.ts). */
export const CONSENT_TEMPLATE = 'insurance_consent';

/** The part above the insurer's tariff a cover leaves to the patient; 0 when there is none. Pure. */
export const differenceOf = (cover: TreatmentCover | null) => cover?.tariff?.over ?? 0;

/** Whether «درمان جدید» must ask the patient's choice for this cover before it starts. Pure. */
export const choiceRequired = (cover: TreatmentCover | null) => differenceOf(cover) > 0 && cover?.tariff?.over_tariff === 'patient_choice';

/**
 * The cover a treatment starts with, after the desk's choice: none when it chose «بدون بیمه». Throws
 * ValidationError('insurance') when the tariff leaves the choice to the patient and none was given. Pure.
 */
export function applyChoice(cover: TreatmentCover | null, choice: InsuranceChoice | null | undefined): TreatmentCover | null {
    if (!cover || choice === 'without') return null;
    if (!choice && choiceRequired(cover)) throw ValidationError.of('insurance', 'هزینهٔ این درمان بالاتر از تعرفهٔ بیمه است؛ انتخاب بیمار را بزنید: با بیمه و رضایت‌نامه، یا بدون بیمه.');
    return cover;
}

const previewSchema = z.object({
    service_id: z.coerce.number().int().positive(),
    level: z.string().trim().max(64).nullish(),
    price: z.coerce.number().int().min(0),
    /** Units of a per-tooth or per-arch price (decisions/0304): the insurer pays per unit within its yearly limit. */
    quantity: z.coerce.number().int().min(1).max(32).default(1),
    /** Which of the patient's policies (decisions/0225); none: the one that pays the most. */
    insurer_id: z.coerce.number().int().min(0).nullish().transform((v) => v || null),
});

/** What «درمان جدید» shows before it starts: every policy that covers it, the chosen cover and whether the patient's choice is needed. */
/** `reason` (decisions/0304): why nothing pays, or what limits the cover, in words; null when nothing to say. */
export interface CoverPreview { options: Array<{ insurer_id: number; insurer: string; pays: number }>; cover: TreatmentCover | null; reason: string | null; difference: number; choice_required: boolean }

/**
 * The patient's cover for a treatment about to start, at a level and price. Throws 404 for another clinic's
 * patient or treatment. No side effects.
 */
export async function coverPreview(user: AuthUser, patientId: number, input: unknown): Promise<CoverPreview> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const v = parse(previewSchema, input);
    const service = await db().selectFrom('services').select('id').where('id', '=', v.service_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!service) throw new HttpError(404);
    const units = { quantity: v.quantity };
    const covers = await patientCovers(db(), clinicId, patientId, v.service_id, v.price, v.level || null, units);
    const { cover, reason } = await coverOutcome(db(), clinicId, patientId, v.service_id, v.price, v.level || null, v.insurer_id, units);
    return { options: covers.map((c) => ({ insurer_id: c.insurer_id, insurer: c.insurer, pays: c.split.insurer })), cover, reason, difference: differenceOf(cover), choice_required: choiceRequired(cover) };
}

/** Whether the treatment has a signed consent to its difference. No side effects. */
async function consentSigned(conn: Conn, clinicId: number, treatmentId: number): Promise<boolean> {
    const d = await conn.selectFrom('documents').select('id').where('clinic_id', '=', clinicId).where('treatment_id', '=', treatmentId).where('template', 'like', `${CONSENT_TEMPLATE}@%`).executeTakeFirst();
    return !!d;
}

/**
 * Before a treatment's contract goes out for signing: throws ValidationError('template') when its frozen
 * cover has a difference and the consent is not signed yet, so the difference is never owed before it.
 */
export async function assertConsentBeforeContract(clinicId: number, treatmentId: number): Promise<void> {
    if (differenceOf(await frozenCover(db(), clinicId, treatmentId)) <= 0) return;
    if (!(await consentSigned(db(), clinicId, treatmentId))) throw ValidationError.of('template', 'اول «رضایت‌نامهٔ مابه‌التفاوت بیمه» این درمان را امضا کنید؛ قرارداد بعد از آن فرستاده می‌شود.');
}

/**
 * The consent was signed (in the signature's transaction). Where the clinic charges after the contract, the
 * contract still activates the plan; else the consent does. Result: plans activated. Side effects as
 * onContractSigned (charges, the claim, audit `plan.activated`).
 */
export async function onConsentSigned(tx: Tx, clinicId: number, treatmentId: number, actor: number): Promise<number> {
    const t = await tx.selectFrom('patient_treatments').select('service_id').where('id', '=', treatmentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!t || (await chargeAfterContract(clinicId, t.service_id))) return 0;
    return onContractSigned(tx, clinicId, treatmentId, actor);
}
