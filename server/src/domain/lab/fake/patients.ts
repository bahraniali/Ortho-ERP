/**
 * The fake lab's `/patients` (docs/lab-api.md): in-memory accounts keyed by mobile. Tests read them
 * through `fakeAccounts()` and flip `fakeLab.state('capacityFull', () => false)` to get `409 no_capacity`; set `serviceInstructions` to the lab's defaults a lab order's patient starts with.
 * Pairing codes (`POST /patients/:account/pair-code`) are made up from the account id, never random, so tests can predict them.
 * Plans are type-checked like the real lab's `planSchema` (numeric elastics, retainer stages), because a fake that took
 * anything hid a contract mismatch until the phase-4 end-to-end run (2026-10-26).
 */
import { LabError, type LabActor } from '../client.js';
import type { FakeLab } from './registry.js';

/** A patient-app account the fake lab holds, keyed by mobile. */
export interface FakeAccount {
    account_id: number;
    mobile: string;
    name: string;
    clinic_id: number | null;
    clinic_patient_id: number | null;
    doctor_mobile: string | null;
    treatment_type: string | null;
    plan: Record<string, unknown> | null;
    plan_source: 'order' | 'clinic' | 'self';
    invited: boolean;
    finished_at: string | null;
    created_at: string;
    last_seen_at: string | null;
    wear_hours_7d: number | null;
    last_photo_at: string | null;
    unread_messages: number;
    open_incidents: number;
    /** The clinic pays for it per active patient through Ortho Core: no package seat (lab's migration 0030). */
    billed_by_clinic?: boolean;
    /** The doctor's instructions the patient reads under Treatment (lab's migration 0031). */
    instructions?: Array<{ title: string; body: string }>;
    /** Calls the fake received, in order, for assertions. */
    log: Array<{ method: string; path: string; body: unknown }>;
}

const KEY = 'appPatients';
const DEFAULT_TOTAL = 10;

let fake: FakeLab;
export const fakeAccounts = (): Map<string, FakeAccount> => fake.state<Map<string, FakeAccount>>(KEY, () => new Map());
const nextId = () => fake.state<{ n: number }>(`${KEY}.seq`, () => ({ n: 1000 })).n++;

const linked = (a: FakeAccount, clinicId: number) => a.clinic_id === clinicId;
const countsAgainst = (a: FakeAccount) => !a.finished_at && a.plan_source !== 'order' && !a.billed_by_clinic;

function capacityOf(clinicId: number, doctorMobile: string) {
    const total = fake.state<number>('capacityTotal', () => DEFAULT_TOTAL);
    const mine = [...fakeAccounts().values()].filter((a) => linked(a, clinicId) && a.doctor_mobile === doctorMobile);
    return { total, used: mine.filter(countsAgainst).length, free_aligner: mine.filter((a) => a.plan_source === 'order' && !a.finished_at).length };
}

function row(a: FakeAccount, capacity: { total: number; used: number }) {
    const tier: 'full' | 'basic' = a.plan_source === 'order' || capacity.used <= capacity.total ? 'full' : 'basic';
    return {
        account_id: a.account_id,
        clinic_patient_id: a.clinic_patient_id,
        name: a.name,
        mobile: a.mobile,
        treatment_type: a.treatment_type,
        plan_source: a.plan_source,
        tier,
        wear_hours_7d: a.wear_hours_7d,
        last_photo_at: a.last_photo_at,
        unread_messages: a.unread_messages,
        open_incidents: a.open_incidents,
        last_seen_at: a.last_seen_at,
        finished_at: a.finished_at,
    };
}

function findLinked(clinicId: number, id: string): FakeAccount {
    const a = [...fakeAccounts().values()].find((x) => x.account_id === Number(id));
    if (!a || !linked(a, clinicId)) throw new LabError(404, 'not_found');
    return a;
}

