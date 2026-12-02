/**
 * The patient's timeline (phase 3.5, decisions/0068): what happened to the patient, newest first, from
 * the records each section of the patient page shows: treatments, completed stages, visits, signed
 * clinical sessions, missed or cancelled appointments, documents, payments, lab orders and letters
 * (each step of a sent letter's lifecycle, phase 6.5, decisions/0090), phone calls (decisions/0141),
 * and since phase 7.3 (decisions/0191) tasks, messages to the patient, the lead the patient came from and
 * treatment offers: one history of everything done with the patient. Each event carries its treatment, so a treatment's tab shows the same list narrowed to it.
 * Since module integration phase 3 (decisions/0273) also the patient's ledger rows other than payments
 * (charges with their invoice number, reversals, discounts, forgiveness, refunds, penalties).
 *
 * Rules:
 * - there is no separate event log: the timeline reads the same rows as the sections, so the two can
 *   never disagree, and a correction in a section shows here at once;
 * - a source the viewer may not see in its section is left out here too (payments and ledger rows without
 *   `payments.record`, lab orders without the lab module, letters without `clinical.draft`, tasks
 *   without `tasks.view`, offers without `offers.manage` or `payments.record`);
 * - documents filed on one day for one treatment are one event, so a photo series is one line.
 * Never: write anything, or read another clinic's or patient's rows.
 */
import { db } from '../../db/index.js';
import { versionGraph } from '../bpms/engine.js';
import { stageByKey } from '../bpms/graph.js';
import { sessionActions, writtenLate } from '../clinical/sessions.js';
import { ORDER_STATUS } from '../lab/orders.js';
import { invoiceNumbers } from '../payments/invoices.js';
import { LEDGER_KINDS, type LedgerKind } from '../payments/ledger.js';
import { METHOD_LABELS, OUTSIDE_METHOD_LABELS } from '../payments/payments.js';
import { STATUSES } from '../scheduling/types.js';
import { LEAD_STATUSES } from '../crm/leads.js';
import { sourceLabels } from '../crm/sources.js';
import { reasonLabels } from '../crm/outcomeReasons.js';
import { OFFER_STATUSES } from '../services/offers.js';
import { patientTasks } from '../tasks/patientTasks.js';
import { callsOf } from '../telephony/history.js';
import { VISIT_KINDS } from '../visits/visits.js';
import { kindLabels } from './documentKinds.js';

/** The consultation's messages (decisions/0308), by their notice kind. */
const CONSULT_NOTICES: Record<string, string> = { consult_docs: 'درخواست مدارک مشاوره', consult_deposit: 'لینک بیعانهٔ مشاوره' };

/** What an event is about; the page picks its icon and colour from it. */
export type EventKind = 'treatment' | 'stage' | 'visit' | 'session' | 'appointment' | 'document' | 'payment' | 'lab' | 'letter' | 'call' | 'task' | 'message' | 'lead' | 'offer' | 'ledger';

/** One line of the timeline. */
export interface TimelineEvent {
    /** Unique within one patient's timeline (`<kind>:<id>`), for list keys. */
    key: string;
    kind: EventKind;
    at: Date;
    title: string;
    detail: string | null;
    /** Who did it, where the record says. */
    by: string | null;
    treatment_id: number | null;
    /** Something went wrong or was missed: a no-show, a stop, a cancelled visit. */
    warn: boolean;
    /** A page that shows the record, as a route name and id. */
    link: { route: string; id: number } | null;
}

/** Which sources the viewer may see, by the same rights as the page's sections. */
export interface TimelineScope {
    payments: boolean;
    lab: boolean;
    /** May open a session's page (`clinical.draft`); without it a session has no link. */
    sessionLinks: boolean;
    /** May see letters (`clinical.draft`, as the letters' pages need). */
    letters: boolean;
    /** May see tasks (`tasks.view`). */
    tasks?: boolean;
    /** May see treatment offers and their prices (`offers.manage` or `payments.record`). */
    offers?: boolean;
}

type Source = (clinicId: number, patientId: number) => Promise<TimelineEvent[]>;

