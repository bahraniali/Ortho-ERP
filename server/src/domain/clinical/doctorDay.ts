/**
 * «روز من», the doctor's day (phase 2.6, decisions/0062): one doctor's patients for a day in time
 * order, where each one is (expected, in the clinic and on which unit, gone), each visit's clinical
 * session, and every session of theirs still waiting for the signature, whatever its day.
 *
 * Rules: a doctor's patients are the appointments booked with them plus the walk-ins and emergencies
 * assigned to them; cancelled and expired appointments are not part of the day; a session waits for the
 * signature while it is a draft or an amendment with at least one action (decisions/0061), so an empty
 * session opened by mistake never nags.
 * Never: list another clinic's or another doctor's patients; change anything (reading only).
 */
import { db } from '../../db/index.js';
import type { IsoDate } from '../../lib/time.js';
import { OCCUPYING, STATUSES, type Status } from '../scheduling/types.js';
import { activeTreatmentsOf, type TreatmentChoice } from './sessions.js';

/** Where a patient of the day stands, as the doctor reads it. */
export const DAY_STATES = { expected: 'در راه', in_clinic: 'در مطب', left: 'رفته', no_show: 'نیامد' } as const;
export type DayState = keyof typeof DAY_STATES;

/** One patient of the doctor's day. */
export interface DoctorDayRow {
    /** The appointment's start, or the arrival of a walk-in. */
    at: string;
    patient: { id: number; name: string };
    /** The appointment type, or «بدون نوبت» / «اورژانس» for a visit without one. */
    reason: string;
    state: DayState;
    state_label: string;
    unit: string | null;
    visit_id: number | null;
    sessions: Array<{ id: number; treatment_id: number | null; status: string }>;
    /** For a patient in the clinic: the treatments a session can be opened for. */
    treatments: TreatmentChoice[];
}

/** A session of the doctor's waiting for the signature. */
export interface AwaitingSignature {
    session_id: number;
    patient: { id: number; name: string };
    day: string;
    service: string | null;
    actions: number;
    amending: boolean;
}

/** The doctor's day: the patients, and the sessions waiting for the signature. */
export interface DoctorDay {
    rows: DoctorDayRow[];
    awaiting: AwaitingSignature[];
}

const WALK_IN_REASONS: Record<string, string> = { walk_in: 'بدون نوبت', emergency: 'اورژانس' };

/**
 * The day of one doctor. Inputs: the clinic, the doctor's staff id and the day. Result: the patients in
 * time order and the sessions to sign, oldest first. No side effects.
 */
export async function doctorDay(clinicId: number, staffId: number, day: IsoDate): Promise<DoctorDay> {
    const [booked, walkIns, awaiting] = await Promise.all([bookedPatients(clinicId, staffId, day), walkInPatients(clinicId, staffId, day), awaitingSignature(clinicId, staffId)]);
    const rows = [...booked, ...walkIns].sort((a, b) => a.at.localeCompare(b.at));
    await attachSessions(clinicId, rows);
    return { rows, awaiting };
}

// held: a slot kept while the patient pays online is not yet a patient of the day.
const OF_THE_DAY = OCCUPYING.filter((s) => s !== 'held');

