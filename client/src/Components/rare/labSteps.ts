/**
 * The steps of a case at ORTHO Lab as the patient summary draws them (owner's ask 2026-11-15). Only the states
 * the clinic stores in `lab_orders.status` (server/src/domain/lab/orders.ts ORDER_STATUS) are used, each with the
 * day it was reached when the clinic recorded one (`lab_order_steps`, decisions/0352: the lab pushes each change).
 * Never invent a state or a date the lab did not send: a step reached before the history began has no date.
 */

/** The lab's states in their order, from the clinic's send to the patient's delivery. Drafts have not left the clinic. */
export const LAB_STEPS = [
    { status: 'submitted', label: 'ارسال' },
    { status: 'review', label: 'بررسی' },
    { status: 'planning', label: 'طرح درمان' },
    { status: 'approved', label: 'تأیید طرح' },
    { status: 'production', label: 'تولید' },
    { status: 'shipped', label: 'ارسال به مطب' },
    { status: 'delivered', label: 'تحویل' },
] as const;

export type StepState = 'done' | 'current' | 'todo';
export interface LabStep { status: string; label: string; state: StepState; /** When it was reached, for a done or current step the clinic has a day for. */ at?: string }

const OPEN = new Set<string>(LAB_STEPS.slice(0, -1).map((s) => s.status));

/**
 * The cases still at the lab or on their way: sent and not yet delivered. A draft (not sent), a cancelled case
 * and a state this build does not know are left out, so the line never guesses where they stand.
 */
export function openLabCases<T extends { status: string }>(orders: T[]): T[] {
    return orders.filter((o) => OPEN.has(o.status));
}

/**
 * Every step with its state for a case now at `status`: the ones before it done, the ones after it to come; `reached`
 * dates the done and current steps (a date of a step still to come is from an earlier round of a revised case).
 */
export function labStepLine(status: string, reached: Record<string, string> = {}): LabStep[] {
    const at = LAB_STEPS.findIndex((s) => s.status === status);
    return LAB_STEPS.map((s, n) => {
        const state: StepState = n < at ? 'done' : n === at ? 'current' : 'todo';
        return state !== 'todo' && reached[s.status] ? { ...s, state, at: reached[s.status] } : { ...s, state };
    });
}