/** A number in Persian digits, as every line of the page shows it. */
const fa = (n: number) => n.toLocaleString('fa-IR');

const event = (e: Omit<TimelineEvent, 'detail' | 'by' | 'warn' | 'link' | 'treatment_id'> & Partial<TimelineEvent>): TimelineEvent => ({ detail: null, by: null, warn: false, link: null, treatment_id: null, ...e });

/**
 * One patient's timeline, newest first. Inputs: the clinic, the patient (assumed to be this clinic's:
 * the patient page checked it), and what the viewer may see. No side effects.
 */
export async function patientTimeline(clinicId: number, patientId: number, scope: TimelineScope): Promise<TimelineEvent[]> {
    const sources: Source[] = [treatmentEvents, stageEvents, visitEvents, (c, p) => sessionEvents(c, p, scope.sessionLinks), appointmentEvents, documentEvents, callEvents, messageEvents, leadEvents];
    if (scope.tasks) sources.push(taskEvents);
    if (scope.offers) sources.push(offerEvents);
    if (scope.payments) sources.push(paymentEvents, ledgerEvents);
    if (scope.lab) sources.push(labEvents);
    if (scope.letters) sources.push(letterEvents);
    const lists = await Promise.all(sources.map((s) => s(clinicId, patientId)));
    return lists.flat().sort((a, b) => b.at.getTime() - a.at.getTime() || b.key.localeCompare(a.key));
}

/** The patient's tasks, at when they were done or, while open, when they were made; late ones warn. */
async function taskEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom(patientTasks(clinicId, patientId).as('t'))
        .leftJoin('users as u', 'u.id', 't.done_by')
        .select(['t.id', 't.title', 't.status', 't.created_at', 't.done_at', 't.late_at', 'u.name as by'])
        .execute();
    return rows.map((t) =>
        event({
            key: `task:${t.id}`,
            kind: 'task',
            at: t.done_at ?? t.created_at,
            title: `${t.status === 'done' ? 'انجام شد' : 'کار باز'}: ${t.title}`,
            by: t.status === 'done' ? t.by : null,
            warn: t.status === 'open' && !!t.late_at,
            link: { route: 'tasks.show', id: t.id },
        }),
    );
}

/**
 * Messages sent to the patient: notifications by SMS, Bale or the app (their title, which never names
 * medical details, events.ts) and visit notices. Failed ones warn.
 */
async function messageEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const [notes, notices] = await Promise.all([
        db().selectFrom('notifications').select(['id', 'title', 'channel', 'status', 'created_at']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('recipient', '=', `p:${patientId}`).execute(),
        db().selectFrom('patient_notices').select(['id', 'kind', 'channel', 'status', 'created_at', 'sent_at']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).execute(),
    ]);
    const via = (channel: string) => (channel === 'app' ? 'اپلیکیشن بیمار' : 'پیامک یا بله');
    return [
        ...notes.map((n) => event({ key: `message:${n.id}`, kind: 'message', at: n.created_at, title: `پیام به بیمار (${via(n.channel)}): ${n.title}`, warn: n.status === 'failed' })),
        // An advice SMS after a visit (decisions/0289) and «کار شما رسید» (decisions/0293) share the visit notices' outbox but are no visit reminder.
        ...notices.map((n) => event({ key: `notice:${n.id}`, kind: 'message', at: n.sent_at ?? n.created_at, title: n.kind === 'advice' ? 'توصیهٔ بعد از ویزیت (پیامک)' : n.kind === 'lab_ready' ? `رسیدن کار لابراتوار (${via(n.channel)})` : n.kind in CONSULT_NOTICES ? `${CONSULT_NOTICES[n.kind]} (${via(n.channel)})` : `یادآوری نوبت (${via(n.channel)})`, detail: n.status === 'failed' ? 'ارسال نشد' : null, warn: n.status === 'failed' })),
    ];
}