async function bookedPatients(clinicId: number, staffId: number, day: IsoDate): Promise<DoctorDayRow[]> {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .leftJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .leftJoin('visits as v', 'v.appointment_id', 'a.id')
        .leftJoin('unit_assignments as ua', (j) => j.onRef('ua.visit_id', '=', 'v.id').on('ua.released_at', 'is', null))
        .leftJoin('resources as r', 'r.id', 'ua.resource_id')
        .select(['a.starts_at', 'a.status', 'p.id as patient_id', 'p.first_name', 'p.last_name', 't.name as type', 'v.id as visit_id', 'v.status as visit_status', 'r.name as unit'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.clinician_id', '=', staffId)
        .where('a.day', '=', day)
        .where('a.status', 'in', OF_THE_DAY)
        .execute();
    return rows.map((r) => row(r.starts_at, { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() }, r.type ?? STATUSES[r.status as Status], stateOf(r.status, r.visit_status), r.unit, r.visit_id));
}

async function walkInPatients(clinicId: number, staffId: number, day: IsoDate): Promise<DoctorDayRow[]> {
    const rows = await db()
        .selectFrom('visits as v')
        .innerJoin('patients as p', 'p.id', 'v.patient_id')
        .leftJoin('unit_assignments as ua', (j) => j.onRef('ua.visit_id', '=', 'v.id').on('ua.released_at', 'is', null))
        .leftJoin('resources as r', 'r.id', 'ua.resource_id')
        .select(['v.id', 'v.kind', 'v.status', 'v.arrived_at', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'r.name as unit'])
        .where('v.clinic_id', '=', clinicId)
        .where('v.clinician_id', '=', staffId)
        .where('v.day', '=', day)
        .where('v.appointment_id', 'is', null)
        .where('v.status', '!=', 'cancelled')
        .execute();
    return rows.map((r) => row(r.arrived_at, { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() }, WALK_IN_REASONS[r.kind] ?? r.kind, r.status === 'open' ? 'in_clinic' : 'left', r.unit, r.id));
}

function row(at: Date, patient: DoctorDayRow['patient'], reason: string, state: DayState, unit: string | null, visitId: number | null): DoctorDayRow {
    return { at: at.toISOString(), patient, reason, state, state_label: DAY_STATES[state], unit, visit_id: visitId, sessions: [], treatments: [] };
}

/** An appointment's place in the day: its visit says whether the patient is here or gone. */
function stateOf(appointmentStatus: string, visitStatus: string | null): DayState {
    if (appointmentStatus === 'no_show') return 'no_show';
    if (visitStatus === 'open') return 'in_clinic';
    if (visitStatus || appointmentStatus === 'completed') return 'left';
    return 'expected';
}

/** Each visit's sessions, and for a patient in the clinic the treatments a session can be opened for. */
async function attachSessions(clinicId: number, rows: DoctorDayRow[]): Promise<void> {
    const visitIds = rows.flatMap((r) => (r.visit_id ? [r.visit_id] : []));
    if (!visitIds.length) return;
    const inClinic = rows.filter((r) => r.state === 'in_clinic').map((r) => r.patient.id);
    const [sessions, treatments] = await Promise.all([
        db().selectFrom('clinical_sessions').select(['id', 'visit_id', 'treatment_id', 'status']).where('clinic_id', '=', clinicId).where('visit_id', 'in', visitIds).execute(),
        activeTreatmentsOf(clinicId, inClinic),
    ]);
    for (const r of rows) {
        r.sessions = sessions.filter((s) => s.visit_id === r.visit_id).map((s) => ({ id: s.id, treatment_id: s.treatment_id, status: s.status }));
        if (r.state === 'in_clinic') r.treatments = treatments.get(r.patient.id) ?? [];
    }
}

/** One doctor's sessions waiting for the signature, oldest first (also the doctor profile's «کارهای باز», decisions/0218). No side effects. */
export async function awaitingSignature(clinicId: number, staffId: number): Promise<AwaitingSignature[]> {
    const rows = await db()
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .innerJoin('patients as p', 'p.id', 's.patient_id')
        .innerJoin('clinical_actions as a', (j) => j.onRef('a.session_id', '=', 's.id').on('a.removed_at', 'is', null))
        .leftJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .leftJoin('services as sv', 'sv.id', 't.service_id')
        .select((eb) => ['s.id', 's.status', 'v.day', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'sv.name as service', eb.fn.count<number>('a.id').as('actions')])
        .where('s.clinic_id', '=', clinicId)
        .where('s.clinician_id', '=', staffId)
        .where('s.status', 'in', ['draft', 'amending'])
        .groupBy(['s.id', 's.status', 'v.day', 'p.id', 'p.first_name', 'p.last_name', 'sv.name'])
        .orderBy('s.id')
        .execute();
    return rows.map((r) => ({ session_id: r.id, patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() }, day: r.day, service: r.service, actions: Number(r.actions), amending: r.status === 'amending' }));
}
