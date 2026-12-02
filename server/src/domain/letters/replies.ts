/**
 * The recipient's reply to a letter and the clinic's closing of it (phase 6.4, decisions/0089).
 *
 * A letter waits for the answer its template names (REPLY_KINDS): nothing, a written reply, or the
 * health clearance form. The recipient answers once, through the same opened link as the letter
 * (decisions/0088); the clinic then reads it on the letter's page and closes the letter.
 *
 * Rules:
 * - one reply per letter, never changed: a second answer needs a new letter (the reply is evidence);
 * - the reply is medical information about the patient, so it is sealed;
 * - the clearance form is ready-made (owner's design 2026-10-27, «نامهٔ سلامت با فرم آماده»): an
 *   outcome, the usual points a dentist must know before treatment, and a note; «با ملاحظات» and
 *   «فعلاً منع» need the note, so the clinic knows what to do;
 * - a reply moves the letter to answered; the clinic closes an answered letter, or one that needs
 *   no reply once it went; audited `letter.answered` and `letter.closed`.
 * Never: take a reply for a letter that waits for none, or before the recipient opened it with a code.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { REPLY_KINDS, type ReplyKind } from './templates.js';

/** The clearance form's outcomes. */
export const CLEARANCE_OUTCOMES = { ready: 'بلامانع', conditions: 'با رعایت ملاحظات', not_now: 'فعلاً منع درمان' } as const;
export type ClearanceOutcome = keyof typeof CLEARANCE_OUTCOMES;

/**
 * The points a physician ticks on the clearance form: what changes how a dentist treats (decided by
 * the development team under the owner's go 2026-10-31; to review with a dentist).
 */
export const CLEARANCE_POINTS = {
    prophylaxis: 'نیاز به آنتی‌بیوتیک پیشگیری پیش از کار خون‌ریزی‌دار',
    anticoagulant: 'مصرف داروی ضدانعقاد یا ضدپلاکت',
    bisphosphonate: 'مصرف بیس‌فسفونات یا داروی مؤثر بر استخوان',
    diabetes: 'دیابت کنترل‌نشده',
    allergy: 'حساسیت دارویی یا به نیکل/لاتکس',
    cardiac: 'بیماری قلبی نیازمند احتیاط',
    other: 'ملاحظهٔ دیگر (در توضیح)',
} as const;
export type ClearancePoint = keyof typeof CLEARANCE_POINTS;

/** A reply as the clinic and the recipient see it. */
export type LetterReply =
    | { kind: 'text'; text: string; name: string; at: string }
    | { kind: 'clearance'; outcome: ClearanceOutcome; outcome_label: string; points: Array<{ code: ClearancePoint; label: string }>; note: string; name: string; at: string };

const name = z.string().trim().min(3, 'نام خود را بنویسید.').max(150);
const textSchema = z.object({ name, text: z.string().trim().min(5, 'پاسخ را بنویسید.').max(4000) });
const clearanceSchema = z
    .object({
        name,
        outcome: z.enum(Object.keys(CLEARANCE_OUTCOMES) as [ClearanceOutcome, ...ClearanceOutcome[]], { errorMap: () => ({ message: 'نتیجه را انتخاب کنید.' }) }),
        points: z.array(z.enum(Object.keys(CLEARANCE_POINTS) as [ClearancePoint, ...ClearancePoint[]])).max(10).default([]),
        note: z.string().trim().max(2000).default(''),
    })
    .refine((v) => v.outcome === 'ready' || v.note.length >= 5, { path: ['note'], message: 'ملاحظات یا دلیل را بنویسید.' })
    .refine((v) => !v.points.includes('other') || v.note.length >= 5, { path: ['note'], message: 'ملاحظهٔ دیگر را در توضیح بنویسید.' });

type Stored = { text?: string; outcome?: ClearanceOutcome; points?: ClearancePoint[]; note?: string };