/** The lead the patient came from: when it was made, consulted, and its notes. */
async function leadEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const leads = await db().selectFrom('leads').select(['id', 'source', 'interest', 'status', 'outcome_reason', 'outcome_note', 'created_at', 'consulted_at', 'updated_at']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).execute();
    if (!leads.length) return [];
    const [labels, sources] = await Promise.all([reasonLabels(clinicId), sourceLabels(clinicId)]);
    const notes = await db()
        .selectFrom('lead_notes as n')
        .leftJoin('users as u', 'u.id', 'n.created_by')
        .select(['n.id', 'n.lead_id', 'n.kind', 'n.body', 'n.created_at', 'u.name as by'])
        .where('n.clinic_id', '=', clinicId)
        .where('n.lead_id', 'in', leads.map((l) => l.id))
        .execute();
    return [
        ...leads.flatMap((l) => {
            const link = { route: 'leads.show', id: l.id };
            const made = event({ key: `lead:${l.id}`, kind: 'lead', at: l.created_at, title: `متقاضی ثبت شد (${sources[l.source] ?? l.source})`, detail: l.interest, link });
            const consulted = l.consulted_at ? [event({ key: `lead-consult:${l.id}`, kind: 'lead', at: l.consulted_at, title: 'مشاوره شد', link })] : [];
            return [made, ...consulted, ...outcomeEvent(l, labels, link)];
        }),
        ...notes.map((n) => event({ key: `lead-note:${n.id}`, kind: 'lead', at: n.created_at, title: NOTE_TITLES[n.kind] ?? 'یادداشت متقاضی', detail: n.body, by: n.by, link: { route: 'leads.show', id: n.lead_id } })),
    ];
}

/** A lead's log line on the record, by its kind; a message is the text sent to them (decisions/0302). */
const NOTE_TITLES: Record<string, string> = { status: 'وضعیت متقاضی', message: 'پیام به متقاضی' };

/**
 * How a consultation ended, as one line (decisions/0235): «مشاورهٔ لمینت: انصراف» with the reason, so a former
 * patient's record keeps the consultation's story without its steps. Nothing for an open consultation.
 */
function outcomeEvent(l: { id: number; interest: string | null; status: string; outcome_reason: string | null; outcome_note: string | null; updated_at: Date }, labels: Record<string, string>, link: TimelineEvent['link']): TimelineEvent[] {
    if (!['won', 'deferred', 'lost'].includes(l.status)) return [];
    const reason = l.outcome_reason ? [labels[l.outcome_reason] ?? l.outcome_reason, l.outcome_note].filter(Boolean).join('، ') : null;
    return [event({ key: `lead-outcome:${l.id}`, kind: 'lead', at: l.updated_at, title: `مشاوره${l.interest ? `ٔ ${l.interest}` : ''}: ${LEAD_STATUSES[l.status as keyof typeof LEAD_STATUSES]}`, detail: reason, warn: l.status === 'lost', link })];
}

/** Treatment offers made, and the one a treatment started from. */
async function offerEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('treatment_offers as o')
        .innerJoin('services as s', 's.id', 'o.service_id')
        .leftJoin('users as u', 'u.id', 'o.created_by')
        .select(['o.id', 'o.status', 'o.treatment_id', 'o.created_at', 's.name as service', 'u.name as by'])
        .where('o.clinic_id', '=', clinicId)
        .where('o.patient_id', '=', patientId)
        .execute();
    return rows.map((o) => event({ key: `offer:${o.id}`, kind: 'offer', at: o.created_at, title: `پیشنهاد درمان: ${o.service}`, detail: OFFER_STATUSES[o.status as keyof typeof OFFER_STATUSES] ?? null, by: o.by, treatment_id: o.treatment_id }));
}

/** Calls with the patient or their guardians, placed from the app or reported by Telefonchy. */
async function callEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const calls = await callsOf(clinicId, { patientId });
    return calls.map((c) =>
        event({
            key: `call:${c.id}`,
            kind: 'call',
            at: c.at,
            title: `${c.direction === 'out' ? 'تماس با' : 'تماس از'} ${c.number}: ${c.status}`,
            detail: [c.result, c.note, c.talk_seconds ? `${fa(Math.ceil(c.talk_seconds / 60))} دقیقه` : null].filter(Boolean).join(' · ') || null,
            by: c.by,
            warn: c.missed,
        }),
    );
}

