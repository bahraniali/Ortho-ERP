import type { Request, Response } from 'express';
import { audit } from '../../domain/audit/audit.js';
import { savePhotoSet, savePhotoSetQuietly } from '../../domain/app/telePhotos.js';
import { lab } from '../../domain/lab/client.js';
import { labBinary } from '../../domain/lab/stream.js';
import { ValidationError } from '../../lib/errors.js';
import { back, expectsJson, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, queryStr } from '../support.js';
import { appActor, labCall, labPatients, TREATMENT_LABELS } from './appSupport.js';

/** Progress photos from the app: sets awaiting the clinician's review first, then the recent ones. */

interface PhotoSet {
    id: number;
    account_id: number;
    patient_name?: string;
    taken_at: string;
    review: 'ok' | 'retake' | null;
    review_note?: string | null;
    reviewed_at?: string | null;
    reviewed_by?: string | null;
    photos: Array<{ id: number; view: string }>;
}

export const VIEW_LABELS: Record<string, string> = { front: 'روبه‌رو', frontal: 'روبه‌رو', right: 'سمت راست', left: 'سمت چپ', upper: 'فک بالا', lower: 'فک پایین' };

export async function index(req: Request, res: Response) {
    const a = await appActor(req);
    const [{ sets }, patients] = await Promise.all([labCall(() => lab(a).get<{ sets: PhotoSet[] }>('/photos/sets')), labPatients(a)]);
    const byAccount = new Map(patients.map((p) => [p.account_id, p]));
    const rows = sets
        .map((s) => {
            const p = byAccount.get(s.account_id);
            return { ...s, patient_name: s.patient_name || p?.name || '—', treatment: p ? TREATMENT_LABELS[p.treatment_type] ?? p.treatment_type : null, clinic_patient_id: p?.clinic_patient_id ?? null };
        })
        .sort((x, y) => Number(!!x.review) - Number(!!y.review) || y.taken_at.localeCompare(x.taken_at));
    await render(req, res, 'App/Photos', { sets: rows, views: VIEW_LABELS, set: Number(queryStr(req, 'set')) || null });
}

export async function review(req: Request, res: Response) {
    const set = idParam(req, 'set');
    const b = body(req);
    if (b.review !== 'ok' && b.review !== 'retake') throw ValidationError.of('review', 'نتیجه‌ی بازبینی را انتخاب کنید.');
    const note = String(b.note ?? '').trim();
    if (b.review === 'retake' && !note) throw ValidationError.of('note', 'برای تکرار عکس بنویسید چه چیزی باید درست شود.');
    if (note.length > 1000) throw ValidationError.of('note', 'یادداشت طولانی است.');
    const a = await appActor(req);
    const out = await labCall(() => lab(a).put(`/photos/sets/${set}/review`, { review: b.review, note: note || undefined }));
    // Accepted photos become part of the record (decisions/0022); the review stands even if this fails.
    const saved = b.review === 'ok' ? await savePhotoSetQuietly(req.user(), set) : true;
    if (expectsJson(req)) return void res.json({ ...(out as object), saved_to_record: saved });
    flash(req, { success: b.review === 'ok' ? (saved ? 'عکس‌ها تأیید شد و در مدارک پرونده ذخیره شد.' : 'عکس‌ها تأیید شد؛ ذخیره در پرونده انجام نشد، از دکمهٔ «ذخیره در پرونده» دوباره امتحان کنید.') : 'از بیمار خواسته شد عکس‌ها را دوباره بگیرد.' });
    back(req, res);
}

/** POST /app/photos/sets/:set/save — copy a set into the record again (after a failed try); errors as the lab's. */
export async function saveToRecord(req: Request, res: Response) {
    const n = await labCall(() => savePhotoSet(req.user(), idParam(req, 'set')));
    flash(req, { success: n ? 'عکس‌ها در مدارک پرونده ذخیره شد.' : 'این عکس‌ها پیش‌تر در پرونده ذخیره شده‌اند.' });
    back(req, res);
}

export async function file(req: Request, res: Response) {
    const photo = idParam(req, 'photo');
    const thumb = queryStr(req, 'thumb') === '1';
    const f = await labCall(async () => labBinary(await appActor(req), `/photos/${photo}/${thumb ? 'thumb' : 'file'}`));
    // Opening a full photo is audited (decisions/0046); thumbnails fill the review list and are not a look at one patient.
    if (!thumb) await audit('app.photo.viewed', { type: 'app_photo', id: photo });
    res.set({ 'content-type': f.contentType, 'cache-control': 'private, max-age=600', 'content-disposition': 'inline' }).send(f.body);
}

export async function zip(req: Request, res: Response) {
    const set = idParam(req, 'set');
    const f = await labCall(async () => labBinary(await appActor(req), `/photos/sets/${set}/zip`));
    await audit('app.photos.downloaded', { type: 'app_photo_set', id: set });
    res.set({ 'content-type': f.contentType || 'application/zip', 'content-disposition': `attachment; filename="${f.filename ?? `photos-${set}.zip`}"` }).send(f.body);
}
