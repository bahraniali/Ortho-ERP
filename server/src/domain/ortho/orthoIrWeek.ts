/**
 * The office week on Ortho.ir built from the clinic's own hours (decisions/0383, owner's decision 2026-12-17: the
 * clinic is the doctor's only workspace, so the working hours are entered once, here).
 *
 * Each WEEK_REFRESH_MINUTES, for every clinic linked to Ortho.ir (a clinician chosen in «اتصال به ارتو», the
 * `ortho_ir` module and the full clinic on, the clinician's hours set), the worker reads the doctor's `scheduleConfig` on Ortho.ir acting as that clinician, puts in
 * the clinician's weekly hours from `working_hours` and the clinic's consultation length, and writes it back only
 * when something differs. Ortho.ir then offers patients those hours minus the busy times (orthoIrBusy.ts).
 *
 * Rules it guarantees:
 * - only the shifts this clinic owns are replaced: shifts with an Ortho.ir `clinicId` (an affiliated clinic's) and
 *   shifts another Ortho Clinic wrote (id `c<other id>-…`) are kept, so a doctor in two clinics keeps both;
 * - everything else in the config (daily cap, notes, days off, deposit, the booking switch) is left as the doctor set
 *   it; a doctor with no config yet gets one with booking off, so turning booking on stays the doctor's choice;
 * - only a clinic that runs its calendar writes: the full clinic on and the clinician with hours set. Most doctors use
 *   the clinic today only for the lab, the patient app and Ortho.ir's section (owner's note 2026-12-17); their empty
 *   or default hours must never wipe the office week they typed in «ارتو ← برنامهٔ مطب», which stays their source;
 * - only times and lengths leave the clinic, never a patient's data.
 * Never: throw out of the worker's tick, write when nothing changed, or touch a clinic without the module.
 */
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { clinicModules } from '../app/modules.js';
import { CONSULT_CODE } from '../crm/consultation.js';
import { OrthoIrAppError, orthoIrAppEnabled, orthoIrSchedule, saveOrthoIrSchedule, WEEK_DAYS } from './orthoIrApp.js';
import { sendingClinics } from './orthoIrBusy.js';

/** How often the week is compared: hours change rarely, and Ortho.ir reads the busy times every few minutes anyway. */
export const WEEK_REFRESH_MINUTES = 10;

/** Ortho.ir's bounds for a slot's length (its DoctorScheduleConfig). */
const SLOT_MIN = 10;
const SLOT_MAX = 120;
/** At most this many shifts a day on Ortho.ir. */
const SHIFTS_A_DAY = 4;

interface Shift {
    id: string;
    start: string;
    end: string;
    label?: string;
    clinicId?: string;
    clinicName?: string;
}
interface Day {
    day: (typeof WEEK_DAYS)[number];
    isActive: boolean;
    shifts: Shift[];
}

/** The id prefix of the shifts this clinic writes; another clinic's prefix marks a shift to keep. */
const ownPrefix = (clinicId: number): string => `c${clinicId}-`;
const writtenByAClinic = (s: Shift): boolean => /^c\d+-/.test(s.id);

const hhmm = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Ortho.ir's day index (Saturday 0) of JavaScript's weekday (Sunday 0, as working_hours keeps it). */
const orthoIrDay = (jsWeekday: number): number => (jsWeekday + 1) % 7;

/** When each clinic was last compared, in this process; a restart compares again at once (harmless). */
const lastCompare = new Map<number, number>();

/** Forgets the compare times (tests). */
export function resetOrthoIrWeekSync(): void {
    lastCompare.clear();
}

/**
 * The clinician's shifts in this clinic per Ortho.ir day (Saturday first), from `working_hours`, merged and capped at
 * SHIFTS_A_DAY a day. Reads only this clinic's rows.
 */
export async function clinicWeek(clinicId: number, clinicianId: number): Promise<Shift[][]> {
    const rows = await db()
        .selectFrom('working_hours')
        .select(['weekday', 'start_min', 'end_min'])
        .where('clinic_id', '=', clinicId)
        .where('owner_type', '=', 'staff')
        .where('owner_id', '=', clinicianId)
        .orderBy('weekday')
        .orderBy('start_min')
        .execute();
    const week: Shift[][] = WEEK_DAYS.map(() => []);
    for (const r of rows) {
        const day = week[orthoIrDay(r.weekday)];
        const last = day[day.length - 1];
        if (last && hhmm(r.start_min) <= last.end) {
            if (hhmm(r.end_min) > last.end) last.end = hhmm(r.end_min);
            continue;
        }
        day.push({ id: `${ownPrefix(clinicId)}${orthoIrDay(r.weekday)}-${day.length + 1}`, start: hhmm(r.start_min), end: hhmm(r.end_min) });
    }
    return week.map((d) => d.slice(0, SHIFTS_A_DAY));
}

