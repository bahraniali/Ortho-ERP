/**
 * «پروندهٔ درمان» row states (decisions/0305, owner's decision 2 of 2026-11-10: «طرح درمان، ترتیب درمان‌های لازم رو در
 * یک پرونده درمان جمع می‌کنه»): each row of the file is a proposed treatment that the patient accepts, puts off or
 * declines, row by row, before the accepted ones are activated (planStart.ts).
 *
 * Rules it guarantees:
 * - the states are proposed (پیشنهادی), accepted (پذیرفته), later (بعداً, with a follow-up day), declined (رد, with a
 *   reason from the clinic's lost list, crm/outcomeReasons.ts) and started (شروع‌شده, set only by an activation);
 *   a started row shows its treatment's own status (active, completed, stopped) instead;
 * - a declined row is never deleted: it is the funnel's evidence and the follow-up's (sales.md, owner 2026-11-10);
 * - «بعداً» opens one reception task due on its day (`plan_row:<id>`); leaving «بعداً» closes it;
 * - only an open general file's rows not started yet change state; every change is audited `plan.row_state`.
 * Never: start a treatment, write money, or touch another clinic's row.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { jalaliLabel, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { checkedReason } from '../crm/outcomeReasons.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { storedTeeth } from './planRows.js';
import { settleProposal } from './fileContract.js';
import { referralRowDeclined } from './referrals.js';

/** What a row not started yet can be set to by the desk. */
export const DECIDED_STATES = ['proposed', 'accepted', 'later', 'declined'] as const;
export type DecidedState = (typeof DECIDED_STATES)[number];

/** A row's state as the file page shows it: the desk's decision, or once started its treatment's status. */
export type RowState = DecidedState | 'active' | 'completed' | 'stopped';

/** The words of each state (owner's list 2026-11-10). */
export const ROW_STATE_LABELS: Record<RowState, string> = {
    proposed: 'پیشنهادی',
    accepted: 'پذیرفته',
    later: 'بعداً',
    declined: 'رد',
    active: 'شروع‌شده',
    completed: 'تمام‌شده',
    stopped: 'متوقف',
};

/** The rows an activation may take and a save may change or remove: those the patient has not put off or declined. */
export const OPEN_STATES: readonly string[] = ['proposed', 'accepted'];

/** Whether a row counts in the file's total: not declined, not put off, not stopped (decisions/0305). Pure. */
export const countsInTotal = (state: RowState): boolean => state !== 'declined' && state !== 'later' && state !== 'stopped';

/**
 * Which rows an activation takes (decisions/0305): the chosen ones still to start (none declined); without a choice
 * the accepted rows, or every proposed one when none is accepted. Throws ValidationError on `rows`. Pure.
 */
export function rowsToActivate<R extends { id: number; treatment_id: number | null; state: string }>(rows: R[], chosen: number[] | null): R[] {
    const waiting = rows.filter((r) => r.treatment_id === null && r.state !== 'declined');
    if (chosen) {
        // A row started already is dropped, not refused: a repeated tap answers what the first one made.
        const unknown = chosen.filter((id) => !rows.some((r) => r.id === id && (r.treatment_id !== null || r.state !== 'declined')));
        if (unknown.length) throw ValidationError.of('rows', 'ردیفی که انتخاب شده رد شده یا در این پرونده نیست.');
        return waiting.filter((r) => chosen.includes(r.id));
    }
    const accepted = waiting.filter((r) => r.state === 'accepted');
    return accepted.length ? accepted : waiting.filter((r) => r.state === 'proposed');
}

/** The task that follows a «بعداً» row up: one per row. */
export const followUpRef = (rowId: number) => `plan_row:${rowId}`;

const stateSchema = z.object({
    state: z.enum(DECIDED_STATES),
    /** «بعداً»: the day to follow it up, today or later. */
    follow_up_on: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'روز پیگیری را انتخاب کنید.').nullish(),
    /** «رد»: a reason code of the clinic's lost list. */
    reason: z.string().trim().max(40).nullish(),
    note: z.string().trim().max(200).nullish(),
});

/**
 * Set one row's state. Input: `state`, and for «بعداً» `follow_up_on`, for «رد» `reason` (and `note` for «سایر»).
 * Errors: 404 another clinic's file or a row not of it; 422 on `state` (the file is closed, or the row is started),
 * `follow_up_on` (missing or past), `reason` / `note` (crm/outcomeReasons.ts checkedReason).
 * Side effects: the row's state; for «بعداً» a reception follow-up task due on its day, closed when the row leaves
 * «بعداً»; the file's proposal settled when answered (fileContract.ts); audit `plan.row_state`.
 */
