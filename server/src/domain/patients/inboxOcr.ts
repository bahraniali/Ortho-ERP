/**
 * Reading the text of unfiled pages (phase 3.8, decisions/0071), with the kit's Persian OCR (Core
 * decisions/0031) on this server: the worker reads each waiting picture in the inbox and, when the
 * page names one of this clinic's patients, writes a suggestion a person confirms on the review page.
 *
 * Rules (the phase's gate, owner's decision 2026-10-27):
 * - a suggestion only: nothing is filed until a person confirms it;
 * - a patient is suggested only from an identifier that points at exactly one of this clinic's
 *   patients: a national code (its check digit verified by the kit, found through its blind index)
 *   or a mobile; a name alone is never enough, because OCR misreads names and names repeat;
 * - a cover sheet's suggestion (a person printed it for this patient) always wins over OCR;
 * - the page's text is never kept or logged: it is a patient's, and only the suggestion is needed.
 * Never: read another clinic's patients; read a PDF (the kit reads pictures only).
 */
import { blindIndex } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { db } from '../../db/index.js';
import { findPageFields, readPageText, type PageFields } from '../../connector/index.js';
import { readStored } from '../files/files.js';
import { kindLabels } from './documentKinds.js';

/** What a suggestion can rest on, in words. */
const REASONS: Record<string, string> = { national_code: 'کد ملی', mobile: 'موبایل', kind: 'عنوان برگه' };

/** The words for stored reason codes. */
export const reasonLabels = (codes: string | null): string[] => (codes ? codes.split(',').map((c) => REASONS[c] ?? c) : []);

/** A suggestion read from a page: the patient (or none), the kind (or none), how sure, and why. */
export interface PageSuggestion {
    patient_id: number | null;
    kind: string | null;
    confidence: number;
    reasons: string[];
}

/**
 * One worker step: read up to `limit` queued inbox pictures, oldest first. Each ends `done` (a
 * suggestion written), `none` (nothing found), `skipped` (filed, set aside or given a cover sheet's
 * suggestion meanwhile) or `failed` (logged without the text; the file is unchanged). Safe to repeat.
 * Result: how many were handled.
 */
export async function runInboxOcr(limit = 3): Promise<number> {
    const rows = await db().selectFrom('inbox_files').select(['id', 'clinic_id', 'file_path', 'mime', 'status', 'cover_sheet_id', 'suggested_by']).where('ocr', '=', 'queued').orderBy('id').limit(limit).execute();
    for (const f of rows) {
        if (f.status !== 'pending' || f.cover_sheet_id || f.suggested_by === 'cover') {
            await settle(f.id, { ocr: 'skipped' });
            continue;
        }
        try {
            const page = await readPageText(await readStored(f.file_path), f.mime);
            const s = await suggestFromPage(f.clinic_id, findPageFields(page.text), page.text, page.confidence);
            if (!s.patient_id) {
                await settle(f.id, { ocr: 'none' });
                continue;
            }
            // A cover sheet read meanwhile keeps its suggestion: only an empty or OCR one is replaced.
            await db()
                .updateTable('inbox_files')
                .set({ ocr: 'done', ocr_reason: s.reasons.join(','), suggested_patient_id: s.patient_id, suggested_treatment_id: null, suggested_kind: s.kind, suggested_by: 'ocr', confidence: s.confidence })
                .where('id', '=', f.id)
                .where('ocr', '=', 'queued')
                .where((eb) => eb.or([eb('suggested_by', 'is', null), eb('suggested_by', '=', 'ocr')]))
                .execute();
            // Only when the update above did not apply (a cover sheet came first) is the row still queued.
            await settle(f.id, { ocr: 'skipped' });
        } catch (err) {
            logger.warn({ err: err instanceof Error ? err.message : String(err), inbox_file: f.id }, 'reading an inbox page failed; the file is unchanged');
            await settle(f.id, { ocr: 'failed' });
        }
    }
    return rows.length;
}

/** Record a reading's end, only while it is still queued. */
async function settle(id: number, set: { ocr: string }): Promise<void> {
    await db().updateTable('inbox_files').set(set).where('id', '=', id).where('ocr', '=', 'queued').execute();
}

/**
 * Who and what a page's identifiers point at in this clinic. The patient: the one a national code
 * names (98 when a mobile on the page names the same one, else 90), else the one patient a mobile
 * names (75); none when the identifiers disagree or a mobile is shared. A page the reader was unsure
 * of (under 60) loses 15. The kind: the one document kind whose title is printed on the page. No
 * side effects.
 */
export async function suggestFromPage(clinicId: number, fields: PageFields, text: string, readConfidence: number): Promise<PageSuggestion> {
    const byCode = await patientsWhere(clinicId, 'national_code_hash', fields.national_codes.map((c) => blindIndex(c)).filter((h): h is string => h !== null));
    const byMobile = await patientsWhere(clinicId, 'mobile', fields.mobiles);
    const kind = await kindOnPage(clinicId, text);
    const reasons: string[] = [];
    let patient: number | null = null;
    let confidence = 0;
    if (byCode.length === 1) {
        patient = byCode[0];
        const agrees = byMobile.includes(patient);
        confidence = agrees ? 98 : 90;
        reasons.push('national_code', ...(agrees ? ['mobile'] : []));
    } else if (byCode.length === 0 && byMobile.length === 1) {
        patient = byMobile[0];
        confidence = 75;
        reasons.push('mobile');
    }
    if (!patient) return { patient_id: null, kind: null, confidence: 0, reasons: [] };
    if (kind) reasons.push('kind');
    return { patient_id: patient, kind, confidence: readConfidence < 60 ? confidence - 15 : confidence, reasons };
}

/** This clinic's distinct patients whose column is one of the values. */
async function patientsWhere(clinicId: number, column: 'national_code_hash' | 'mobile', values: string[]): Promise<number[]> {
    if (!values.length) return [];
    const rows = await db().selectFrom('patients').select('id').where('clinic_id', '=', clinicId).where(column, 'in', values).execute();
    return [...new Set(rows.map((r) => r.id))];
}

/** The one kind whose title is printed on the page, or null when none or several are. */
async function kindOnPage(clinicId: number, text: string): Promise<string | null> {
    const page = plain(text);
    const found = Object.entries(await kindLabels(clinicId)).filter(([, label]) => plain(label).length >= 4 && page.includes(plain(label)));
    return found.length === 1 ? found[0][0] : null;
}

/**
 * Text compared as a reader sees it: Arabic yeh, kaf and teh marbuta as Persian, without the hamza
 * mark, spaces and half-spaces (OCR reads them unevenly).
 */
const plain = (s: string) => s.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[ةۀ]/g, 'ه').replace(/[\u0654\u200c\s]+/g, '');