async function treatmentEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .leftJoin('users as u', 'u.id', 't.created_by')
        .select(['t.id', 't.status', 't.started_at', 't.ended_at', 's.name as service', 'u.name as by'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', '=', patientId)
        .execute();
    return rows.flatMap((t) => {
        const started = event({ key: `treatment:${t.id}`, kind: 'treatment', at: t.started_at, title: `شروع درمان: ${t.service}`, by: t.by, treatment_id: t.id });
        if (!t.ended_at) return [started];
        const stopped = t.status === 'stopped';
        return [started, event({ key: `treatment-end:${t.id}`, kind: 'treatment', at: t.ended_at, title: `${stopped ? 'توقف' : 'پایان'} درمان: ${t.service}`, warn: stopped, treatment_id: t.id })];
    });
}

/** Completed and cancelled stages, in the words of the process version each was run under. */
async function stageEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('stage_instances as si')
        .innerJoin('process_instances as pi', 'pi.id', 'si.instance_id')
        .leftJoin('users as u', 'u.id', 'si.completed_by')
        .select(['si.id', 'si.stage_key', 'si.iteration', 'si.status', 'si.outcome_key', 'si.completed_at', 'si.override_reason', 'pi.process_version_id', 'pi.treatment_id', 'u.name as by'])
        .where('si.clinic_id', '=', clinicId)
        .where('pi.patient_id', '=', patientId)
        .where('si.completed_at', 'is not', null)
        .execute();
    const graphs = new Map(await Promise.all([...new Set(rows.map((r) => r.process_version_id))].map(async (v) => [v, await versionGraph(v)] as const)));
    return rows.map((s) => {
        const def = stageByKey(graphs.get(s.process_version_id)!, s.stage_key);
        const cancelled = s.status === 'cancelled';
        const outcome = cancelled ? 'لغو شد' : def?.outcomes.find((o) => o.key === s.outcome_key)?.label ?? s.outcome_key;
        return event({
            key: `stage:${s.id}`,
            kind: 'stage',
            at: s.completed_at!,
            title: `${def?.label ?? s.stage_key}${s.iteration > 1 ? ` (${fa(s.iteration)})` : ''}`,
            detail: [outcome, s.override_reason && `عبور از قانون: ${s.override_reason}`].filter(Boolean).join(' · ') || null,
            by: s.by,
            treatment_id: s.treatment_id,
            warn: cancelled || !!s.override_reason,
        });
    });
}

/** Visits that have ended; an open visit is today's business, shown on «امروز». */
async function visitEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('visits as v')
        .leftJoin('staff as st', 'st.id', 'v.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .select(['v.id', 'v.kind', 'v.status', 'v.arrived_at', 'v.reason', 'v.end_reason', 'u.name as clinician'])
        .where('v.clinic_id', '=', clinicId)
        .where('v.patient_id', '=', patientId)
        .where('v.status', '!=', 'open')
        .execute();
    return rows.map((v) => {
        const cancelled = v.status === 'cancelled';
        return event({
            key: `visit:${v.id}`,
            kind: 'visit',
            at: v.arrived_at,
            title: `ویزیت ${VISIT_KINDS[v.kind as keyof typeof VISIT_KINDS] ?? v.kind}${cancelled ? '، لغو شد' : ''}`,
            detail: [v.reason, v.end_reason].filter(Boolean).join(' · ') || null,
            by: v.clinician,
            warn: cancelled,
        });
    });
}