/** The attached accounts of this doctor as the list rows of GET /patients, with the capacity. */
export function attachedRows(actor: LabActor) {
    const capacity = capacityOf(actor.clinic.id, actor.doctor.mobile);
    const patients = [...fakeAccounts().values()].filter((a) => linked(a, actor.clinic.id) && a.doctor_mobile === actor.doctor.mobile).map((a) => row(a, capacity));
    return { patients, capacity };
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Make the next plan the fake receives fail with these lab error fields (keys as the lab sends them). */
export function failNextPlan(fields: Record<string, string>): void {
    fake.state<{ fields: Record<string, string> | null }>('planFailure', () => ({ fields: null })).fields = fields;
}

const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
const isStage = (s: unknown) => !!s && typeof s === 'object' && ['hours', 'nights', 'weeks'].every((k) => (s as Record<string, unknown>)[k] === null || isInt((s as Record<string, unknown>)[k]));

/**
 * The real lab's type checks on a plan, keyed with `prefix` as its zod errors are (`plan.` inside an attach body).
 * Throws LabError 422 like the lab; also throws a failure queued by `failNextPlan`.
 */
function checkPlan(plan: Record<string, unknown>, prefix: string): void {
    const queued = fake.state<{ fields: Record<string, string> | null }>('planFailure', () => ({ fields: null }));
    if (queued.fields) {
        const fields = queued.fields;
        queued.fields = null;
        throw new LabError(422, 'validation', fields);
    }
    const fields: Record<string, string> = {};
    for (const k of ['aligner_total', 'aligner_days', 'stage_anchor', 'brush_minutes', 'elastics', 'screw_turns', 'retainer_nights']) {
        if (plan[k] !== undefined && plan[k] !== null && !isInt(plan[k])) fields[prefix + k] = 'عدد معتبر وارد کنید.';
    }
    const stages = plan.retainer_plan;
    if (stages !== undefined && stages !== null && !(Array.isArray(stages) && stages.length > 0 && stages.every(isStage))) fields[prefix + 'retainer_plan'] = 'invalid';
    if (Object.keys(fields).length) throw new LabError(422, 'validation', fields);
}

export function registerPatients(f: FakeLab): void {
    fake = f;

    // GET /patients is answered by fake/inbox.ts, which appends these rows to its seeded conversations.


    f.on('POST', '/patients/attach', ({ actor, body }) => {
        const b = (body ?? {}) as Record<string, unknown>;
        const fields: Record<string, string> = {};
        if (!/^09\d{9}$/.test(str(b.mobile))) fields.mobile = 'invalid';
        if (!str(b.name)) fields.name = 'required';
        if (!Number(b.clinic_patient_id)) fields.clinic_patient_id = 'required';
        if (!['aligner', 'fixed', 'retainer', 'removable_kids'].includes(str(b.treatment_type))) fields.treatment_type = 'invalid';
        if (Object.keys(fields).length) throw new LabError(422, 'validation', fields);
        if (b.plan) checkPlan(b.plan as Record<string, unknown>, 'plan.');
        const clinicPays = b.billing === 'clinic';
        const capacity = capacityOf(actor.clinic.id, actor.doctor.mobile);
        if (!clinicPays && (f.state('capacityFull', () => false) || capacity.used >= capacity.total)) throw new LabError(409, 'no_capacity');
        const mobile = str(b.mobile);
        let a = fakeAccounts().get(mobile);
        const invited = !a;
        if (!a) {
            a = { account_id: nextId(), mobile, name: str(b.name), clinic_id: null, clinic_patient_id: null, doctor_mobile: null, treatment_type: null, plan: null, plan_source: 'self', invited: false, finished_at: null, created_at: new Date().toISOString(), last_seen_at: null, wear_hours_7d: null, last_photo_at: null, unread_messages: 0, open_incidents: 0, log: [] };
            fakeAccounts().set(mobile, a);
        }
        a.clinic_id = actor.clinic.id;
        a.clinic_patient_id = Number(b.clinic_patient_id);
        a.doctor_mobile = actor.doctor.mobile;
        a.name = str(b.name);
        a.treatment_type = str(b.treatment_type);
        a.plan = (b.plan as Record<string, unknown>) ?? { treatment_type: a.treatment_type };
        a.plan_source = 'clinic';
        a.billed_by_clinic = clinicPays;
        if (Array.isArray(b.instructions)) a.instructions = b.instructions as FakeAccount['instructions'];
        // The real lab starts a lab order's patient with the service's defaults when the clinic sent none (its decisions/0018).
        const defaults = f.state<Array<{ title: string; body: string }>>('serviceInstructions', () => []);
        if (!a.instructions?.length && defaults.length) a.instructions = defaults;
        a.invited = a.invited || invited;
        a.finished_at = null;
        a.log.push({ method: 'POST', path: '/patients/attach', body: b });
        return { account_id: a.account_id, invited, tier: 'full', lab_case: false, instructions: a.instructions ?? [] };
    });

    f.on('GET', '/patients/:account', ({ actor, params }) => {
        const a = findLinked(actor.clinic.id, params.account);
        const capacity = capacityOf(actor.clinic.id, a.doctor_mobile ?? actor.doctor.mobile);
        const r = row(a, capacity);
        return {
            profile: { name: a.name, mobile: a.mobile, treatment_type: a.treatment_type, last_seen_at: a.last_seen_at, wear_hours_7d: a.wear_hours_7d, last_photo_at: a.last_photo_at, unread_messages: a.unread_messages, open_incidents: a.open_incidents, finished_at: a.finished_at, invited: a.invited },
            plan: a.plan,
            timeline: [],
            care_log: [],
            kids: a.plan?.kids_since ? { since: a.plan.kids_since, stars: 0 } : null,
            photo_sets: [],
            appointments: [],
            incidents: [],
            instructions: a.instructions ?? [],
            tier: r.tier,
        };
    });

    f.on('PUT', '/patients/:account/plan', ({ actor, params, body }) => {
        const a = findLinked(actor.clinic.id, params.account);
        const b = (body ?? {}) as Record<string, unknown>;
        if (!['aligner', 'fixed', 'retainer', 'removable_kids'].includes(str(b.treatment_type))) throw new LabError(422, 'validation', { treatment_type: 'invalid' });
        checkPlan(b, '');
        a.plan = b;
        a.treatment_type = str(b.treatment_type);
        a.log.push({ method: 'PUT', path: `/patients/${a.account_id}/plan`, body: b });
        return { ok: true };
    });

    f.on('PUT', '/patients/:account/instructions', ({ actor, params, body }) => {
        const a = findLinked(actor.clinic.id, params.account);
        const list = ((body ?? {}) as { instructions?: unknown }).instructions;
        if (!Array.isArray(list) || list.length > 20) throw new LabError(422, 'validation', { instructions: 'invalid' });
        a.instructions = list as FakeAccount['instructions'];
        a.log.push({ method: 'PUT', path: `/patients/${a.account_id}/instructions`, body });
        return { ok: true };
    });

    // «اتصال اپلیکیشن»: the lab's pairing code (its docs/clinic-api.md); ten minutes, a link to the patient app.
    f.on('POST', '/patients/:account/pair-code', ({ actor, params }) => {
        const a = findLinked(actor.clinic.id, params.account);
        const code = String(10_000_000 + (a.account_id * 7919 + a.log.length) % 90_000_000);
        a.log.push({ method: 'POST', path: `/patients/${a.account_id}/pair-code`, body: null });
        return { code, expires_at: new Date(Date.now() + 10 * 60_000).toISOString(), link: `https://my.ortho.ir/p/${code}` };
    });

    f.on('PUT', '/patients/:account/finish', ({ actor, params }) => {
        const a = findLinked(actor.clinic.id, params.account);
        a.finished_at = new Date().toISOString();
        a.treatment_type = 'retainer';
        a.log.push({ method: 'PUT', path: `/patients/${a.account_id}/finish`, body: null });
        return { ok: true };
    });

    // «شماره عوض شد» (the lab's contract of 2026-12-18 (d)): the account leaves the old number; devices signed out.
    f.on('PUT', '/patients/:account/mobile', ({ actor, params, body }) => {
        const a = findLinked(actor.clinic.id, params.account);
        const mobile = ((body ?? {}) as { mobile?: unknown }).mobile;
        if (mobile !== null && !(typeof mobile === 'string' && /^09\d{9}$/.test(mobile))) throw new LabError(422, 'validation', { mobile: 'invalid' });
        fakeAccounts().delete(a.mobile);
        a.mobile = mobile ?? '';
        if (mobile) fakeAccounts().set(mobile, a);
        a.log.push({ method: 'PUT', path: `/patients/${a.account_id}/mobile`, body });
        return { ok: true, mobile, devices_revoked: 0 };
    });

    f.on('DELETE', '/patients/:account/link', ({ actor, params }) => {
        const a = findLinked(actor.clinic.id, params.account);
        a.clinic_id = null;
        a.clinic_patient_id = null;
        a.doctor_mobile = null;
        a.plan_source = 'self';
        a.log.push({ method: 'DELETE', path: `/patients/${a.account_id}/link`, body: null });
        return { ok: true };
    });
}
