/**
 * «عکس از سنسور» (decisions/0338): a person starts a capture for one patient on the bridge computer a periapical sensor's
 * software saves to; each image the bridge sends from that folder while the capture is open goes straight into the
 * patient's record under the chosen radiograph kind. It works for any sensor brand whose software saves its images to a
 * folder (Carestream, Vatech, Dexis, Sopix…), and for a portable unit's laptop running the bridge.
 * Rules it guarantees:
 * - one open capture per bridge device; starting another closes the earlier one;
 * - a capture closes itself 15 minutes after its start or its last image, so an image taken later for another patient
 *   never lands in this record;
 * - filing is the person's act who started the capture (decisions/0069: a person files every inbox file); an image that
 *   cannot be filed (the same image already in the record, say) stays in «مدارک بی‌پرونده» with the reason;
 * - without an open capture, the folder's files go to the inbox as before (decisions/0120).
 * Never: tell the bridge which patient it is; the bridge only sends files.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { clinicKinds } from '../patients/documentKinds.js';
import { fileInboxRow } from '../patients/inbox.js';

/** How long a capture waits for its next image. */
export const CAPTURE_IDLE_MINUTES = 15;

const idleSince = (now: Date) => new Date(now.getTime() - CAPTURE_IDLE_MINUTES * 60_000);

/** The clinic's radiograph kinds a capture can file under, periapical first. */
export async function captureKinds(clinicId: number): Promise<Array<{ code: string; label: string }>> {
    const kinds = (await clinicKinds(clinicId)).filter((k) => k.group === 'radiograph' && !k.hidden);
    return kinds.sort((a, b) => Number(b.code === 'periapical') - Number(a.code === 'periapical')).map((k) => ({ code: k.code, label: k.label }));
}

/** The clinic's bridge computers that send a folder's files, with when each was last heard from. */
export async function captureDevices(clinicId: number) {
    const rows = await db().selectFrom('clinic_devices').select(['id', 'name', 'abilities', 'last_seen_at']).where('clinic_id', '=', clinicId).where('revoked_at', 'is', null).orderBy('name').execute();
    return rows.filter((d) => d.abilities.includes('"folder"')).map((d) => ({ id: d.id, name: d.name, last_seen_at: d.last_seen_at }));
}

/** A patient of the clinic, else 404. */
export async function clinicPatient(clinicId: number, patientId: number): Promise<void> {
    if (!(await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
}

/** The capture open on a device now, if any. */
export async function openCapture(clinicId: number, deviceId: number, now = new Date()) {
    return db().selectFrom('capture_sessions').selectAll().where('clinic_id', '=', clinicId).where('device_id', '=', deviceId).where('closed_at', 'is', null).where('last_at', '>', idleSince(now)).orderBy('id', 'desc').executeTakeFirst();
}

/**
 * Start a capture for a patient. Input: device_id (a bridge with «همگام‌سازی پوشه»), kind (a radiograph kind). Result:
 * the capture's id. Errors: 404 another clinic's patient; 422 a device or kind not offered. Side effects: closes the
 * device's earlier capture; audit `capture.started`.
 */
export async function startCapture(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await clinicPatient(clinicId, patientId);
    const v = parse(z.object({ device_id: z.coerce.number().int().positive('رایانهٔ سنسور را انتخاب کنید.'), kind: z.string().min(1, 'نوع عکس را انتخاب کنید.') }), input);
    if (!(await captureDevices(clinicId)).some((d) => d.id === v.device_id)) throw ValidationError.of('device_id', 'این رایانه «همگام‌سازی پوشه» ندارد؛ در «دستگاه‌های مطب» آن را روشن کنید.');
    if (!(await captureKinds(clinicId)).some((k) => k.code === v.kind)) throw ValidationError.of('kind', 'نوع عکس معتبر نیست.');
    const now = new Date();
    await db().updateTable('capture_sessions').set({ closed_at: now }).where('clinic_id', '=', clinicId).where('device_id', '=', v.device_id).where('closed_at', 'is', null).execute();
    const r = await db().insertInto('capture_sessions').values({ clinic_id: clinicId, device_id: v.device_id, patient_id: patientId, kind: v.kind, started_by: user.id, started_at: now, last_at: now }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('capture.started', { type: 'patient', id: patientId }, { capture: id, device: v.device_id, kind: v.kind });
    return id;
}

/** A capture of the clinic, else 404. */
async function captureOf(clinicId: number, id: number) {
    const c = await db().selectFrom('capture_sessions').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!c) throw new HttpError(404);
    return c;
}

/** A capture as the record's card shows it: open or not, and each image that came with its document or its reason. Errors: 404. */
export async function captureStatus(clinicId: number, id: number, now = new Date()) {
    const c = await captureOf(clinicId, id);
    const images = await db().selectFrom('inbox_files').select(['id', 'name', 'document_id', 'capture_error', 'created_at']).where('clinic_id', '=', clinicId).where('capture_session_id', '=', c.id).orderBy('id').execute();
    return { id: c.id, patient_id: c.patient_id, kind: c.kind, open: !c.closed_at && c.last_at > idleSince(now), images: images.map((i) => ({ id: i.id, name: i.name, document_id: i.document_id, error: i.capture_error, at: i.created_at })) };
}

/** Close a capture: later images go to the inbox. Errors: 404. Side effect: audit `capture.closed`. */
export async function closeCapture(user: AuthUser, id: number): Promise<void> {
    const c = await captureOf(user.clinic!.clinicId, id);
    if (c.closed_at) return;
    await db().updateTable('capture_sessions').set({ closed_at: new Date() }).where('id', '=', c.id).execute();
    await audit('capture.closed', { type: 'patient', id: c.patient_id }, { capture: c.id });
}

/**
 * An image the bridge just put in the inbox: when the device has an open capture, file it in that patient's record for
 * the person who started it, else leave it waiting. Never throws for a filing refusal: the reason stays on the row.
 */
export async function fileCaptured(clinicId: number, deviceId: number, inboxId: number, now = new Date()): Promise<{ document_id: number } | null> {
    const c = await openCapture(clinicId, deviceId, now);
    if (!c) return null;
    await db().updateTable('capture_sessions').set({ last_at: now }).where('id', '=', c.id).execute();
    await db().updateTable('inbox_files').set({ capture_session_id: c.id }).where('id', '=', inboxId).where('clinic_id', '=', clinicId).execute();
    try {
        const documentId = await fileInboxRow({ clinicId, userId: c.started_by }, inboxId, { patient_id: c.patient_id, kind: c.kind });
        return { document_id: documentId };
    } catch (e) {
        const reason = e instanceof ValidationError ? (Object.values(e.errors)[0] ?? 'ثبت نشد.') : 'ثبت نشد.';
        await db().updateTable('inbox_files').set({ capture_error: reason.slice(0, 200) }).where('id', '=', inboxId).execute();
        if (!(e instanceof ValidationError) && !(e instanceof HttpError)) throw e;
        return null;
    }
}
