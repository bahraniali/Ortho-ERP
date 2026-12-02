/**
 * The steps an ORTHO Lab order went through and when (decisions/0352, owner's decision 2026-11-15: the lab's work
 * status reaches the clinic right away and each change shows at once in the patient's file and in notifications).
 *
 * Rules it guarantees:
 * - every state the clinic learns, by the lab's push, the worker's sync or a clinic user's own call to the lab, is
 *   one `lab_order_steps` row with when it was reached; a push carries the lab's event id and the lab's own time, and
 *   the same event id twice writes one row (the lab retries until it hears back);
 * - the order's current state is the newest one reached: a push that arrives late (a retry after a newer state was
 *   already known) is kept in the history and never moves the order back;
 * - a change the lab made (push or sync) tells the doctor who ordered and the rule's roles (`lab.step`), and a
 *   shipped or delivered order tells reception and the patient once (`lab.shipped`, as the sync always did); a
 *   change the clinic user caused by their own call tells nobody, since they are looking at it.
 * Never: call the lab here, record a draft (it has not left the clinic), or touch another clinic's order.
 */
import type { Conn } from '../../db/index.js';
import { notify } from '../notifications/notify.js';
import { portalAddress } from '../portal/patientLinks.js';
import { ORDER_STATUS } from './orders.js';

/** Where a state came from: the lab's push, the worker's periodic sync, or a clinic user's own call to the lab. */
export type StatusSource = 'push' | 'sync' | 'clinic';

/** The stored order a state is applied to (its `lab_orders` row, read inside the caller's transaction). */
export interface OrderNow {
    id: number;
    clinic_id: number;
    patient_id: number;
    status: string;
    lab_code: string | null;
    created_by: number | null;
}

/** How the state arrived: its source, when it was reached and, for a push, the lab's event id. */
export interface StatusArrival {
    source: StatusSource;
    reachedAt: Date;
    eventId?: string | null;
}

/** What applying a state did: `duplicate` when the lab's event was already applied, `changed` when the order moved. */
export interface StatusMove {
    duplicate: boolean;
    changed: boolean;
}

/** The longest step text `lab_orders.step` and `lab_order_steps.step` hold. */
const STEP_CHARS = 64;
/** States after which reception books the delivery and the patient hears the order arrived. */
const ARRIVED = new Set(['shipped', 'delivered']);

/**
 * Apply one state the clinic learned about an order. Inputs: the caller's connection (a transaction that locked the
 * order row), the order as stored, the new state and step text, and how it arrived. Result: whether it was a
 * duplicate event and whether the order moved. Side effects: a `lab_order_steps` row, the `lab_orders` row's
 * status and step, and for a change the lab made, `lab.step` and (shipped or delivered) `lab.shipped` notifications.
 */
export async function applyOrderStatus(conn: Conn, order: OrderNow, next: { status: string; step: string | null }, how: StatusArrival): Promise<StatusMove> {
    const step = next.step ? next.step.slice(0, STEP_CHARS) : null;
    const moved = next.status !== order.status;
    let rowId = 0;
    if (next.status !== 'draft' && (moved || how.eventId)) {
        const r = await conn
            .insertInto('lab_order_steps')
            .ignore()
            .values({ clinic_id: order.clinic_id, lab_order_id: order.id, status: next.status, step, reached_at: how.reachedAt, source: how.source, lab_event_id: how.eventId ?? null })
            .executeTakeFirst();
        rowId = Number(r.insertId ?? 0);
        if (how.eventId && !Number(r.numInsertedOrUpdatedRows ?? 0)) return { duplicate: true, changed: false };
    }
    if (how.source === 'push' && (await newerStepKnown(conn, order.id, how.reachedAt))) return { duplicate: false, changed: false };
    await conn.updateTable('lab_orders').set({ status: next.status, step }).where('id', '=', order.id).execute();
    if (moved && how.source !== 'clinic') await tellOfStep(conn, order, next.status, rowId);
    return { duplicate: false, changed: moved };
}

/** Whether a state reached after `at` is already recorded for the order: then a late push stays history only. */
async function newerStepKnown(conn: Conn, orderId: number, at: Date): Promise<boolean> {
    return !!(await conn.selectFrom('lab_order_steps').select('id').where('lab_order_id', '=', orderId).where('reached_at', '>', at).executeTakeFirst());
}

/** The notifications of a state the lab reached: the doctor and the rule's roles; reception and the patient on arrival. */
async function tellOfStep(conn: Conn, order: OrderNow, status: string, rowId: number): Promise<void> {
    const p = await conn.selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', order.patient_id).where('clinic_id', '=', order.clinic_id).executeTakeFirst();
    if (!p) return;
    const name = `${p.first_name} ${p.last_name}`.trim();
    const code = order.lab_code ?? '';
    const url = `/patients/${order.patient_id}`;
    const doctorStaffId = await orderingDoctor(conn, order);
    await notify({ clinicId: order.clinic_id, event: 'lab.step', words: { name, code, step: ORDER_STATUS[status] ?? status }, doctorStaffId, url, key: rowId ? `labstep:${rowId}` : null }, conn);
    if (ARRIVED.has(status)) {
        await notify({ clinicId: order.clinic_id, event: 'lab.shipped', patientId: order.patient_id, words: { first_name: p.first_name, name, code, link: portalAddress() }, url, key: `labship:${order.id}` }, conn);
    }
}

/** The staff row of the clinician who placed the order (only clinicians and owners may order), or null. */
async function orderingDoctor(conn: Conn, order: OrderNow): Promise<number | null> {
    if (!order.created_by) return null;
    const s = await conn.selectFrom('staff').select('id').where('clinic_id', '=', order.clinic_id).where('user_id', '=', order.created_by).executeTakeFirst();
    return s?.id ?? null;
}

/**
 * The day each state was reached, for the step line: rows in the order they were reached; a run of the same state
 * (a push and the sync both telling it) counts from its first row, and a state reached again (a revision sends the
 * case back to review) is dated from its latest run. Result: ISO instants by state. Pure.
 */
export function stepDates(rows: Array<{ status: string; reached_at: Date }>): Record<string, string> {
    const out: Record<string, string> = {};
    let previous = '';
    for (const r of rows) {
        if (r.status !== previous) out[r.status] = r.reached_at.toISOString();
        previous = r.status;
    }
    return out;
}

/** The step dates of several orders of one clinic, by order id. No side effects. */
export async function stepDatesOf(conn: Conn, clinicId: number, orderIds: number[]): Promise<Map<number, Record<string, string>>> {
    if (!orderIds.length) return new Map();
    const rows = await conn.selectFrom('lab_order_steps').select(['lab_order_id', 'status', 'reached_at']).where('clinic_id', '=', clinicId).where('lab_order_id', 'in', orderIds).orderBy('reached_at').orderBy('id').execute();
    return new Map(orderIds.map((id) => [id, stepDates(rows.filter((r) => r.lab_order_id === id))]));
}
