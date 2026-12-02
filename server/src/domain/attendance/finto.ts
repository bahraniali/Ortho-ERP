/**
 * Finto (فینتو) as the clinic's attendance source (decisions/0336; its web-service guide, sent by the owner 2026-11-13):
 * the clinic's people in Finto (`GET /persons`) and each matched person's daily timesheet (`POST /{from}/{to}/timesheet`,
 * Persian dates), which Finto computes from its own devices, shifts and leave. This app keeps what Finto said per day.
 * Rules it guarantees: the clinic's token is sent only to Finto, in the `token` header, and never logged or shown; a
 * person is read for the report only once a manager matched them to a person of the clinic; each day is replaced by
 * Finto's latest answer; a failed read keeps the days read before and records why, without the token.
 * Never: write to Finto, or guess a match between a Finto person and a person of the clinic.
 */
import { errorSummary, logger } from '../../lib/logger.js';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { latinDigits } from '../../lib/text.js';
import { fromJalali, localDate, toJalali } from '../../lib/time.js';
import { fintoToken } from './settings.js';

/** How often the worker reads Finto: its timesheet changes as people clock in, but not by the minute. */
const SYNC_EVERY_MS = 60 * 60_000;

/** Persons per timesheet request, so one request stays small. */
const PERSONS_PER_CALL = 20;

/** Why a Finto call failed, in words the settings page shows. */
export class FintoError extends Error {}

/** One call to Finto's web service. */
async function call<T>(token: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
        res = await fetch(`${config.attendance.fintoUrl}${path}`, {
            method,
            headers: { token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(20_000),
        });
    } catch {
        throw new FintoError('وب‌سرویس فینتو در دسترس نبود.');
    }
    if (res.status === 401) throw new FintoError('فینتو کلید را نپذیرفت؛ کلید تازه را در تنظیمات بنویسید.');
    if (!res.ok) throw new FintoError(`فینتو خطا داد (${res.status}).`);
    return (await res.json()) as T;
}

/** A Finto duration `{ hour: "09", minute: "30" }` in minutes; anything else is 0. */
export function minutesOf(v: unknown): number {
    const o = v as { hour?: unknown; minute?: unknown } | null;
    if (!o || typeof o !== 'object') return 0;
    const n = (x: unknown) => Number(latinDigits(String(x ?? '0'))) || 0;
    return n(o.hour) * 60 + n(o.minute);
}