/** The clinic's consultation length for a slot, within Ortho.ir's bounds; null when the clinic has no such type. */
async function consultLength(clinicId: number): Promise<number | null> {
    const t = await db().selectFrom('appointment_types').select('duration_min').where('clinic_id', '=', clinicId).where('code', '=', CONSULT_CODE).where('is_active', '=', 1).executeTakeFirst();
    return t ? Math.min(SLOT_MAX, Math.max(SLOT_MIN, t.duration_min)) : null;
}

/**
 * Ortho.ir's config with this clinic's shifts put in: the other shifts of each day kept first, then the clinic's, up
 * to SHIFTS_A_DAY; a day is active when it has a shift. A missing config starts with booking off.
 */
export function mergeWeek(current: Record<string, unknown>, clinicId: number, week: Shift[][], slot: number | null): Record<string, unknown> {
    const had = Array.isArray(current.weeklySchedule) ? (current.weeklySchedule as Day[]) : [];
    const weeklySchedule: Day[] = WEEK_DAYS.map((name, i) => {
        const before = had.find((d) => d.day === name);
        const kept = (before?.shifts ?? []).filter((s) => s.clinicId || (writtenByAClinic(s) && !s.id.startsWith(ownPrefix(clinicId))));
        const shifts = [...kept, ...week[i]].slice(0, SHIFTS_A_DAY);
        return { day: name, isActive: shifts.length > 0, shifts };
    });
    const fresh = !('slotDurationMinutes' in current);
    return {
        ...current,
        weeklySchedule,
        slotDurationMinutes: slot ?? current.slotDurationMinutes ?? 30,
        maxDailyPatients: current.maxDailyPatients ?? 20,
        // A doctor who never opened booking on Ortho.ir decides that in «تنظیمات نوبت‌دهی», not the worker.
        isAcceptingNewPatients: fresh ? false : current.isAcceptingNewPatients,
    };
}

/** The parts the worker writes, compared as JSON so a write happens only on a real change. */
const ownedParts = (c: Record<string, unknown>): string => JSON.stringify([c.weeklySchedule ?? [], c.slotDurationMinutes ?? null]);

/**
 * The worker's step: for each linked clinic due a compare, writes the merged week to Ortho.ir when it differs.
 * Result: how many weeks Ortho.ir took. Never throws (Ortho.ir down: tried on the next beat; a refusal: after
 * WEEK_REFRESH_MINUTES). Side effects: `PUT /schedule` on Ortho.ir, audited there as the clinician's change.
 */
export async function pushOrthoIrWeeks(now = new Date()): Promise<number> {
    if (!orthoIrAppEnabled()) return 0;
    let written = 0;
    for (const c of await sendingClinics()) {
        const last = lastCompare.get(c.id);
        if (last !== undefined && now.getTime() - last < WEEK_REFRESH_MINUTES * 60_000) continue;
        try {
            const modules = await clinicModules(c.id);
            if (!modules.ortho_ir || !modules.clinic) continue;
            const week = await clinicWeek(c.id, c.clinicianId);
            if (week.every((d) => d.length === 0)) continue;
            const acting = { userId: c.userId };
            const [current, slot] = await Promise.all([orthoIrSchedule(acting), consultLength(c.id)]);
            const next = mergeWeek(current, c.id, week, slot);
            if (ownedParts(next) !== ownedParts(current)) {
                await saveOrthoIrSchedule(acting, next);
                written++;
            }
            lastCompare.set(c.id, now.getTime());
        } catch (err) {
            if (err instanceof OrthoIrAppError && err.state === 'unreachable') continue;
            lastCompare.set(c.id, now.getTime());
            const reason = err instanceof OrthoIrAppError ? err.state : err instanceof ValidationError ? 'invalid' : 'error';
            logger.info({ clinicId: c.id, reason }, 'the office week was not written to Ortho.ir');
        }
    }
    return written;
}
