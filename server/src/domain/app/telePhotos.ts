/**
 * Tele-exam photos into the patient record (owner's scenario S7, decisions/0022). When a clinician
 * accepts a photo set the patient sent from the app, its photos are copied from ORTHO Lab into the
 * record's documents (kind `photos`), sealed and stored like any other patient file.
 *
 * Guarantees: a photo is saved once (`documents.source_ref = app-photo:<id>`); only a set of a
 * patient attached to this clinic is saved; a failure here never undoes the review (the lab is the
 * record of the review; the copy is retried on the next review or by the button on the photos page).
 * On a mirror (decisions/0365) the photos go to the clinic server as `app.photo` commands instead.
 * Never: save sets sent back for a retake, or photos of another clinic's patients.
 */
import { db } from '../../db/index.js';
import type { PhotoView } from '../patients/documentCatalogue.js';
import { logger } from '../../lib/logger.js';
import { localDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import { correctionFor } from '../patients/corrections.js';
import { sniff, storeUpload } from '../files/files.js';
import { sealBuffer } from '../../lib/crypto.js';
import { isMirror } from '../edition/edition.js';
import { enqueueCommand } from '../sync/commands.js';
import type { AuthUser } from '../identity/users.js';
import { lab } from '../lab/client.js';
import { labBinary } from '../lab/stream.js';
import { labActorFor } from './actor.js';

const VIEW_TITLES: Record<string, string> = { front: 'روبه‌رو', frontal: 'روبه‌رو', right: 'سمت راست', left: 'سمت چپ', upper: 'فک بالا', lower: 'فک پایین' };
/** The app's views as pictures of the standard series (decisions/0066): the app photographs inside the mouth. */
const SERIES_VIEW: Record<string, PhotoView> = { front: 'intra_front', frontal: 'intra_front', right: 'intra_right', left: 'intra_left', upper: 'occlusal_upper', lower: 'occlusal_lower' };

interface LabSet { id: number; account_id: number; taken_at: string; review: 'ok' | 'retake' | null; photos: Array<{ id: number; view: string }> }

/**
 * Copy one accepted set's photos into the record. Result: how many were newly saved (0 when already
 * saved, the set is unknown or not accepted, or its patient is not attached here). Throws only for
 * lab or storage failures. Side effect: audit `document.app_photos` with the count.
 */
export async function savePhotoSet(user: AuthUser, setId: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const actor = await labActorFor(user);
    const { sets } = await lab(actor).get<{ sets: LabSet[] }>('/photos/sets');
    const set = sets.find((s) => s.id === setId);
    if (!set || set.review !== 'ok') return 0;
    const patient = await db().selectFrom('patients').select('id').where('clinic_id', '=', clinicId).where('app_account_id', '=', set.account_id).where('app_link_conflict', '=', 0).executeTakeFirst();
    if (!patient) return 0;
    const refs = set.photos.map((p) => refOf(p.id));
    const have = new Set((await db().selectFrom('documents').select('source_ref').where('clinic_id', '=', clinicId).where('source_ref', 'in', refs).execute()).map((d) => d.source_ref));
    let saved = 0;
    for (const p of set.photos) {
        if (have.has(refOf(p.id))) continue;
        const bin = await labBinary(actor, `/photos/${p.id}/file`);
        const photo = { id: p.id, view: p.view, takenAt: set.taken_at };
        if (isMirror()) saved += await queuePhoto(user, patient.id, photo, bin.body);
        else saved += Number(await saveAppPhoto(clinicId, patient.id, photo, bin.body, user.id));
    }
    if (saved && !isMirror()) await audit('document.app_photos', { type: 'patient', id: patient.id }, { set: set.id, saved });
    return saved;
}

const refOf = (photoId: number) => `app-photo:${photoId}`;

/** One app photo as the lab describes it. */
export interface AppPhoto { id: number; view: string; takenAt: string | null }

/**
 * Store one app photo in the record (kind `photos`, its view in the standard series), accepted by `userId`.
 * Result: true when it is new, false when `app-photo:<id>` was saved before. Throws for a file that is not an
 * accepted picture or a storage failure. Used by `savePhotoSet` and by the clinic server for a photo a mirror
 * queued (decisions/0365).
 */
export async function saveAppPhoto(clinicId: number, patientId: number, photo: AppPhoto, bytes: Buffer, userId: number | null): Promise<boolean> {
    const file = await storeUpload(clinicId, patientId, bytes);
    const now = new Date();
    const r = await db()
        .insertInto('documents')
        .ignore()
        .values({ clinic_id: clinicId, patient_id: patientId, kind: 'photos', view: SERIES_VIEW[photo.view] ?? null, title: `عکس اپلیکیشن · ${VIEW_TITLES[photo.view] ?? photo.view}`, taken_on: photo.takenAt ? localDate(new Date(photo.takenAt)) : null, file_path: file.path, mime: file.mime, size: file.size, correction: correctionFor(file.mime), source: 'patient', source_ref: refOf(photo.id), accepted_by: userId, accepted_at: now, created_by: userId })
        .executeTakeFirst();
    return Number(r.numInsertedOrUpdatedRows ?? 0) > 0;
}

/**
 * On a mirror (decisions/0365) an accepted photo goes to the clinic server as an `app.photo` command with the
 * photo sealed, instead of into the record here. Result: 1 when newly queued.
 */
async function queuePhoto(user: AuthUser, patientId: number, photo: AppPhoto, bytes: Buffer): Promise<number> {
    const staff = user.clinic!;
    const r = await enqueueCommand({
        clinicId: staff.clinicId,
        type: 'app.photo',
        idempotencyKey: `app:${photo.id}`,
        actor: { kind: 'staff', userId: user.id, staffId: staff.staffId },
        payload: { patient_id: patientId, kind: 'photos', view: photo.view, taken_at: photo.takenAt, external_id: photo.id, mime: sniff(bytes)?.mime ?? null },
        file: sealBuffer(bytes),
    });
    return Number(r.created);
}

/** `savePhotoSet` for the review flow: failures are logged and reported as false, never thrown. */
export async function savePhotoSetQuietly(user: AuthUser, setId: number): Promise<boolean> {
    try {
        await savePhotoSet(user, setId);
        return true;
    } catch (e) {
        logger.warn({ err: e, setId }, 'saving app photos into the record failed');
        return false;
    }
}
