/**
 * The lab's push of a case's state (decisions/0352, owner's decision 2026-11-15: the lab's work status reaches the
 * clinic right away): ORTHO Lab calls POST /api/lab/v1/case-status (http/labEventsApi.ts) each time a case that came
 * from this clinic reaches a new state; this module checks the event and applies it to the clinic's order.
 *
 * Rules it guarantees:
 * - the case is found only among the orders of the clinic the lab's token names (`lab_orders.lab_case_id`); any
 *   other case is 404, so the lab stops retrying and nothing crosses between clinics;
 * - the state must be one of this app's ORDER_STATUS words and never a draft (a draft has not left the clinic);
 * - one event id is applied once (the lab retries until it hears back): a repeat answers `duplicate`;
 * - the order row is locked while the state is applied, so the worker's sync of the same order waits.
 * Never: call the lab back, or change an order of another clinic.
 */
import { transaction } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { ORDER_STATUS } from './orders.js';
import { applyOrderStatus, type StatusMove } from './statusHistory.js';

/** Every state the lab may push: ORDER_STATUS without the draft. */
const PUSHED_STATES = Object.keys(ORDER_STATUS).filter((s) => s !== 'draft') as [string, ...string[]];

const eventSchema = z.object({
    event_id: z.string().trim().min(1).max(64),
    case_id: z.number().int().positive(),
    code: z.string().max(32).nullable().optional(),
    status: z.enum(PUSHED_STATES),
    step: z.string().max(500).nullable().optional(),
    reached_at: z.string().datetime({ offset: true }),
});

/** One event as the lab sends it (docs/lab-api.md «Pushed case states»). */
export type LabStatusEvent = z.infer<typeof eventSchema>;

/**
 * Apply one event the lab pushed for a clinic. Inputs: the clinic the lab's token names and the JSON body. Result:
 * whether it was a duplicate and whether the order moved. Errors: 422 for a body that is not an event, 404
 * `unknown_case` for a case that is not an order of this clinic. Side effects: as `applyOrderStatus` (the step
 * history, the order row, `lab.step` and `lab.shipped` notifications), and the order's code when the lab sends one.
 */
export async function receiveLabStatus(clinicId: number, input: unknown): Promise<StatusMove> {
    const e = parse(eventSchema, input);
    return transaction(async (tx) => {
        const o = await tx.selectFrom('lab_orders').select(['id', 'clinic_id', 'patient_id', 'status', 'lab_code', 'created_by']).where('clinic_id', '=', clinicId).where('lab_case_id', '=', e.case_id).orderBy('id', 'desc').forUpdate().executeTakeFirst();
        if (!o) throw new HttpError(404, 'unknown_case');
        const code = e.code || o.lab_code;
        if (code !== o.lab_code) await tx.updateTable('lab_orders').set({ lab_code: code }).where('id', '=', o.id).execute();
        return applyOrderStatus(tx, { ...o, lab_code: code }, { status: e.status, step: e.step ?? null }, { source: 'push', reachedAt: new Date(e.reached_at), eventId: e.event_id });
    });
}
