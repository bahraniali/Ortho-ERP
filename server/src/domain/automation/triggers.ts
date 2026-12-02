/**
 * Where each rule's «وقتی» is found (decisions/0134): every trigger reads the clinic's own records
 * (appointments, process stages, documents, installments, birthdays, enquiries, their consultations, return days,
 * withdrawals and steps they stall in; and, since decisions/0269, the domain events: a missed visit, a payment, a
 * treatment started) and names each event
 * by a stable key, e.g. `appt:12`.
 *
 * Rules:
 * - only events at or after the rule's `active_from` count (an appointment counts by its day, so a
 *   rule made today still catches tomorrow's visits);
 * - an event that already has a run for this rule is never returned again;
 * - at most BATCH events per rule per call, so one busy clinic cannot hold the worker.
 * Never: write anything (the runner does), or read another clinic's rows.
 */
import { sql } from 'kysely';
import type { Conn } from '../../db/index.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import type { Trigger } from './rules.js';
import type { EventType } from '../events/events.js';
import { installmentsCovered } from '../payments/plans.js';

/** One event a rule caught. `at` is when it happened, the start of the rule's waiting time. */
export interface RuleEvent {
    key: string;
    patientId: number | null;
    leadId: number | null;
    at: Date;
}

/** How many events of one rule are taken per tick. */
const BATCH = 200;

/** Statuses of an appointment that is still going to happen. */
const UPCOMING = ['confirmed', 'pending_payment'];

/** The rule's events with no run yet. `now` decides «today» in Tehran. */
export async function findEvents(conn: Conn, rule: { id: number; clinic_id: number; active_from: Date }, trigger: Trigger, now: Date): Promise<RuleEvent[]> {
    const hits = await candidates(conn, rule.clinic_id, rule.active_from, trigger, localDate(now), now);
    if (!hits.length) return [];
    const seen = await conn.selectFrom('automation_runs').select('event_key').where('rule_id', '=', rule.id).where('event_key', 'in', hits.map((h) => h.key)).execute();
    const done = new Set(seen.map((s) => s.event_key));
    return hits.filter((h) => !done.has(h.key)).slice(0, BATCH);
}

