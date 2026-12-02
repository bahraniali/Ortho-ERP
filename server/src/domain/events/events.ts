/**
 * Domain events (decisions/0266): the one record of «this happened» that other modules react to, instead of each
 * owning function calling every module that cares. The owning function calls `emit` in its own transaction, so an
 * event exists exactly when its change was saved; each consumer listening to the type gets a delivery row in the
 * same transaction, and the worker hands it over later (dispatch.ts).
 *
 * Rules:
 * - every type is listed in EVENT_TYPES with the payload keys it may carry; anything else is refused (a bug);
 * - payload values are ids, amounts, dates and codes only (numbers, booleans, null or short code-like strings), never
 *   names, mobiles, notes or clinical text, so an event can be kept, logged and shown to any role (owner's rule that
 *   finance never sees clinical text, decisions/0265);
 * - who listens to which type is the static CONSUMERS table, so a new consumer is one line here and one handler.
 * Never: emit outside the transaction of the change, or emit for another clinic's record.
 */
import type { Conn, Tx } from '../../db/index.js';

/** Every event type, the record it is about, and the payload keys it may carry. */
export const EVENT_TYPES = {
    'treatment.started': { subject: 'treatment', keys: ['service_code', 'service_id'] },
    'treatment.stopped': { subject: 'treatment', keys: ['service_id'] },
    'treatment.completed': { subject: 'treatment', keys: ['service_id'] },
    'appointment.booked': { subject: 'appointment', keys: ['appointment_type', 'day', 'stage_instance_id'] },
    'appointment.missed': { subject: 'appointment', keys: ['appointment_type', 'day', 'stage_instance_id'] },
    'appointment.cancelled': { subject: 'appointment', keys: ['appointment_type', 'day', 'stage_instance_id', 'status'] },
    'appointment.completed': { subject: 'appointment', keys: ['appointment_type', 'day', 'stage_instance_id'] },
    'payment.received': { subject: 'payment', keys: ['amount', 'plan_id', 'installment_id', 'appointment_id', 'treatment_id'] },
    'ledger.reversed': { subject: 'ledger', keys: ['reversed_id', 'amount'] },
    'invoice.issued': { subject: 'invoice', keys: ['series', 'number', 'kind', 'amount', 'treatment_id'] },
    'lead.converted': { subject: 'lead', keys: ['new_patient'] },
    'stage.entered': { subject: 'stage', keys: ['stage_key', 'iteration', 'instance_id', 'treatment_id'] },
    'stage.completed': { subject: 'stage', keys: ['stage_key', 'outcome', 'instance_id', 'treatment_id', 'override'] },
} as const satisfies Record<string, { subject: string; keys: readonly string[] }>;

export type EventType = keyof typeof EVENT_TYPES;
export type PayloadValue = number | boolean | string | null;

/** What the owning function says happened. */
export interface NewEvent {
    clinicId: number;
    type: EventType;
    subjectId: number;
    patientId: number | null;
    payload?: Record<string, PayloadValue>;
    actorId?: number | null;
}

/** An event as a consumer receives it. */
export interface DomainEvent {
    id: number;
    clinicId: number;
    type: EventType;
    subjectType: string;
    subjectId: number;
    patientId: number | null;
    payload: Record<string, PayloadValue>;
    occurredAt: Date;
    actorId: number | null;
}

/**
 * Who listens to which types. `finance.settle`: a stopped treatment with money still open becomes finance's task at
 * once (owner's decision 2026-11-08, decisions/0270); `stage.payment`: an appointment stage waiting for the advance
 * gets its booking task when the money comes (decisions/0268).
 */
export const CONSUMERS: Record<string, readonly EventType[]> = {
    'finance.settle': ['treatment.stopped'],
    'stage.payment': ['payment.received'],
};

/** A code, a date or a key: letters, digits and `_ - . :` only, short. Anything else may be someone's words. */
const CODE_LIKE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Whether a payload carries only what an event may: the type's keys, with code-like values. */
export function payloadProblem(type: EventType, payload: Record<string, PayloadValue>): string | null {
    const allowed: readonly string[] = EVENT_TYPES[type].keys;
    for (const [k, v] of Object.entries(payload)) {
        if (!allowed.includes(k)) return `key ${k} is not allowed on ${type}`;
        if (typeof v === 'string' && !CODE_LIKE.test(v)) return `value of ${k} is not a code`;
        if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) return `value of ${k} is not plain`;
    }
    return null;
}

/**
 * Record an event in the caller's transaction, with one pending delivery per consumer of its type.
 * Result: the event's id. Errors: a plain Error when the payload breaks the type's keys or carries text (a bug in the
 * caller, so the change rolls back instead of leaking). Side effects: the event and its delivery rows.
 */
export async function emit(tx: Tx, e: NewEvent): Promise<number> {
    const payload = e.payload ?? {};
    const problem = payloadProblem(e.type, payload);
    if (problem) throw new Error(`domain event refused: ${problem}`);
    const r = await tx
        .insertInto('domain_events')
        .values({ clinic_id: e.clinicId, type: e.type, subject_type: EVENT_TYPES[e.type].subject, subject_id: e.subjectId, patient_id: e.patientId, payload: JSON.stringify(payload), created_by: e.actorId ?? null })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    const listeners = Object.entries(CONSUMERS).filter(([, types]) => types.includes(e.type)).map(([name]) => name);
    if (listeners.length) await tx.insertInto('event_deliveries').values(listeners.map((consumer) => ({ event_id: id, consumer, clinic_id: e.clinicId }))).execute();
    return id;
}

/** One event by id, or null. No side effects. */
export async function readEvent(conn: Conn, id: number): Promise<DomainEvent | null> {
    const r = await conn.selectFrom('domain_events').selectAll().where('id', '=', id).executeTakeFirst();
    return r ? toEvent(r) : null;
}

/** A stored row as a consumer sees it. */
export function toEvent(r: { id: number; clinic_id: number; type: string; subject_type: string; subject_id: number; patient_id: number | null; payload: string | object; occurred_at: Date; created_by: number | null }): DomainEvent {
    const payload = typeof r.payload === 'string' ? (JSON.parse(r.payload) as Record<string, PayloadValue>) : (r.payload as Record<string, PayloadValue>);
    return { id: r.id, clinicId: r.clinic_id, type: r.type as EventType, subjectType: r.subject_type, subjectId: r.subject_id, patientId: r.patient_id, payload, occurredAt: r.occurred_at, actorId: r.created_by };
}