export async function setRowState(user: AuthUser, bundleId: number, rowId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const row = await db()
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('treatment_bundles as b', 'b.id', 'r.bundle_id')
        .innerJoin('services as s', 's.id', 'r.service_id')
        .select(['r.id', 'r.state', 'r.teeth', 'r.treatment_id', 'b.patient_id', 'b.status', 'b.kind', 's.name as service'])
        .where('r.id', '=', rowId)
        .where('r.bundle_id', '=', bundleId)
        .where('r.clinic_id', '=', clinicId)
        .executeTakeFirst();
    // Another clinic's row answers 404 before the body is read, so its form says nothing about the record.
    if (!row || row.kind !== 'general') throw new HttpError(404);
    const i = parse(stateSchema, input);
    if (row.status !== 'open') throw ValidationError.of('state', 'این پروندهٔ درمان بسته است.');
    if (row.treatment_id) throw ValidationError.of('state', 'این درمان شروع شده است؛ وضعیتش را از خود درمان عوض کنید.');
    const followUp = i.state === 'later' ? checkFollowUp(i.follow_up_on) : null;
    const reason = i.state === 'declined' ? await declineReason(clinicId, i.reason, i.note ?? null) : null;
    await transaction(async (tx) => {
        await tx
            .updateTable('treatment_plan_rows')
            .set({ state: i.state, follow_up_on: followUp, decline_reason: reason, state_note: i.note || null, state_by: user.id, state_at: new Date() })
            .where('id', '=', rowId)
            .where('treatment_id', 'is', null)
            .execute();
        await closeTasks(tx, { clinicId, sourceRef: followUpRef(rowId), doneBy: user.id });
        // A colleague's referral on a declined row is no one's work any more (decisions/0313).
        if (i.state === 'declined') await referralRowDeclined(tx, rowId, user.id);
        if (followUp) await openFollowUp(tx, { clinicId, patientId: row.patient_id, rowId, service: row.service, teeth: storedTeeth(row.teeth), day: followUp, note: i.note ?? null, userId: user.id });
        // An answer to the file's proposal ends its 3- and 7-day follow-ups once every row is answered (decisions/0306).
        await settleProposal(tx, clinicId, bundleId, user.id);
        await audit('plan.row_state', { type: 'patient', id: row.patient_id }, { bundle: bundleId, row: rowId, from: row.state, to: i.state, follow_up_on: followUp, reason }, tx);
    });
}

/** The «بعداً» day: given, today or later. Throws ValidationError on `follow_up_on`. Pure but for today's date. */
function checkFollowUp(day: string | null | undefined): IsoDate {
    if (!day) throw ValidationError.of('follow_up_on', 'روز پیگیری را انتخاب کنید.');
    if (day < localDate()) throw ValidationError.of('follow_up_on', 'روز پیگیری گذشته است.');
    return day as IsoDate;
}

/** The checked lost-list reason code of a declined row (the same list a lost enquiry is closed with). */
async function declineReason(clinicId: number, code: string | null | undefined, note: string | null): Promise<string> {
    await checkedReason(clinicId, 'lost', code, note);
    return code!;
}

/**
 * Reception's follow-up of a row put off: «پیگیری <treatment>» due on its day at ten, opening the file. Made once per
 * row (`plan_row:<id>`), so changing the day closes the old task first (setRowState).
 */
async function openFollowUp(tx: Tx, f: { clinicId: number; patientId: number; rowId: number; service: string; teeth: number[]; day: IsoDate; note: string | null; userId: number }): Promise<void> {
    const teeth = f.teeth.length ? ` (${f.teeth.map((t) => t.toLocaleString('fa-IR', { useGrouping: false })).join('، ')})` : '';
    await createTask(
        {
            clinicId: f.clinicId,
            patientId: f.patientId,
            category: 'call',
            role: 'reception',
            title: `پیگیری «${f.service}»${teeth}`,
            body: `بیمار این درمان را به بعد گذاشت؛ ${jalaliLabel(f.day)} تماس بگیرید.${f.note ? ` ${f.note}` : ''}`,
            dueAt: zonedInstant(f.day, 10 * 60),
            source: 'data',
            sourceRef: followUpRef(f.rowId),
            link: `/patients/${f.patientId}/plan`,
            createdBy: f.userId,
        },
        tx,
    );
}