async function candidates(conn: Conn, clinicId: number, from: Date, t: Trigger, today: IsoDate, now: Date): Promise<RuleEvent[]> {
    const limit = BATCH * 3;
    switch (t.kind) {
        case 'appointment_upcoming': {
            let q = conn
                .selectFrom('appointments as a')
                .innerJoin('appointment_types as ty', 'ty.id', 'a.appointment_type_id')
                .select(['a.id', 'a.patient_id'])
                .where('a.clinic_id', '=', clinicId)
                .where('a.day', '=', addDays(today, t.days_before))
                .where('a.status', 'in', UPCOMING);
            if (t.appointment_types.length) q = q.where('ty.code', 'in', t.appointment_types);
            const rows = await q.orderBy('a.id').limit(limit).execute();
            return rows.map((r) => ({ key: `appt:${r.id}`, patientId: r.patient_id, leadId: null, at: now }));
        }
        case 'stage_entered': {
            const rows = await conn
                .selectFrom('stage_instances as s')
                .innerJoin('process_instances as i', 'i.id', 's.instance_id')
                .innerJoin('process_versions as v', 'v.id', 'i.process_version_id')
                .innerJoin('process_definitions as d', 'd.id', 'v.process_id')
                .select(['s.id', 'i.patient_id', 's.activated_at'])
                .where('s.clinic_id', '=', clinicId)
                .where('d.code', '=', t.process)
                .where('s.stage_key', '=', t.stage)
                .where('s.activated_at', '>=', from)
                .orderBy('s.id')
                .limit(limit)
                .execute();
            return rows.map((r) => ({ key: `stage:${r.id}`, patientId: r.patient_id, leadId: null, at: r.activated_at }));
        }
        case 'document_added': {
            const rows = await conn
                .selectFrom('documents')
                .select(['id', 'patient_id', 'created_at'])
                .where('clinic_id', '=', clinicId)
                .where('kind', '=', t.document)
                .where('created_at', '>=', from)
                .orderBy('id')
                .limit(limit)
                .execute();
            return rows.map((r) => ({ key: `doc:${r.id}`, patientId: r.patient_id, leadId: null, at: r.created_at }));
        }
        case 'installment_overdue': {
            // Due on a day that, plus the grace days, has come since the rule started; money still left.
            const rows = await conn
                .selectFrom('plan_installments as i')
                .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
                .leftJoin(installmentsCovered(), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
                .select(['i.id', 'p.patient_id', 'i.amount', 'pay.paid'])
                .where('i.clinic_id', '=', clinicId)
                .where('p.status', '=', 'active')
                .where('i.due_on', '<=', addDays(today, -t.days))
                .where('i.due_on', '>=', addDays(localDate(from), -t.days))
                .orderBy('i.id')
                .limit(limit)
                .execute();
            return rows.filter((r) => r.amount - Number(r.paid ?? 0) > 0).map((r) => ({ key: `inst:${r.id}`, patientId: r.patient_id, leadId: null, at: now }));
        }
        case 'turns_18': {
            // Born between 18 years before the rule started and 18 years before today.
            const rows = await conn
                .selectFrom('patients')
                .select('id')
                .where('clinic_id', '=', clinicId)
                .where('birth_date', 'is not', null)
                .where('birth_date', '<=', sql<string>`DATE_SUB(${today}, INTERVAL 18 YEAR)`)
                .where('birth_date', '>=', sql<string>`DATE_SUB(${localDate(from)}, INTERVAL 18 YEAR)`)
                .orderBy('id')
                .limit(limit)
                .execute();
            return rows.map((r) => ({ key: `p18:${r.id}`, patientId: r.id, leadId: null, at: now }));
        }
        case 'lead_created': {
            const rows = await conn.selectFrom('leads').select(['id', 'patient_id', 'created_at']).where('clinic_id', '=', clinicId).where('created_at', '>=', from).orderBy('id').limit(limit).execute();
            return rows.map((r) => ({ key: `lead:${r.id}`, patientId: r.patient_id, leadId: r.id, at: r.created_at }));
        }
        case 'lead_consulted': {
            const rows = await conn.selectFrom('leads').select(['id', 'patient_id', 'consulted_at']).where('clinic_id', '=', clinicId).where('consulted_at', '>=', from).orderBy('id').limit(limit).execute();
            return rows.map((r) => ({ key: `consulted:${r.id}`, patientId: r.patient_id, leadId: r.id, at: r.consulted_at! }));
        }
        case 'lead_returned': {
            // Each return day is its own event: a lead deferred again comes back again (decisions/0236).
            const rows = await conn.selectFrom('leads').select(['id', 'patient_id', 'returned_on']).where('clinic_id', '=', clinicId).where('returned_on', '>=', localDate(from)).orderBy('id').limit(limit).execute();
            return rows.map((r) => ({ key: `return:${r.id}:${r.returned_on}`, patientId: r.patient_id, leadId: r.id, at: zonedInstant(r.returned_on!, 8 * 60) }));
        }
        case 'lead_lost': {
            let q = conn.selectFrom('leads').select(['id', 'patient_id']).where('clinic_id', '=', clinicId).where('status', '=', 'lost').where('updated_at', '>=', from);
            if (t.reasons.length) q = q.where('outcome_reason', 'in', t.reasons);
            const rows = await q.orderBy('id').limit(limit).execute();
            const since = await lastStatusChange(conn, clinicId, rows.map((r) => r.id));
            // Keyed by the status change that closed it: lost, reopened and lost again is a new event.
            return rows.flatMap((r) => (since.has(r.id) ? [{ key: `lost:${r.id}:${since.get(r.id)!.id}`, patientId: r.patient_id, leadId: r.id, at: since.get(r.id)!.at }] : []));
        }
        case 'appointment_missed': {
            const rows = await recorded(conn, clinicId, 'appointment.missed', from, limit);
            const wanted = t.appointment_types;
            // A no-show taken back with «برگرداندن» (scheduling/undo.ts, owner's decisions 2026-11-15) was not missed.
            const stillMissed = new Set(rows.length ? (await conn.selectFrom('appointments').select('id').where('clinic_id', '=', clinicId).where('status', '=', 'no_show').where('id', 'in', rows.map((r) => r.subject_id)).execute()).map((a) => a.id) : []);
            return rows.filter((r) => stillMissed.has(r.subject_id) && (!wanted.length || wanted.includes(String(r.payload.appointment_type)))).map((r) => ({ key: `missed:${r.subject_id}`, patientId: r.patient_id, leadId: null, at: r.occurred_at }));
        }
        case 'payment_received': {
            const rows = await recorded(conn, clinicId, 'payment.received', from, limit);
            return rows.filter((r) => Number(r.payload.amount ?? 0) >= t.min_amount).map((r) => ({ key: `paid:${r.subject_id}`, patientId: r.patient_id, leadId: null, at: r.occurred_at }));
        }
        case 'treatment_started': {
            const rows = await recorded(conn, clinicId, 'treatment.started', from, limit);
            return rows.filter((r) => !t.services.length || t.services.includes(String(r.payload.service_code))).map((r) => ({ key: `treat:${r.subject_id}`, patientId: r.patient_id, leadId: null, at: r.occurred_at }));
        }
        case 'lead_stuck': {
            const rows = await conn.selectFrom('leads').select(['id', 'patient_id', 'created_at']).where('clinic_id', '=', clinicId).where('status', 'in', ['new', 'contacted', 'booked', 'consulted']).orderBy('id').limit(limit * 5).execute();
            const since = await lastStatusChange(conn, clinicId, rows.map((r) => r.id));
            const edge = now.getTime() - t.days * 86_400_000;
            // A lead counts once per step it is stuck in; the time it entered the step must be after the rule began.
            return rows
                .map((r) => ({ r, entered: since.get(r.id) ?? { id: 0, at: r.created_at } }))
                .filter(({ entered }) => entered.at.getTime() <= edge && entered.at >= from)
                .slice(0, limit)
                .map(({ r, entered }) => ({ key: `stuck:${r.id}:${entered.id}`, patientId: r.patient_id, leadId: r.id, at: now }));
        }
    }
}

/** The clinic's events of one type since the rule began, oldest first, with their payloads read. */
async function recorded(conn: Conn, clinicId: number, type: EventType, from: Date, limit: number) {
    const rows = await conn.selectFrom('domain_events').select(['subject_id', 'patient_id', 'occurred_at', 'payload']).where('clinic_id', '=', clinicId).where('type', '=', type).where('occurred_at', '>=', from).orderBy('id').limit(limit).execute();
    return rows.map((r) => ({ ...r, payload: (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) as Record<string, unknown> }));
}

/** Each lead's latest status change in its log (id and time), by lead id; leads never moved are missing. */
async function lastStatusChange(conn: Conn, clinicId: number, leadIds: number[]): Promise<Map<number, { id: number; at: Date }>> {
    if (!leadIds.length) return new Map();
    const rows = await conn
        .selectFrom('lead_notes')
        .select(['lead_id', (eb) => eb.fn.max('id').as('id')])
        .where('clinic_id', '=', clinicId)
        .where('kind', '=', 'status')
        .where('lead_id', 'in', leadIds)
        .groupBy('lead_id')
        .execute();
    const notes = rows.length ? await conn.selectFrom('lead_notes').select(['id', 'lead_id', 'created_at']).where('id', 'in', rows.map((r) => Number(r.id))).execute() : [];
    return new Map(notes.map((n) => [n.lead_id, { id: n.id, at: n.created_at }]));
}
