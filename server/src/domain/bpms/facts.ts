/**
 * The facts a process condition may read about one running treatment: its documents, form answers, visit
 * history, the patient's age and medical answers, consents, readiness and payments.
 * Rules it guarantees: facts are loaded into one snapshot and conditions read only that snapshot.
 * Never: write anything; evaluating a condition has no side effects.
 */
import type { Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { open } from '../../lib/crypto.js';
import { daysBetween, localDate } from '../../lib/time.js';
import { medicalFacts } from '../medical/medical.js';
import { todayAnchor, treatmentAnchor, validKinds, type Anchor } from '../patients/documentValidity.js';
import type { Condition } from './graph.js';
import { planFacts } from '../treatments/planGates.js';
import { linkedFacts } from '../treatments/linked.js';
import { referralFacts } from '../treatments/referrals.js';
import { planSiblings } from '../treatments/planRows.js';

/** What conditions can see about one process instance at one moment. */
export interface FactSnapshot {
    documents: Set<string>;
    form: Record<string, unknown>;
    /** Completed stage visits, oldest first. */
    history: Array<{ key: string; outcome: string | null; completedAt: Date }>;
    iteration: number;
    birthDate: string | null;
    today: string;
    /** `medical:*` facts (see domain/medical). */
    medical?: Record<string, string | number | boolean | null>;
    /** `clinical:hygiene` and `referral:open` (readinessFacts, decisions/0174). */
    readiness?: Record<string, string | number | null>;
    /** `payment:advance_paid` and `payment:overdue_days` of the instance's treatment (paymentFacts, decisions/0268). */
    payment?: Record<string, number | boolean | null>;
    /** `consent:guardian` and `insurance:approved` of the instance's treatment (consentFacts, decisions/0297). */
    consent?: Record<string, boolean>;
    /** `plan:after:<row>`: the treatment plan's predecessors of the instance's treatment are done (decisions/0298). */
    plan?: Record<string, boolean>;
    /** `linked:<id>`: a companion this treatment waits for is no longer running (decisions/0312). */
    linked?: Record<string, boolean>;
    /** `referred:<id>`: a referral this treatment's patient comes back from is no longer open (decisions/0313). */
    referred?: Record<string, boolean>;
}

export async function loadFacts(conn: Conn, instanceId: number, iteration = 1): Promise<FactSnapshot> {
    const inst = await conn.selectFrom('process_instances').select(['patient_id', 'treatment_id', 'clinic_id']).where('id', '=', instanceId).executeTakeFirstOrThrow();
    const [patient, treatment, history, payment] = await Promise.all([
        // A treatment's documents are judged against the day it started (decisions/0197).
        patientFacts(conn, inst.clinic_id, inst.patient_id, inst.treatment_id ? await treatmentAnchor(conn, inst.treatment_id) : todayAnchor()),
        inst.treatment_id ? conn.selectFrom('patient_treatments').select('form_data').where('id', '=', inst.treatment_id).executeTakeFirst() : Promise.resolve(undefined),
        conn.selectFrom('stage_instances').select(['stage_key', 'outcome_key', 'completed_at']).where('instance_id', '=', instanceId).where('status', '=', 'done').orderBy('completed_at').orderBy('id').execute(),
        inst.treatment_id ? paymentFacts(conn, inst.treatment_id) : Promise.resolve(undefined),
    ]);
    return {
        ...patient,
        payment,
        consent: inst.treatment_id ? await consentFacts(conn, inst.clinic_id, inst.patient_id, inst.treatment_id, patient.documents) : patient.consent,
        plan: inst.treatment_id ? await planFacts(conn, inst.treatment_id) : {},
        linked: inst.treatment_id ? await linkedFacts(conn, inst.treatment_id) : {},
        referred: inst.treatment_id ? await referralFacts(conn, inst.treatment_id) : {},
        form: readJson<Record<string, unknown>>(treatment?.form_data, {}),
        history: history.map((h) => ({ key: h.stage_key, outcome: h.outcome_key, completedAt: h.completed_at! })),
        iteration,
    };
}

/**
 * What a condition can see about a patient outside any process (the clinic's automation rules,
 * decisions/0134): documents, age and medical history; no form and no stage history, so `form:` and
 * `stage:` facts read as missing. A null patient (an enquiry not yet a patient) has no facts at all.
 * `document:<kind>` is true for a document still valid for the anchor's treatment (decisions/0197);
 * outside a treatment, for one starting today.
 */
export async function patientFacts(conn: Conn, clinicId: number, patientId: number | null, anchor: Anchor = todayAnchor()): Promise<FactSnapshot> {
    const [docs, patient, medical, readiness] = await Promise.all([
        patientId ? validKinds(conn, clinicId, patientId, anchor) : Promise.resolve(new Set<string>()),
        patientId ? conn.selectFrom('patients').select('birth_date').where('id', '=', patientId).executeTakeFirst() : Promise.resolve(undefined),
        patientId ? medicalFacts(conn, clinicId, patientId) : Promise.resolve({}),
        patientId ? readinessFacts(conn, clinicId, patientId) : Promise.resolve({}),
    ]);
    return { documents: docs, form: {}, history: [], iteration: 1, birthDate: patient?.birth_date ?? null, today: localDate(), medical, readiness, consent: { 'consent:guardian': docs.has('guardian_consent') } };
}

/**
 * What a treatment's conditions read beyond documents (decisions/0297): `consent:guardian`, a guardian consent form
 * valid for the treatment or a guardian's signature on one of the treatment's own signed documents (its plan, its
 * contract, a consent: under 18 the code goes to the guardian, `signature.minor_signer`); `insurance:approved`, the
 * treatment started without insurance or an «تأییدیهٔ بیمه» valid for it is on file. Whether the patient is a
 * minor at all is `factValue`'s, from the birth date. No side effects.
 */
export async function consentFacts(conn: Conn, clinicId: number, patientId: number | null, treatmentId: number, documents: Set<string>): Promise<Record<string, boolean>> {
    const [signed, treatment] = await Promise.all([
        patientId
            ? conn
                  .selectFrom('signature_requests as r')
                  .innerJoin('documents as d', 'd.id', 'r.document_id')
                  .select('r.id')
                  .where('r.clinic_id', '=', clinicId)
                  .where('r.patient_id', '=', patientId)
                  .where('r.status', '=', 'signed')
                  .where('r.signer_relation', 'is not', null)
                  // A plan's one contract serves every row started with it (decisions/0298).
                  .where('d.treatment_id', 'in', [treatmentId, ...(await planSiblings(conn, treatmentId))])
                  .executeTakeFirst()
            : Promise.resolve(undefined),
        conn.selectFrom('patient_treatments').select('insurance').where('id', '=', treatmentId).executeTakeFirst(),
    ]);
    return {
        'consent:guardian': documents.has('guardian_consent') || !!signed,
        'insurance:approved': readJson(treatment?.insurance ?? null, null) === null || documents.has('insurance_approval'),
    };
}

/**
 * What says a patient is ready for bonding (decisions/0174): `clinical:hygiene`, the oral hygiene the
 * doctor recorded in the last signed session with an «معاینه و بهداشت» action (good, fair, poor; null
 * when none), and `referral:open`, how many sent letters that ask a colleague for work (a request
 * block) have no answer yet. No side effects.
 */
export async function readinessFacts(conn: Conn, clinicId: number, patientId: number): Promise<Record<string, string | number | null>> {
    const [exam, open] = await Promise.all([
        conn
            .selectFrom('clinical_actions as a')
            .innerJoin('clinical_sessions as s', 's.id', 'a.session_id')
            .select('a.details')
            .where('s.clinic_id', '=', clinicId)
            .where('s.patient_id', '=', patientId)
            .where('s.status', '=', 'signed')
            .where('a.code', '=', 'exam')
            .where('a.removed_at', 'is', null)
            .orderBy('s.signed_at', 'desc')
            .orderBy('a.id', 'desc')
            .executeTakeFirst(),
        conn
            .selectFrom('letters')
            .select((eb) => eb.fn.countAll<number>().as('n'))
            .where('clinic_id', '=', clinicId)
            .where('patient_id', '=', patientId)
            .where('status', 'in', ['sent', 'opened', 'acknowledged'])
            .where('request', 'is not', null)
            .executeTakeFirst(),
    ]);
    const hygiene = examHygiene(exam?.details ?? null);
    return { 'clinical:hygiene': typeof hygiene === 'string' ? hygiene : null, 'referral:open': Number(open?.n ?? 0) };
}

/**
 * What the treatment's money says (decisions/0268), from its newest plan that is not cancelled:
 * `payment:advance_paid` is true when the plan's first installment is paid in full, or when the treatment has no
 * plan (nothing is asked before the work, e.g. a free or insurer-paid treatment); `payment:overdue_days` is how
 * many days the oldest installment past its day still has money left (0 when none). No side effects.
 */
export async function paymentFacts(conn: Conn, treatmentId: number): Promise<Record<string, number | boolean>> {
    // A treatment plan's row is paid by the plan's one instalment plan (decisions/0298).
    const plan = await conn
        .selectFrom('payment_plans')
        .select('id')
        .where((eb) => eb.or([eb('treatment_id', '=', treatmentId), eb('id', '=', eb.selectFrom('treatment_plan_rows').select('payment_plan_id').where('treatment_id', '=', treatmentId))]))
        .where('status', '!=', 'cancelled')
        .orderBy('id', 'desc')
        .executeTakeFirst();
    if (!plan) return { 'payment:advance_paid': true, 'payment:overdue_days': 0 };
    const rows = await conn
        .selectFrom('plan_installments as i')
        .leftJoin((eb) => eb.selectFrom('payments').select(['installment_id', (x) => x.fn.sum<number>('amount').as('paid')]).where('status', '=', 'paid').where('installment_id', 'is not', null).groupBy('installment_id').as('pay'), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['i.seq', 'i.due_on', 'i.amount', 'pay.paid'])
        .where('i.plan_id', '=', plan.id)
        .orderBy('i.seq')
        .execute();
    const left = (r: (typeof rows)[number]) => r.amount - Number(r.paid ?? 0);
    const today = localDate();
    const late = rows.find((r) => r.due_on < today && left(r) > 0);
    return { 'payment:advance_paid': !rows.length || left(rows[0]) <= 0, 'payment:overdue_days': late ? daysBetween(late.due_on, today) : 0 };
}

/** The hygiene in an exam action's sealed details (clinical/sessions.ts seals them); null when unreadable. */
function examHygiene(sealed: string | null): unknown {
    try {
        return (JSON.parse(open(sealed) ?? '{}') as { hygiene?: unknown }).hygiene ?? null;
    } catch {
        return null;
    }
}

export function factValue(f: FactSnapshot, fact: string): string | number | boolean | null {
    if (fact.startsWith('document:')) return f.documents.has(fact.slice(9));
    if (fact.startsWith('form:')) {
        const v = f.form[fact.slice(5)];
        return v === undefined || v === null ? null : typeof v === 'number' || typeof v === 'boolean' ? v : String(v);
    }
    if (fact.startsWith('medical:')) return f.medical?.[fact] ?? null;
    if (fact === 'clinical:hygiene' || fact === 'referral:open') return f.readiness?.[fact] ?? null;
    if (fact.startsWith('payment:')) return f.payment?.[fact] ?? null;
    if (fact.startsWith('plan:')) return f.plan?.[fact] ?? false;
    if (fact.startsWith('linked:')) return f.linked?.[fact] ?? false;
    if (fact.startsWith('referred:')) return f.referred?.[fact] ?? false;
    if (fact === 'consent:guardian') {
        // An adult, or a patient whose birth date is unknown, needs no guardian (signatures.ts `isMinor` likewise).
        const age = factValue(f, 'patient:age');
        return age === null || Number(age) >= 18 || !!f.consent?.[fact];
    }
    // Outside a treatment there is no insurance to approve.
    if (fact === 'insurance:approved') return f.consent?.[fact] ?? true;
    if (fact === 'iteration') return f.iteration;
    if (fact === 'patient:age') {
        if (!f.birthDate) return null;
        return Math.floor(daysBetween(f.birthDate, f.today) / 365.2425);
    }
    const m = /^stage:([a-z0-9_]+):(outcome|count|days)$/.exec(fact);
    if (m) {
        const done = f.history.filter((h) => h.key === m[1]);
        if (m[2] === 'count') return done.length;
        const last = done[done.length - 1];
        if (!last) return null;
        return m[2] === 'outcome' ? last.outcome : daysBetween(localDate(last.completedAt), f.today);
    }
    return null;
}

export function evaluate(c: Condition, f: FactSnapshot): boolean {
    if (c.all) return c.all.every((x) => evaluate(x, f));
    if (c.any) return c.any.some((x) => evaluate(x, f));
    if (c.not) return !evaluate(c.not, f);
    const v = factValue(f, c.fact!);
    switch (c.op) {
        case 'exists':
            return v !== null && v !== false && v !== '';
        case 'eq':
            return v !== null && String(v) === String(c.value);
        case 'neq':
            return v === null || String(v) !== String(c.value);
        case 'gte':
            return v !== null && Number(v) >= Number(c.value);
        case 'lte':
            return v !== null && Number(v) <= Number(c.value);
        case 'in':
            return v !== null && Array.isArray(c.value) && c.value.map(String).includes(String(v));
        default:
            return false;
    }
}
