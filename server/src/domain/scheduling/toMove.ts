import { db } from '../../db/index.js';
import { localDate, localMinutes, weekday } from '../../lib/time.js';
import { UPCOMING } from './types.js';

/**
 * «نیاز به جابه‌جایی» (decisions/0196): booked visits that no longer fit their doctor — inside a
 * leave or a clinic closure added after booking, or outside the doctor's changed weekly hours.
 *
 * Rules it guarantees: leave and new hours never cancel or move a visit by themselves (decided by
 * the development team under the owner's go 2026-11-01; to review): the patient was told a time, so
 * reception calls and moves it. A visit leaves this list when it is moved or cancelled.
 *
 * It only reads; it never changes an appointment.
 */

/** Why a visit must be moved. */
export const MOVE_REASONS = { leave: 'مرخصی پزشک', closed: 'تعطیلی مطب', off_hours: 'خارج از ساعت حضور پزشک' } as const;
export type MoveReason = keyof typeof MOVE_REASONS;

/** One visit to move, as the calendar lists it. */
export interface VisitToMove {
    id: number;
    day: string;
    start: number;
    patient: { id: number; name: string; mobile: string | null };
    clinician_id: number;
    clinician: string;
    reason: MoveReason;
    reason_label: string;
}

/**
 * Upcoming visits (from now, `days` ahead) that clash with their doctor's leave, a closure or hours.
 * Input: the clinic, the horizon in days (default 60) and the clock. Result: soonest first.
 */
export async function visitsToMove(clinicId: number, days = 60, now = new Date()): Promise<VisitToMove[]> {
    const until = new Date(now.getTime() + days * 86_400_000);
    const appts = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('staff as s', 's.id', 'a.clinician_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['a.id', 'a.starts_at', 'a.ends_at', 'a.clinician_id', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'p.mobile', 'u.name as clinician'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.status', 'in', UPCOMING)
        .where('a.starts_at', '>=', now)
        .where('a.starts_at', '<', until)
        .orderBy('a.starts_at')
        .execute();
    if (!appts.length) return [];
    const [blocks, hours] = await Promise.all([
        db().selectFrom('schedule_blocks').select(['owner_type', 'owner_id', 'starts_at', 'ends_at']).where('clinic_id', '=', clinicId).where('ends_at', '>', now).where('owner_type', 'in', ['clinic', 'staff']).execute(),
        db().selectFrom('working_hours').select(['owner_id', 'weekday', 'start_min', 'end_min']).where('clinic_id', '=', clinicId).where('owner_type', '=', 'staff').execute(),
    ]);
    const out: VisitToMove[] = [];
    for (const a of appts) {
        const reason = clash(a, blocks, hours);
        if (!reason) continue;
        const day = localDate(a.starts_at);
        out.push({
            id: a.id,
            day,
            start: localMinutes(a.starts_at),
            patient: { id: a.patient_id, name: `${a.first_name} ${a.last_name}`, mobile: a.mobile },
            clinician_id: a.clinician_id!,
            clinician: a.clinician,
            reason,
            reason_label: MOVE_REASONS[reason],
        });
    }
    return out;
}

type Appt = { starts_at: Date; ends_at: Date; clinician_id: number | null };
type BlockRow = { owner_type: string; owner_id: number | null; starts_at: Date; ends_at: Date };
type HourRow = { owner_id: number; weekday: number; start_min: number; end_min: number };

/** The first reason a visit no longer fits, closures before hours; null when it still fits. */
function clash(a: Appt, blocks: BlockRow[], hours: HourRow[]): MoveReason | null {
    const overlapping = blocks.filter((b) => b.starts_at < a.ends_at && a.starts_at < b.ends_at);
    if (overlapping.some((b) => b.owner_type === 'clinic')) return 'closed';
    if (overlapping.some((b) => b.owner_type === 'staff' && b.owner_id === a.clinician_id)) return 'leave';
    const wd = weekday(localDate(a.starts_at));
    const start = localMinutes(a.starts_at);
    const end = start + Math.round((a.ends_at.getTime() - a.starts_at.getTime()) / 60000);
    const fits = hours.some((h) => h.owner_id === a.clinician_id && h.weekday === wd && h.start_min <= start && end <= h.end_min);
    return fits ? null : 'off_hours';
}
