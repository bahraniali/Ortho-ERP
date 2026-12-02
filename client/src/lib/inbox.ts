/**
 * What the unfiled inbox (decisions/0069) and the review page (decisions/0071) share: an inbox
 * file as the server sends it, its preview's address, and where its suggestion came from in words.
 */
import { faNum } from '@/lib/format';

export interface Suggestion { patient_id: number; patient: string; treatment_id: number | null; kind: string | null; kind_label: string | null; by: string; confidence: number; reasons: string[] }
export interface Sheet { code: string; patient: string; treatment: string | null; kind_label: string | null }
export interface InboxFile {
    id: number;
    batch: string;
    name: string | null;
    mime: string;
    size: number;
    status: 'pending' | 'filed' | 'set_aside';
    created_at: string;
    by: string | null;
    cover: Sheet | null;
    suggestion: Suggestion | null;
    /** The kind guessed on arrival from the name and the picture (decisions/0120); only pre-filled. */
    guessed: { kind: string; kind_label: string } | null;
    document_id: number | null;
    note: string | null;
}

/** The file's preview address (audited on the server). */
export const fileUrl = (f: InboxFile) => route('documents.inbox.show', f.id);

/** Where a suggestion came from, in words: the cover sheet, or the page's text with what it rests on and how sure. */
export const suggestionSource = (s: Suggestion) => (s.by === 'ocr' ? `از خواندن متن: ${s.reasons.join('، ')} · ${faNum(s.confidence)}٪` : 'از برگهٔ اول مدارک بیمار');

