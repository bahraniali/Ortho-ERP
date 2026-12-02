import { db, type Conn } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, daysBetween, localDate, localMinutes, weekday, zonedInstant, type IsoDate } from '../../lib/time.js';
import { policy } from '../policies/policies.js';
import { takingType } from './doctors.js';
import { daySlots, REASON_LABELS, type DayInput, type Interval, type Reason, type Slot, type SlotType } from './slots.js';
import { OCCUPYING } from './types.js';

/** Loads what the slot engine needs from the database and answers availability questions. */

export const STEP_MINUTES = 15;

export interface TypeRow {
    id: number;
    code: string;
    name: string;
    duration_min: number;
    buffer_min: number;
    needs_clinician: number;
    resource_kind: string | null;
    self_bookable: number;
    fee: number;
    is_heavy: number;
    is_active: number;
    /** The visit waits for the patient's lab order (decisions/0111). */
    needs_lab: number;
}

export async function loadType(clinicId: number, typeId: number, conn: Conn = db()): Promise<TypeRow> {
    const t = await conn
        .selectFrom('appointment_types')
        .select(['id', 'code', 'name', 'duration_min', 'buffer_min', 'needs_clinician', 'resource_kind', 'self_bookable', 'fee', 'is_heavy', 'is_active', 'needs_lab'])
        .where('id', '=', typeId)
        .where('clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!t) throw new HttpError(404);
    return t;
}

export const slotType = (t: TypeRow): SlotType => ({ id: t.id, duration: t.duration_min, buffer: t.buffer_min, needsClinician: !!t.needs_clinician, resourceKind: t.resource_kind, isHeavy: !!t.is_heavy });

function mergeIntervals(list: Interval[]): Interval[] {
    const sorted = [...list].sort((a, b) => a.start - b.start);
    const out: Interval[] = [];
    for (const i of sorted) {
        const last = out[out.length - 1];
        if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
        else out.push({ ...i });
    }
    return out;
}

/** Minutes of `day` covered by an instant range, clamped to the day. */
function dayRange(day: IsoDate, from: Date, to: Date): Interval {
    const start = localDate(from) < day ? 0 : localDate(from) > day ? 1440 : localMinutes(from);
    const end = localDate(to) > day ? 1440 : localDate(to) < day ? 0 : localMinutes(to);
    return { start, end };
}

export interface LoadOptions {
    /** 'patient' applies the lead time; staff can book any time not yet passed. */
    source: 'staff' | 'patient';
    clinicianId?: number | null;
    excludeId?: number | null;
    now?: Date;
}

/** Everything about one clinic day for one appointment type. */
export async function loadDay(clinicId: number, type: TypeRow, day: IsoDate, opts: LoadOptions, conn: Conn = db()): Promise<DayInput> {
    const wd = weekday(day);
    const now = opts.now ?? new Date();
    const [clinicians, hours, resources, blocks, booked, rules] = await Promise.all([
        conn.selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('is_active', '=', 1).execute(),
        conn.selectFrom('working_hours').select(['owner_type', 'owner_id', 'start_min', 'end_min']).where('clinic_id', '=', clinicId).where('weekday', '=', wd).execute(),
        type.resource_kind ? conn.selectFrom('resources').select('id').where('clinic_id', '=', clinicId).where('kind', '=', type.resource_kind).where('is_active', '=', 1).orderBy('sort').orderBy('id').execute() : Promise.resolve([]),
        conn.selectFrom('schedule_blocks').select(['owner_type', 'owner_id', 'starts_at', 'ends_at']).where('clinic_id', '=', clinicId).where('starts_at', '<', zonedInstant(addDays(day, 1), 0)).where('ends_at', '>', zonedInstant(day, 0)).execute(),
        conn
            .selectFrom('appointments as a')
            .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
            .select(['a.id', 'a.appointment_type_id', 'a.clinician_id', 'a.resource_id', 'a.starts_at', 'a.ends_at', 't.buffer_min', 't.is_heavy'])
            .where('a.clinic_id', '=', clinicId)
            .where('a.day', '=', day)
            .where('a.status', 'in', OCCUPYING)
            .execute(),
        conn.selectFrom('capacity_rules').select(['kind', 'appointment_type_id', 'clinician_id', 'max_count']).where('clinic_id', '=', clinicId).execute(),
    ]);
    // A doctor who does not take this type is never offered for it (decisions/0194).
    const taking = type.needs_clinician ? await takingType(clinicId, type.id, clinicians.map((c) => c.id), conn) : null;
    const clinicianHours = new Map<number, Interval[]>();
    for (const c of clinicians) {
        if (opts.clinicianId && c.id !== opts.clinicianId) continue;
        if (taking && !taking.has(c.id)) continue;
        const h = mergeIntervals(hours.filter((x) => x.owner_type === 'staff' && x.owner_id === c.id).map((x) => ({ start: x.start_min, end: x.end_min })));
        if (h.length) clinicianHours.set(c.id, h);
    }
    let earliest = 0;
    const today = localDate(now);
    if (day < today) earliest = 1440;
    else {
        const lead = opts.source === 'patient' ? await policy(clinicId, 'booking.lead_hours', { appointmentTypeId: type.id }, conn) : 0;
        const first = new Date(now.getTime() + lead * 3600_000);
        const firstDay = localDate(first);
        earliest = day < firstDay ? 1440 : day === firstDay ? localMinutes(first) : 0;
    }
    return {
        type: slotType(type),
        clinicians: clinicianHours,
        resources: resources.map((r) => {
            const h = hours.filter((x) => x.owner_type === 'resource' && x.owner_id === r.id).map((x) => ({ start: x.start_min, end: x.end_min }));
            return { id: r.id, hours: h.length ? mergeIntervals(h) : null };
        }),
        blocks: blocks.map((b) => ({ ownerType: b.owner_type as 'clinic' | 'staff' | 'resource', ownerId: b.owner_id, ...dayRange(day, b.starts_at, b.ends_at) })),
        booked: booked.map((b) => ({
            id: b.id,
            typeId: b.appointment_type_id,
            clinicianId: b.clinician_id,
            resourceId: b.resource_id,
            start: localMinutes(b.starts_at),
            end: localMinutes(b.starts_at) + Math.round((b.ends_at.getTime() - b.starts_at.getTime()) / 60000),
            buffer: b.buffer_min,
            isHeavy: !!b.is_heavy,
        })),
        rules: rules.map((r) => ({ kind: r.kind as DayInput['rules'][number]['kind'], typeId: r.appointment_type_id, clinicianId: r.clinician_id, max: r.max_count })),
        earliest,
        step: STEP_MINUTES,
        excludeId: opts.excludeId ?? null,
    };
}

export interface DayAvailability {
    day: IsoDate;
    slots: Slot[];
    reasons: Array<{ code: Reason; label: string }>;
}

/**
 * Free start times for a type over a range of days (at most 62), optionally inside a stage window.
 * Days with no slot say why, so reception can explain or override.
 */
export async function availability(clinicId: number, typeId: number, from: IsoDate, to: IsoDate, opts: LoadOptions): Promise<DayAvailability[]> {
    const type = await loadType(clinicId, typeId);
    const n = Math.min(Math.max(daysBetween(from, to), 0), 61);
    const out: DayAvailability[] = [];
    for (let i = 0; i <= n; i++) {
        const day = addDays(from, i);
        const r = daySlots(await loadDay(clinicId, type, day, opts));
        out.push({ day, slots: r.slots, reasons: r.reasons.map((code) => ({ code, label: REASON_LABELS[code] })) });
    }
    return out;
}
