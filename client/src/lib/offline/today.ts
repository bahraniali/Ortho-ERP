/**
 * What of «امروز» is kept for when the internet is down (decisions/0349, owner's decision 2026-11-15): who is coming
 * and when, who is in the clinic, on which unit, with which doctor, their status and the appointment's short note.
 *
 * Rule: fields are copied one by one into OfflineBoard, so a field added to the page later is never kept by accident.
 * Never: keep medical alerts, mobiles, national codes, the patient's sealed notes, ids or links (the offline view
 * opens nothing).
 */
import type { CalendarAppointment } from '../appointments';
import { keepCopy, scopeOf } from './vault';

/** One person on the offline board. `at` is an ISO instant or a «HH:MM» time, `status` already in words. */
export interface OfflineRow {
    at: string;
    patient: string;
    status: string;
    /** Unit (chair) and doctor, when known. */
    unit: string | null;
    doctor: string | null;
    /** Kind of visit, appointment type or the walk-in's reason, as the page shows it. */
    detail: string | null;
    /** The appointment's own short note, never the patient's sealed notes. */
    note: string | null;
    flag: string | null;
}

/** The board as the offline page draws it. */
export interface OfflineBoard {
    day: string;
    units: Array<{ name: string; patient: string | null }>;
    queue: OfflineRow[];
    inClinic: OfflineRow[];
    expected: OfflineRow[];
    left: OfflineRow[];
}

/** The part of a visit «امروز» receives that the copy reads (pages/Today.tsx `Visit`). */
interface TodayVisit {
    status: string;
    status_label: string;
    kind: string;
    kind_label: string;
    patient: { name: string };
    note: string | null;
    type: string | null;
    clinician: string | null;
    reason: string | null;
    arrived_at: string;
    unit: { name: string } | null;
}

/** The props of «امروز» the copy is made from. */
export interface TodayProps {
    day: string;
    expected: CalendarAppointment[];
    visits: TodayVisit[];
    units: Array<{ name: string; visit: { patient: { name: string } } | null }>;
    queue: Array<{ status_label: string; emergency: boolean; patient: { name: string }; unit: string | null; note: string | null; doctor: string | null; clinician: string | null; called_at: string }>;
    clinicians: Array<{ id: number; name: string }>;
}

const visitRow = (v: TodayVisit): OfflineRow => ({
    at: v.arrived_at,
    patient: v.patient.name,
    status: v.status_label,
    unit: v.unit?.name ?? null,
    doctor: v.clinician,
    detail: [v.type, v.reason].filter(Boolean).join('، ') || null,
    note: v.note,
    flag: v.kind === 'scheduled' ? null : v.kind_label,
});

/** The offline board from the page's props: only the fields listed in OfflineRow. */
export function boardOf(p: TodayProps): OfflineBoard {
    const doctor = new Map(p.clinicians.map((c) => [c.id, c.name]));
    return {
        day: p.day,
        units: p.units.map((u) => ({ name: u.name, patient: u.visit?.patient.name ?? null })),
        queue: p.queue.map((q) => ({ at: q.called_at, patient: q.patient.name, status: q.status_label, unit: q.unit, doctor: q.doctor ?? q.clinician, detail: null, note: q.note, flag: q.emergency ? 'اورژانس' : null })),
        inClinic: p.visits.filter((v) => v.status === 'open').map(visitRow),
        expected: p.expected.map((a) => ({
            at: a.start,
            patient: a.patient.name,
            status: a.status_label,
            unit: a.resource,
            doctor: a.clinician_id ? doctor.get(a.clinician_id) ?? null : null,
            detail: a.type,
            note: a.note,
            flag: a.online ? 'آنلاین' : null,
        })),
        left: p.visits.filter((v) => v.status !== 'open').map(visitRow),
    };
}

/**
 * Keeps this «امروز» as the device's offline copy for this clinic and person (see vault.ts for how it is sealed).
 * Never throws.
 */
export function keepToday(props: TodayProps, clinicId: number, userId: number): Promise<void> {
    return keepCopy(scopeOf(clinicId, userId), props.day, boardOf(props));
}
