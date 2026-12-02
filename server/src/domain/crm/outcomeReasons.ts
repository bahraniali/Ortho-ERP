/**
 * Why a consultation did not end in treatment (decisions/0232, owner's ask 2026-11-03): the reasons a
 * deferred («درمان در آینده») or lost («انصراف») lead is closed with, so the clinic can count them later
 * instead of reading hand-written words.
 *
 * Rules it guarantees:
 * - the base reasons come with the app; a clinic adds its own and hides base ones it never uses (the
 *   document-kinds pattern, decisions/0064). A hidden reason is not offered any more; leads already closed
 *   with it keep its label, so old reports do not change;
 * - «سایر» (`other`) is in both lists, cannot be hidden, and always needs a note;
 * - a clinic's own codes start with `c_`, so they never meet a base code.
 * Never: delete a reason (leads point at it), or let one clinic see another's reasons.
 */
import { randomBytes } from 'node:crypto';
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/** The two outcomes that carry a reason. */
export const OUTCOMES = { lost: 'انصراف', deferred: 'درمان در آینده' } as const;
export type Outcome = keyof typeof OUTCOMES;

/** The reason every list ends with; its note says what it was. */
export const OTHER = 'other';

/**
 * The base reasons, in offering order. The lost list is the owner's first draft from the proposal
 * (2026-11-03): price and payment terms are apart because a clinic acts on them differently.
 */
const BASE: Record<Outcome, Array<{ code: string; label: string }>> = {
    lost: [
        { code: 'price', label: 'هزینه زیاد است' },
        { code: 'payment_terms', label: 'شرایط پرداخت و اقساط مناسب نیست' },
        { code: 'other_clinic', label: 'مطب دیگری را انتخاب کرد' },
        { code: 'duration', label: 'مدت درمان طولانی است' },
        { code: 'fear', label: 'ترس یا نگرانی از درمان' },
        { code: 'family', label: 'مخالفت خانواده' },
        { code: 'distance', label: 'فاصله و رفت‌وآمد' },
        { code: 'no_need', label: 'نیازی به درمان نمی‌بیند' },
        { code: 'no_answer', label: 'جواب نمی‌دهد' },
        { code: OTHER, label: 'سایر' },
    ],
    deferred: [
        { code: 'finances', label: 'وضع مالی فعلی' },
        { code: 'travel', label: 'سفر یا تحصیل' },
        { code: 'pregnancy', label: 'بارداری' },
        { code: 'growth', label: 'منتظر رشد کودک' },
        { code: 'other_first', label: 'درمان دیگری باید اول انجام شود' },
        { code: OTHER, label: 'سایر' },
    ],
};

/** One reason as a clinic sees it. */
export interface Reason {
    code: string;
    label: string;
    hidden: boolean;
    custom: boolean;
}

/** The clinic's reasons for one outcome, hidden ones included: base first, then its own, «سایر» last. */
export async function clinicReasons(clinicId: number, outcome: Outcome): Promise<Reason[]> {
    const rows = await db().selectFrom('lead_reasons').select(['code', 'label', 'hidden']).where('clinic_id', '=', clinicId).where('outcome', '=', outcome).orderBy('id').execute();
    const hidden = new Set(rows.filter((r) => r.hidden).map((r) => r.code));
    const base = BASE[outcome].filter((r) => r.code !== OTHER).map((r) => ({ ...r, hidden: hidden.has(r.code), custom: false }));
    const own = rows.filter((r) => r.code.startsWith('c_')).map((r) => ({ code: r.code, label: r.label ?? r.code, hidden: !!r.hidden, custom: true }));
    return [...base, ...own, { code: OTHER, label: 'سایر', hidden: false, custom: false }];
}

/** Both lists, for the settings page and the closing forms. */
export async function allReasons(clinicId: number): Promise<Record<Outcome, Reason[]>> {
    return { lost: await clinicReasons(clinicId, 'lost'), deferred: await clinicReasons(clinicId, 'deferred') };
}

/** Labels of every reason of both outcomes the clinic has ever had, by code: for showing closed leads. */
export async function reasonLabels(clinicId: number): Promise<Record<string, string>> {
    const lists = await allReasons(clinicId);
    return Object.fromEntries([...lists.lost, ...lists.deferred].map((r) => [r.code, r.label]));
}

/**
 * Check a reason picked for closing a lead. Returns its label. Throws ValidationError('reason') when it
 * is missing, unknown or hidden, and ValidationError('note') for «سایر» without a note.
 */
export async function checkedReason(clinicId: number, outcome: Outcome, code: string | null | undefined, note: string | null): Promise<string> {
    const reason = (await clinicReasons(clinicId, outcome)).find((r) => r.code === code && !r.hidden);
    if (!reason) throw ValidationError.of('reason', outcome === 'lost' ? 'دلیل انصراف را انتخاب کنید.' : 'دلیل را انتخاب کنید.');
    if (reason.code === OTHER && !note) throw ValidationError.of('note', 'برای «سایر» توضیح بنویسید.');
    return reason.label;
}

const addSchema = z.object({
    outcome: z.enum(Object.keys(OUTCOMES) as [Outcome, ...Outcome[]]),
    label: z.string().trim().min(2, 'دلیل را بنویسید.').max(80),
});

/**
 * Add a clinic's own reason. Throws ValidationError('label') when the list already has that wording.
 * Side effects: audit `lead_reason.added`.
 */
export async function addReason(user: AuthUser, input: unknown): Promise<string> {
    const v = parse(addSchema, input);
    const clinicId = user.clinic!.clinicId;
    if ((await clinicReasons(clinicId, v.outcome)).some((r) => r.label === v.label)) throw ValidationError.of('label', 'این دلیل در فهرست هست.');
    const code = `c_${randomBytes(4).toString('hex')}`;
    await db().insertInto('lead_reasons').values({ clinic_id: clinicId, outcome: v.outcome, code, label: v.label, created_by: user.id }).execute();
    await audit('lead_reason.added', { type: 'clinic', id: clinicId }, { outcome: v.outcome, code });
    return code;
}

/**
 * Stop offering a reason, or offer it again. Throws 404 for a code the clinic does not have, 422 for
 * «سایر». Side effects: audit `lead_reason.hidden` / `lead_reason.shown`.
 */
export async function setReasonHidden(user: AuthUser, outcome: Outcome, code: string, hidden: boolean): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (code === OTHER) throw ValidationError.of('code', '«سایر» همیشه در فهرست می‌ماند.');
    const reason = (await clinicReasons(clinicId, outcome)).find((r) => r.code === code);
    if (!reason) throw new HttpError(404);
    // A base reason gets its row only when a clinic first hides it.
    await db()
        .insertInto('lead_reasons')
        .values({ clinic_id: clinicId, outcome, code, label: reason.custom ? reason.label : null, hidden: hidden ? 1 : 0, created_by: user.id })
        .onDuplicateKeyUpdate({ hidden: hidden ? 1 : 0 })
        .execute();
    await audit(hidden ? 'lead_reason.hidden' : 'lead_reason.shown', { type: 'clinic', id: clinicId }, { outcome, code });
}
