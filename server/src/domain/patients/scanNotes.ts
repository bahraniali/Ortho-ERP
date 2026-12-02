/**
 * The scan viewer's rulers and notes (phase 11.4, decisions/0119): what a doctor measured or wrote on
 * a DICOM radiograph or an STL model of the patient's record.
 *
 * Rules it guarantees:
 * - the file is never changed: annotations live beside it, sealed like the record's notes;
 * - a save replaces the document's whole list (the viewer sends what it shows), audited;
 * - points are in the file's own coordinates (pixels for DICOM, model units for STL), so a ruler stays
 *   on the same spot at any zoom; millimetres are what the viewer computed from the file's spacing.
 * Never: annotate a picture or a PDF (they have the correction flow), or another clinic's document.
 */
import { db } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { viewerFor } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';

const point = z.array(z.number().finite()).min(2).max(3);

/** One ruler (two points and its length) or one note (a point and its words). */
const annotationSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('ruler'), points: z.array(point).length(2), mm: z.number().min(0).max(10000).nullish().transform((v) => v ?? null) }),
    z.object({ type: z.literal('note'), points: z.array(point).length(1), text: z.string().trim().min(1, 'متن یادداشت را بنویسید.').max(200) }),
]);
export type Annotation = z.infer<typeof annotationSchema>;

// 200 is far above what one scan needs and keeps a save small.
const listSchema = z.object({ annotations: z.array(annotationSchema).max(200, 'حداکثر ۲۰۰ اندازه یا یادداشت.') });

/** The annotations of these documents of the clinic, by document id (empty lists are left out). */
export async function annotationsOf(clinicId: number, documentIds: number[]): Promise<Map<number, Annotation[]>> {
    if (!documentIds.length) return new Map();
    const rows = await db().selectFrom('document_annotations').select(['document_id', 'data']).where('clinic_id', '=', clinicId).where('document_id', 'in', documentIds).execute();
    return new Map(rows.map((r) => [r.document_id, JSON.parse(open(r.data) ?? '[]') as Annotation[]]));
}

/**
 * Replace a scan's annotations. Throws 404 (no such document in the clinic), ValidationError
 * `annotations` (not a DICOM or STL document, or a bad list). Audited `document.annotated` with the count.
 */
export async function saveAnnotations(user: AuthUser, documentId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const d = await db().selectFrom('documents').select(['id', 'patient_id', 'mime']).where('id', '=', documentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!d) throw new HttpError(404);
    if (!viewerFor(d.mime)) throw ValidationError.of('annotations', 'اندازه و یادداشت فقط روی فایل DICOM یا STL ثبت می‌شود.');
    const { annotations } = parse(listSchema, input);
    const row = { data: seal(JSON.stringify(annotations))!, updated_by: user.id };
    await db().insertInto('document_annotations').values({ document_id: d.id, clinic_id: clinicId, ...row }).onDuplicateKeyUpdate(row).execute();
    await audit('document.annotated', { type: 'patient', id: d.patient_id }, { document: d.id, count: annotations.length });
}