/** Signed sessions with their actions in words; a draft is not yet part of the record. */
async function sessionEvents(clinicId: number, patientId: number, linked: boolean): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('clinical_sessions as s')
        .leftJoin('users as u', 'u.id', 's.signed_by')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .select(['s.id', 's.treatment_id', 's.signed_at', 'v.day', 'u.name as signer'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.patient_id', '=', patientId)
        .where('s.signed_at', 'is not', null)
        .execute();
    return Promise.all(
        rows.map(async (s) => {
            const actions = await sessionActions(clinicId, s.id);
            return event({
                key: `session:${s.id}`,
                kind: 'session',
                at: s.signed_at!,
                // «ثبت با تأخیر» stays on the record: a reader knows the note was not made at the chair (decisions/0085).
                title: writtenLate(s.day, actions) ? 'جلسهٔ بالینی امضا شد · ثبت با تأخیر' : 'جلسهٔ بالینی امضا شد',
                detail: actions.map((a) => a.text).join(' · ') || null,
                by: s.signer,
                treatment_id: s.treatment_id,
                link: linked ? { route: 'sessions.show', id: s.id } : null,
            });
        }),
    );
}

/** Appointments that did not happen: the ones that did are their visits. */
async function appointmentEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as ty', 'ty.id', 'a.appointment_type_id')
        .leftJoin('stage_instances as si', 'si.id', 'a.stage_instance_id')
        .leftJoin('process_instances as pi', 'pi.id', 'si.instance_id')
        .select(['a.id', 'a.status', 'a.starts_at', 'a.note', 'ty.name as type', 'pi.treatment_id'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.patient_id', '=', patientId)
        .where('a.status', 'in', ['no_show', 'cancelled_by_patient', 'cancelled_by_clinic'])
        .execute();
    return rows.map((a) =>
        event({
            key: `appointment:${a.id}`,
            kind: 'appointment',
            at: a.starts_at,
            title: `نوبت ${a.type}: ${STATUSES[a.status as keyof typeof STATUSES] ?? a.status}`,
            detail: a.note,
            treatment_id: a.treatment_id,
            warn: true,
        }),
    );
}

/** Documents, one event per day and treatment: a photo series or a pile of scans reads as one line. */
async function documentEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const [rows, labels] = await Promise.all([
        db()
            .selectFrom('documents as d')
            .leftJoin('users as u', 'u.id', 'd.created_by')
            .select(['d.id', 'd.kind', 'd.treatment_id', 'd.created_at', 'u.name as by'])
            .where('d.clinic_id', '=', clinicId)
            .where('d.patient_id', '=', patientId)
            .orderBy('d.id')
            .execute(),
        kindLabels(clinicId),
    ]);
    const groups = new Map<string, typeof rows>();
    for (const d of rows) {
        const key = `${d.created_at.toISOString().slice(0, 10)}:${d.treatment_id ?? 0}`;
        groups.set(key, [...(groups.get(key) ?? []), d]);
    }
    return [...groups.values()].map((docs) => {
        const last = docs[docs.length - 1];
        const kinds = [...new Set(docs.map((d) => labels[d.kind] ?? d.kind))];
        return event({
            key: `document:${docs[0].id}`,
            kind: 'document',
            at: last.created_at,
            title: docs.length === 1 ? `مدرک: ${kinds[0]}` : `${fa(docs.length)} مدرک ثبت شد`,
            detail: docs.length === 1 ? null : kinds.join('، '),
            by: last.by,
            treatment_id: last.treatment_id,
        });
    });
}

/** Paid payments, with the plan's treatment when the payment is an instalment. Amounts are rials. */
async function paymentEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('payments as p')
        .leftJoin('plan_installments as i', 'i.id', 'p.installment_id')
        .leftJoin('payment_plans as pl', 'pl.id', 'i.plan_id')
        .select(['p.id', 'p.amount', 'p.method', 'p.paid_at', 'pl.treatment_id', 'pl.title as plan'])
        .where('p.clinic_id', '=', clinicId)
        .where('p.patient_id', '=', patientId)
        .where('p.status', '=', 'paid')
        .where('p.paid_at', 'is not', null)
        .execute();
    return rows.map((p) =>
        event({
            key: `payment:${p.id}`,
            kind: 'payment',
            at: p.paid_at!,
            title: `پرداخت ${fa(Math.round(p.amount / 10))} تومان`,
            detail: [({ ...METHOD_LABELS, ...OUTSIDE_METHOD_LABELS } as Record<string, string>)[p.method] ?? p.method, p.plan].filter(Boolean).join(' · '),
            treatment_id: p.treatment_id,
        }),
    );
}