/** The reply of a letter row, or null. */
export function replyOf(row: { reply_kind: string; reply: string | null; replied_at: Date | null; replied_name: string | null }): LetterReply | null {
    if (!row.replied_at) return null;
    const v = readJson<Stored>(open(row.reply), {});
    const base = { name: row.replied_name ?? '', at: row.replied_at.toISOString() };
    if (row.reply_kind === 'clearance') {
        const outcome = v.outcome ?? 'ready';
        return { kind: 'clearance', outcome, outcome_label: CLEARANCE_OUTCOMES[outcome], points: (v.points ?? []).map((code) => ({ code, label: CLEARANCE_POINTS[code] })), note: v.note ?? '', ...base };
    }
    return { kind: 'text', text: v.text ?? '', ...base };
}

/**
 * Take the recipient's reply to an opened letter. The caller checked that this browser opened it with
 * a code. Errors: ValidationError 'letter' (no reply asked, already answered, cancelled), the form's
 * fields. Side effects: the sealed reply, status answered; audit `letter.answered`.
 */
export async function takeReply(letterId: number, input: unknown): Promise<void> {
    const row = await db().selectFrom('letters').select(['id', 'clinic_id', 'patient_id', 'reply_kind', 'replied_at', 'status']).where('id', '=', letterId).executeTakeFirstOrThrow();
    const kind = row.reply_kind as ReplyKind;
    if (kind === 'none' || !(kind in REPLY_KINDS)) throw ValidationError.of('letter', 'این نامه پاسخی نمی‌خواهد.');
    if (row.replied_at || ['closed', 'cancelled', 'draft'].includes(row.status)) throw ValidationError.of('letter', 'پاسخ این نامه پیش‌تر ثبت شده یا نامه بسته است.');
    const { name: who, ...answer } = kind === 'clearance' ? parse(clearanceSchema, input) : parse(textSchema, input);
    const done = await db()
        .updateTable('letters')
        .set({ reply: seal(toJson(answer)), replied_at: new Date(), replied_name: who, status: 'answered' })
        .where('id', '=', letterId)
        .where('replied_at', 'is', null)
        .executeTakeFirst();
    if (!Number(done.numUpdatedRows)) throw ValidationError.of('letter', 'پاسخ این نامه پیش‌تر ثبت شده است.');
    await audit('letter.answered', { type: 'patient', id: row.patient_id }, { letter: letterId, clinic: row.clinic_id, kind });
}

const closeSchema = z.object({ reason: z.string().trim().max(255).default('') });

/**
 * Close a sent letter: answered, needing no reply, or given up on (the patient went elsewhere, the
 * work was done without a reply). A letter still waiting for its reply needs a reason, so an
 * unanswered referral never disappears from the record silently. Throws 404, ValidationError
 * 'letter' (a draft, cancelled or closed) and 'reason'. Side effect: audit `letter.closed`.
 */
export async function closeLetter(user: AuthUser, letterId: number, input: unknown = {}): Promise<void> {
    const row = await db().selectFrom('letters').select(['id', 'patient_id', 'status', 'reply_kind', 'replied_at']).where('id', '=', letterId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    if (['draft', 'cancelled', 'closed'].includes(row.status)) throw ValidationError.of('letter', 'فقط نامهٔ ارسال‌شده بسته می‌شود.');
    const { reason } = parse(closeSchema, input);
    const waiting = row.reply_kind !== 'none' && !row.replied_at;
    if (waiting && reason.length < 3) throw ValidationError.of('reason', 'این نامه هنوز پاسخ نگرفته است؛ دلیل بستن را بنویسید.');
    await db().updateTable('letters').set({ status: 'closed', closed_at: new Date(), close_reason: reason || null }).where('id', '=', letterId).execute();
    await audit('letter.closed', { type: 'patient', id: row.patient_id }, { letter: letterId, ...(waiting ? { unanswered: true } : {}) });
}
