/**
 * The doctor's instructions for patients (owner's scenario S5, decisions/0020).
 *
 * Each patient has their own list, edited on the patient page by hand or from their treatments' advice
 * (services/treatmentAdvice.ts; the clinic-wide «الگوهای دستور» moved into the treatments, decisions/0289).
 * When the patient is in the app, the list is what they read under «درمان».
 *
 * Guarantees: for a patient in the app, a change is saved here only after ORTHO Lab took it, so the
 * clinic never shows a list the patient does not see; a patient who joins the app with no list of
 * their own starts with the «در اپ» advice of their treatments (sent with the attach call).
 * Never: keep the text in audit data (it can be clinical; the count is enough), or send another
 * clinic's patients.
 */
import { db, transaction } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { lab } from '../lab/client.js';
import { labActorFor } from './actor.js';
import { labFailure } from './patients.js';

/** The lab keeps at most 20 per patient (its MAX_INSTRUCTIONS); the same cap here. */
export const MAX_INSTRUCTIONS = 20;

const text = z.object({
    title: z.string().trim().min(1, 'عنوان را بنویسید.').max(120, 'عنوان حداکثر ۱۲۰ نویسه است.'),
    body: z.string().trim().min(1, 'متن دستور را بنویسید.').max(4000, 'متن دستور حداکثر ۴۰۰۰ نویسه است.'),
});
const listSchema = z.object({ instructions: z.array(text).max(MAX_INSTRUCTIONS, `حداکثر ${MAX_INSTRUCTIONS} دستور برای هر بیمار.`) });

export interface Instruction {
    title: string;
    body: string;
}

/** One patient's instructions in the doctor's order. */
export async function instructionsOf(clinicId: number, patientId: number): Promise<Instruction[]> {
    return db()
        .selectFrom('patient_instructions')
        .select(['title', 'body'])
        .where('clinic_id', '=', clinicId)
        .where('patient_id', '=', patientId)
        .orderBy('position')
        .orderBy('id')
        .execute();
}

async function replaceLocal(clinicId: number, patientId: number, list: Instruction[], by: number | null): Promise<void> {
    await transaction(async (tx) => {
        // A signed action's instruction the staff kept unchanged keeps its topic, so the next signature
        // on that topic still replaces it rather than adding a second one (decisions/0063).
        const kept = await tx.selectFrom('patient_instructions').select(['title', 'body', 'source']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('source', 'is not', null).execute();
        const sourceOf = (x: Instruction) => kept.find((k) => k.title === x.title && k.body === x.body)?.source ?? null;
        await tx.deleteFrom('patient_instructions').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).execute();
        if (!list.length) return;
        await tx
            .insertInto('patient_instructions')
            .values(list.map((x, i) => ({ clinic_id: clinicId, patient_id: patientId, title: x.title, body: x.body, source: sourceOf(x), position: i, created_by: by })))
            .execute();
    });
}

/**
 * Replace a patient's instructions. For a patient in the app the lab is told first, and a failure
 * there (503/422…) leaves both sides unchanged. Side effects: audit `patient.instructions_updated`
 * (count only); the lab pushes «دستور تازه از پزشک» to the patient's phone.
 */
export async function setInstructions(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const { instructions } = parse(listSchema, input);
    const p = await db()
        .selectFrom('patients')
        .select(['id', 'app_account_id', 'app_doctor_user_id'])
        .where('id', '=', patientId)
        .where('clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!p) throw new HttpError(404);
    if (p.app_account_id) {
        try {
            await lab(await labActorFor(user, p)).put(`/patients/${p.app_account_id}/instructions`, { instructions });
        } catch (e) {
            labFailure(e);
        }
    }
    await replaceLocal(clinicId, p.id, instructions, user.id);
    await audit('patient.instructions_updated', { type: 'patient', id: p.id }, { count: instructions.length, app: !!p.app_account_id });
}

/**
 * What a patient joining the app starts with: their own list when they have one, else `fromTreatments` (the
 * «در اپ» advice of their treatments, treatmentAdvice.ts `appAdviceOfPatient`), saved as their list so the
 * patient page shows what the patient sees.
 */
export async function startingInstructions(clinicId: number, patientId: number, fromTreatments: Instruction[], by: number | null): Promise<Instruction[]> {
    const own = await instructionsOf(clinicId, patientId);
    if (own.length) return own;
    const first = fromTreatments.slice(0, MAX_INSTRUCTIONS);
    if (first.length) await replaceLocal(clinicId, patientId, first, by);
    return first;
}

/**
 * Keep the list ORTHO Lab answered the attach call with, when the clinic sent none: the lab's defaults for a lab
 * order's service (the lab's decisions/0018, owner's ask 2026-12-15), so the clinic shows what the patient reads
 * and the doctor edits it here. A list the clinic sent, or a missing answer (an older lab), changes nothing.
 */
export async function adoptLabStartingList(clinicId: number, patientId: number, sent: Instruction[], answered: Instruction[] | undefined, by: number | null): Promise<void> {
    if (sent.length || !answered?.length) return;
    await replaceLocal(clinicId, patientId, answered.slice(0, MAX_INSTRUCTIONS), by);
}

/**
 * Send a patient's whole list to ORTHO Lab, after a change made here (a signed session's advice, decisions/0289).
 * Result: `sent`, `not_in_app` (nothing to do) or `failed` (logged without the text; the staff's next save of
 * the list sends it whole again, decisions/0020). Never throws for the lab's failures.
 */
export async function pushListToApp(user: AuthUser, patientId: number): Promise<'sent' | 'not_in_app' | 'failed'> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('patients').select(['id', 'app_account_id', 'app_doctor_user_id']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p?.app_account_id) return 'not_in_app';
    try {
        await lab(await labActorFor(user, p)).put(`/patients/${p.app_account_id}/instructions`, { instructions: await instructionsOf(clinicId, p.id) });
        return 'sent';
    } catch (err) {
        logger.warn({ status: (err as { status?: number }).status }, 'the patient\'s instructions did not reach the patient app');
        return 'failed';
    }
}