/**
 * The patient's ledger rows other than payments, which `paymentEvents` already shows from the payments
 * themselves (decisions/0273): charges with their invoice number, reversals, discounts, forgiveness, refunds
 * and penalties, each with its treatment so a treatment's tab shows its own money. Amounts are rials.
 */
async function ledgerEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('patient_ledger as l')
        .leftJoin('users as u', 'u.id', 'l.created_by')
        .select(['l.id', 'l.kind', 'l.amount', 'l.note', 'l.occurred_at', 'l.treatment_id', 'u.name as by'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.patient_id', '=', patientId)
        .where('l.kind', '!=', 'payment')
        .execute();
    const invoices = await invoiceNumbers(clinicId, rows.map((r) => r.id));
    return rows.map((r) => {
        const invoice = invoices.get(r.id);
        return event({
            key: `ledger:${r.id}`,
            kind: 'ledger',
            at: r.occurred_at,
            title: `${LEDGER_KINDS[r.kind as LedgerKind]?.label ?? r.kind} ${fa(Math.round(Number(r.amount) / 10))} تومان`,
            detail: [invoice ? `صورت‌حساب ${fa(invoice)}` : null, r.note].filter(Boolean).join(' · ') || null,
            by: r.by,
            treatment_id: r.treatment_id,
        });
    });
}

async function labEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('lab_orders')
        .select(['id', 'service', 'status', 'lab_code', 'created_at'])
        .where('clinic_id', '=', clinicId)
        .where('patient_id', '=', patientId)
        .execute();
    return rows.map((o) =>
        event({
            key: `lab:${o.id}`,
            kind: 'lab',
            at: o.created_at,
            title: 'سفارش لابراتوار',
            detail: [o.lab_code, ORDER_STATUS[o.status] ?? o.status].filter(Boolean).join(' · '),
        }),
    );
}

/**
 * A sent letter's lifecycle (decisions/0090): sent, opened by the recipient, read back, answered and
 * closed, each its own line, so the record shows when the recipient saw the order. Drafts and
 * cancelled drafts never went anywhere and are left out. A letter closed without its reply warns.
 */
async function letterEvents(clinicId: number, patientId: number): Promise<TimelineEvent[]> {
    const rows = await db()
        .selectFrom('letters as l')
        .leftJoin('users as u', 'u.id', 'l.sent_by')
        .select(['l.id', 'l.subject', 'l.treatment_id', 'l.recipient_name', 'l.recipient_specialty', 'l.send_method', 'l.reply_kind', 'l.sent_at', 'l.opened_at', 'l.acknowledged_at', 'l.acknowledged_name', 'l.replied_at', 'l.replied_name', 'l.closed_at', 'l.close_reason', 'u.name as by'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.patient_id', '=', patientId)
        .where('l.sent_at', 'is not', null)
        .execute();
    return rows.flatMap((l) => {
        const to = l.recipient_name || l.recipient_specialty || '';
        const base = { treatment_id: l.treatment_id, link: { route: 'letters.show', id: l.id } };
        const steps: Array<[Date | null, string, string | null, Partial<TimelineEvent>]> = [
            [l.sent_at, `نامه ارسال شد: ${l.subject}`, [to, l.send_method === 'link' ? 'با پیوند امن' : 'چاپی'].filter(Boolean).join(' · '), { by: l.by }],
            [l.opened_at, 'گیرنده نامه را باز کرد', `${l.subject}${to ? ` · ${to}` : ''}`, {}],
            [l.acknowledged_at, 'گیرنده کار درخواستی را بازخوانی و تأیید کرد', l.subject, { by: l.acknowledged_name }],
            [l.replied_at, 'پاسخ نامه رسید', l.subject, { by: l.replied_name }],
            [l.closed_at, 'نامه بسته شد', l.close_reason ?? l.subject, { warn: l.reply_kind !== 'none' && !l.replied_at }],
        ];
        const keys = ['sent', 'opened', 'acknowledged', 'answered', 'closed'];
        return steps.flatMap(([at, title, detail, extra], i) => (at ? [event({ key: `letter:${l.id}:${keys[i]}`, kind: 'letter', at, title, detail, ...base, ...extra })] : []));
    });
}
