/**
 * Automatic image correction of documents (phase 3.7, decisions/0070), with the kit's imaging module
 * (Core decisions/0030) on this server. A picture filed as a document is queued; the worker makes a
 * corrected copy in the background; a person accepts or rejects it.
 *
 * Rules (owner's decisions 2026-10-27):
 * - the correction runs in the background on the clinic's worker, never while someone waits;
 * - nothing changes what the record shows until a person accepts the copy;
 * - the file as it arrived is never deleted: on accepting it moves to `original_path` and stays
 *   reachable as «فایل اصلی»; a rejected copy is kept too;
 * - how a picture may be corrected follows its kind's group: radiographs and clinical photos are only
 *   turned upright; paper is also trimmed and made readable.
 * The review page (decisions/0071) lists every waiting copy and accepts them together.
 * Never: correct a PDF; read or change another clinic's documents.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { CORRECTION_STEPS, correctable, correctImage, type CorrectionProfile, type CorrectionStep } from '../../connector/index.js';
import { audit } from '../audit/audit.js';
import { readStored, storeUpload } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { groupOf, type Group } from './documentCatalogue.js';
import { clinicKinds, kindLabels } from './documentKinds.js';

/** The correction state a new document starts with: queued for a picture, nothing for anything else. */
export const correctionFor = (mime: string | null): 'queued' | null => (mime && correctable(mime) ? 'queued' : null);

/** How a group's pictures may be corrected. */
const PROFILE: Partial<Record<Group, CorrectionProfile>> = { radiograph: 'radiograph', photo: 'photo' };
const profileOf = (group: Group): CorrectionProfile => PROFILE[group] ?? 'paper';

/** The words for stored step codes. */
export const stepLabels = (steps: string | null): string[] => (steps ? steps.split(',').map((s) => CORRECTION_STEPS[s as CorrectionStep] ?? s) : []);

/**
 * One worker step: correct up to `limit` queued documents, oldest first. Each one ends `ready` (a copy
 * waits for a person), `none` (nothing to correct) or `failed` (logged; the document is unchanged).
 * Safe to repeat. Result: how many were handled.
 */
export async function runCorrections(limit = 5): Promise<number> {
    const rows = await db().selectFrom('documents').select(['id', 'clinic_id', 'patient_id', 'kind', 'file_path', 'mime']).where('correction', '=', 'queued').orderBy('id').limit(limit).execute();
    for (const d of rows) {
        try {
            const kinds = await clinicKinds(d.clinic_id);
            const r = await correctImage(await readStored(d.file_path!), d.mime!, profileOf(groupOf(kinds, d.kind)));
            if (!r.changed) {
                await settle(d.id, { correction: 'none' });
                continue;
            }
            const copy = await storeUpload(d.clinic_id, d.patient_id, r.bytes);
            await settle(d.id, { correction: 'ready', corrected_path: copy.path, correction_steps: r.steps.join(',') });
        } catch (err) {
            logger.warn({ err, document: d.id }, 'image correction failed; the document is unchanged');
            await settle(d.id, { correction: 'failed' });
        }
    }
    return rows.length;
}

/** Record a correction's end, only while it is still queued (another worker may have finished it). */
async function settle(id: number, set: { correction: string; corrected_path?: string; correction_steps?: string }): Promise<void> {
    await db().updateTable('documents').set(set).where('id', '=', id).where('correction', '=', 'queued').execute();
}

/**
 * A person accepts a document's corrected copy: the record shows the copy from now on, and the file
 * as it arrived becomes «فایل اصلی». Throws 404 for another clinic's document, ValidationError
 * ('correction') when no copy waits. Side effects: audit `document.correction_accepted`.
 */
export async function acceptCorrection(user: AuthUser, id: number): Promise<void> {
    const d = await readyDocument(user, id);
    const r = await db()
        .updateTable('documents')
        .set({ correction: 'accepted', original_path: d.file_path, file_path: d.corrected_path })
        .where('id', '=', id)
        .where('correction', '=', 'ready')
        .executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw ValidationError.of('correction', 'نسخهٔ اصلاح‌شده‌ای در انتظار نیست.');
    await audit('document.correction_accepted', { type: 'patient', id: d.patient_id }, { document: id, steps: d.correction_steps });
}

/** A person keeps the file as it arrived; the copy is kept, unused. Same errors as acceptCorrection. Audited. */
export async function rejectCorrection(user: AuthUser, id: number): Promise<void> {
    const d = await readyDocument(user, id);
    await db().updateTable('documents').set({ correction: 'rejected' }).where('id', '=', id).where('correction', '=', 'ready').execute();
    await audit('document.correction_rejected', { type: 'patient', id: d.patient_id }, { document: id });
}

async function readyDocument(user: AuthUser, id: number) {
    const d = await db().selectFrom('documents').select(['id', 'patient_id', 'correction', 'file_path', 'corrected_path', 'correction_steps']).where('id', '=', id).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!d) throw new HttpError(404);
    if (d.correction !== 'ready' || !d.corrected_path) throw ValidationError.of('correction', 'نسخهٔ اصلاح‌شده‌ای در انتظار نیست.');
    return d;
}

/** A corrected copy waiting for a person, as the review page lists it. */
export interface WaitingCorrection {
    id: number;
    patient_id: number;
    patient: string;
    kind_label: string;
    title: string | null;
    steps: string[];
}

/** This clinic's documents whose corrected copy waits for a person, oldest first (at most 200). No side effects. */
export async function correctionsWaiting(clinicId: number): Promise<WaitingCorrection[]> {
    const [rows, labels] = await Promise.all([
        db()
            .selectFrom('documents as d')
            .innerJoin('patients as p', 'p.id', 'd.patient_id')
            .select(['d.id', 'd.patient_id', 'd.kind', 'd.title', 'd.correction_steps', 'p.first_name', 'p.last_name'])
            .where('d.clinic_id', '=', clinicId)
            .where('d.correction', '=', 'ready')
            .orderBy('d.id')
            .limit(200)
            .execute(),
        kindLabels(clinicId),
    ]);
    return rows.map((r) => ({ id: r.id, patient_id: r.patient_id, patient: `${r.first_name} ${r.last_name}`, kind_label: labels[r.kind] ?? r.kind, title: r.title, steps: stepLabels(r.correction_steps) }));
}

/**
 * «پذیرفتن همه» on the review page: accept each listed copy the person saw. A copy no longer waiting
 * (accepted by someone else meanwhile) is counted as left, not an error. Result: how many were
 * accepted and left. Side effects: as acceptCorrection, per document.
 */
export async function acceptCorrections(user: AuthUser, ids: number[]): Promise<{ accepted: number; left: number }> {
    const out = { accepted: 0, left: 0 };
    for (const id of ids) {
        try {
            await acceptCorrection(user, id);
            out.accepted++;
        } catch (e) {
            if (!(e instanceof ValidationError || e instanceof HttpError)) throw e;
            out.left++;
        }
    }
    return out;
}