/** A Finto date `1404/10/01` (Persian calendar) as an ISO day; null when it is not one. */
export function fintoDay(v: unknown): string | null {
    const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(latinDigits(String(v ?? '').trim()));
    return m ? fromJalali(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

/** An ISO day as Finto's URL wants it: `1404-10-01`. */
const fintoParam = (day: string) => {
    const j = toJalali(day);
    return `${j.jy}-${String(j.jm).padStart(2, '0')}-${String(j.jd).padStart(2, '0')}`;
};

interface FintoPerson { id: string; first_name?: string | null; last_name?: string | null; personnel_code?: string | null }
interface FintoTimesheetDay { date?: string; holiday?: { is_holiday?: boolean }; absence?: number; shift_duty_time?: unknown; total_time?: unknown; absent_time?: unknown; add_work_time?: unknown; total_add_work_time?: unknown; vacation_time?: unknown; sick_leave_time?: unknown; unpaid_vacation_time?: unknown }
interface FintoTimesheet { person_id: string; timesheet?: FintoTimesheetDay[] }

/** Keep Finto's active people, by id, with their name and personnel code; a match made before stays. */
async function syncPeople(clinicId: number, token: string): Promise<void> {
    const { data } = await call<{ data?: FintoPerson[] }>(token, 'GET', '/persons?is_active=1');
    for (const p of data ?? []) {
        if (!p?.id) continue;
        const name = `${[p.first_name, p.last_name].filter(Boolean).join(' ')}${p.personnel_code ? ` (${p.personnel_code})` : ''}`.slice(0, 120);
        await db().insertInto('attendance_people').values({ clinic_id: clinicId, source: 'finto', device_user: String(p.id).slice(0, 32), name, staff_id: null }).onDuplicateKeyUpdate({ name }).execute();
    }
}

/** The days Finto said for one matched person. */
async function keepDays(clinicId: number, staffId: number, days: FintoTimesheetDay[]): Promise<number> {
    let kept = 0;
    for (const d of days) {
        const day = fintoDay(d.date);
        if (!day) continue;
        const values = {
            expected_min: minutesOf(d.shift_duty_time),
            worked_min: minutesOf(d.total_time),
            short_min: minutesOf(d.absent_time),
            overtime_min: d.total_add_work_time !== undefined ? minutesOf(d.total_add_work_time) : minutesOf(d.add_work_time),
            leave_min: minutesOf(d.vacation_time) + minutesOf(d.sick_leave_time) + minutesOf(d.unpaid_vacation_time),
            absent: Number(d.absence ?? 0) >= 1 ? 1 : 0,
            holiday: d.holiday?.is_holiday ? 1 : 0,
            synced_at: new Date(),
        };
        await db().insertInto('attendance_days').values({ clinic_id: clinicId, staff_id: staffId, day, ...values }).onDuplicateKeyUpdate(values).execute();
        kept++;
    }
    return kept;
}

/**
 * Read Finto for one clinic: its people, then the timesheet of the matched ones from the start of this Persian month
 * (or the last one, in the first week, so month-end corrections land) to today. Result: how many days were kept.
 * Errors: FintoError (also recorded on the settings). Side effects: `attendance_people`, `attendance_days`.
 */
export async function syncFinto(clinicId: number, now = new Date()): Promise<number> {
    const token = await fintoToken(clinicId);
    if (!token) throw new FintoError('کلید وب‌سرویس فینتو ثبت نشده است.');
    try {
        await syncPeople(clinicId, token);
        const matched = await db().selectFrom('attendance_people').select(['device_user', 'staff_id']).where('clinic_id', '=', clinicId).where('source', '=', 'finto').where('staff_id', 'is not', null).execute();
        const today = localDate(now);
        const j = toJalali(today);
        const from = j.jd <= 7 ? fromJalali(j.jm === 1 ? j.jy - 1 : j.jy, j.jm === 1 ? 12 : j.jm - 1, 1) : fromJalali(j.jy, j.jm, 1);
        const staffOf = new Map(matched.map((m) => [m.device_user, m.staff_id!]));
        let kept = 0;
        for (let i = 0; i < matched.length; i += PERSONS_PER_CALL) {
            const persons = matched.slice(i, i + PERSONS_PER_CALL).map((m) => m.device_user);
            const { data } = await call<{ data?: FintoTimesheet[] }>(token, 'POST', `/${fintoParam(from)}/${fintoParam(today)}/timesheet`, { persons });
            for (const t of data ?? []) {
                const staffId = staffOf.get(String(t.person_id));
                if (staffId) kept += await keepDays(clinicId, staffId, t.timesheet ?? []);
            }
        }
        await db().updateTable('attendance_settings').set({ finto_synced_at: now, finto_error: null }).where('clinic_id', '=', clinicId).execute();
        return kept;
    } catch (e) {
        const why = e instanceof FintoError ? e.message : 'پاسخ فینتو خوانده نشد.';
        await db().updateTable('attendance_settings').set({ finto_synced_at: now, finto_error: why }).where('clinic_id', '=', clinicId).execute();
        throw e instanceof FintoError ? e : new FintoError(why);
    }
}

/**
 * The worker's step: read Finto for each clinic that has it on and was not read in the last hour. Result: days kept.
 * A clinic's failure is recorded on its settings and does not stop the others. Safe to repeat.
 */
export async function runFintoSync(now = new Date()): Promise<number> {
    const due = await db()
        .selectFrom('attendance_settings')
        .select('clinic_id')
        .where('enabled', '=', 1)
        .where('source', '=', 'finto')
        .where('finto_token', 'is not', null)
        .where((eb) => eb.or([eb('finto_synced_at', 'is', null), eb('finto_synced_at', '<', new Date(now.getTime() - SYNC_EVERY_MS))]))
        .execute();
    let kept = 0;
    for (const c of due) {
        kept += await syncFinto(c.clinic_id, now).catch((e: unknown) => {
            // The reason is on the clinic's settings; the log only says which clinic, never the token (review 2026-11-15).
            logger.warn({ clinic: c.clinic_id, ...errorSummary(e) }, 'finto attendance not read');
            return 0;
        });
    }
    return kept;
}

