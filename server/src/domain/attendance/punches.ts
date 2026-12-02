/**
 * Clock-ins and outs of «حضور و غیاب» (decisions/0336): from the ZKTeco device (the bridge, or its USB-drive file), from
 * the app on the clinic's internet, or added by a manager; and who each device user number is.
 * Rules it guarantees:
 * - a device's punch is kept once, however often the bridge or a file sends it (`ref` = user number and second);
 * - a punch from a number nobody was matched to waits, and is given to the person once a manager matches the number;
 * - nothing is deleted: a wrong punch is voided with a reason, a missing one is added with a reason, both audited;
 * - an app clock-in is taken only while attendance is on with the app as its source, and only from a listed address.
 * Never: keep fingerprint or face data (the device keeps them), or read another clinic's punches.
 */
import { randomUUID } from 'node:crypto';
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate, parseHhmm, zonedInstant } from '../../lib/time.js';
import { latinDigits } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { readAttLog, readBridgePunches } from './deviceFile.js';
import { attendanceSettings, networkAllows, plainIp } from './settings.js';

/** One punch a device reported: its user number and the instant. */
export interface DevicePunch { user: string; at: Date }

/** A second clock-in within this long is a double tap, not a new punch. */
const DOUBLE_TAP_MS = 60_000;

/** At most this many punches in one call from the bridge or one file. */
export const MAX_PUNCHES = 20_000;

/** A device user number as the device shows it (digits, sometimes letters), without padding. */
const cleanUser = (u: unknown) => String(u ?? '').trim().replace(/^0+(?=.)/, '').slice(0, 24);

/**
 * Keep a device's punches. Input: the clinic, how they came (`device` from the bridge, `file` from a USB drive) and the
 * punches. Result: how many were new and how many wait for their number to be matched. Safe to repeat. Errors: 422
 * too many in one go. Side effects: `attendance_punches` rows.
 */
export async function recordDevicePunches(clinicId: number, origin: 'device' | 'file', punches: DevicePunch[], createdBy: number | null = null): Promise<{ added: number; unmatched: number }> {
    if (punches.length > MAX_PUNCHES) throw ValidationError.of('file', `حداکثر ${MAX_PUNCHES.toLocaleString('fa-IR')} ورود و خروج در هر بار.`);
    const people = new Map((await db().selectFrom('attendance_people').select(['device_user', 'staff_id']).where('clinic_id', '=', clinicId).where('source', '=', 'device').where('staff_id', 'is not', null).execute()).map((p) => [p.device_user, p.staff_id!]));
    let added = 0;
    let unmatched = 0;
    for (const p of punches) {
        const user = cleanUser(p.user);
        if (!user || Number.isNaN(p.at.getTime())) continue;
        const staffId = people.get(user) ?? null;
        // The same punch from the bridge and from a file is one punch: the ref does not say how it came.
        const ref = `zk:${user}:${Math.floor(p.at.getTime() / 1000)}`;
        const r = await db().insertInto('attendance_punches').ignore().values({ clinic_id: clinicId, staff_id: staffId, device_user: user, at: p.at, source: origin, ref, created_by: createdBy }).executeTakeFirst();
        const isNew = Number(r.numInsertedOrUpdatedRows ?? 0) > 0;
        added += isNew ? 1 : 0;
        unmatched += isNew && staffId === null ? 1 : 0;
    }
    return { added, unmatched };
}

/** The signed-in person's staff row in the session's clinic. */
const ownStaffId = (user: AuthUser) => user.clinic!.staffId;

/**
 * Clock in or out from the app. Input: the person and the address the request came from. Result: the instant kept.
 * Errors: 422 attendance off, its source is the device, the address is not the clinic's, or a double tap. Side
 * effect: a punch.
 */
export async function clockFromApp(user: AuthUser, ip: string): Promise<Date> {
    const clinicId = user.clinic!.clinicId;
    const s = await attendanceSettings(clinicId);
    if (!s.enabled || s.source !== 'app') throw ValidationError.of('clock', 'ورود و خروج در این مطب با دستگاه ثبت می‌شود.');
    if (!networkAllows(s.networks, ip)) throw ValidationError.of('clock', `ورود و خروج فقط روی اینترنت مطب پذیرفته می‌شود (نشانی شما: ${plainIp(ip)}).`);
    const now = new Date();
    const last = await db().selectFrom('attendance_punches').select('at').where('clinic_id', '=', clinicId).where('staff_id', '=', ownStaffId(user)).where('voided_at', 'is', null).orderBy('at', 'desc').executeTakeFirst();
    if (last && now.getTime() - last.at.getTime() < DOUBLE_TAP_MS) throw ValidationError.of('clock', 'همین الان ثبت شد.');
    await db().insertInto('attendance_punches').values({ clinic_id: clinicId, staff_id: ownStaffId(user), at: now, source: 'app', ref: `app:${randomUUID()}`, created_by: user.id }).execute();
    return now;
}

/** The person's punches today, for the clock button: in or out next. */
export async function todayPunches(user: AuthUser, dayStart: Date): Promise<Date[]> {
    const rows = await db().selectFrom('attendance_punches').select('at').where('clinic_id', '=', user.clinic!.clinicId).where('staff_id', '=', ownStaffId(user)).where('voided_at', 'is', null).where('at', '>=', dayStart).orderBy('at').execute();
    return rows.map((r) => r.at);
}

const reason = z.string({ required_error: 'دلیل را بنویسید.', invalid_type_error: 'دلیل را بنویسید.' }).trim().min(3, 'دلیل را بنویسید.').max(200);

/** A staff row of the clinic, else 422 on `field`. */
async function clinicStaff(clinicId: number, staffId: number, field: string): Promise<void> {
    if (!(await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw ValidationError.of(field, 'همکار را از فهرست انتخاب کنید.');
}

/**
 * A manager adds a punch the device missed. Input: staff_id, day (ISO), time (HH:MM), reason. Errors: 422. Side
 * effects: a punch; audit `attendance.punch_added`.
 */
export async function addPunch(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(z.object({ staff_id: z.coerce.number().int().positive('همکار را انتخاب کنید.'), day: z.string().refine(isIsoDate, 'روز را انتخاب کنید.'), time: z.string(), reason }), input);
    const minutes = parseHhmm(latinDigits(v.time));
    if (minutes === null) throw ValidationError.of('time', 'ساعت را مثل ۰۸:۳۰ بنویسید.');
    await clinicStaff(clinicId, v.staff_id, 'staff_id');
    const at = zonedInstant(v.day, minutes);
    if (at.getTime() > Date.now()) throw ValidationError.of('time', 'ساعتی که هنوز نرسیده ثبت نمی‌شود.');
    const r = await db().insertInto('attendance_punches').values({ clinic_id: clinicId, staff_id: v.staff_id, at, source: 'manual', ref: `manual:${randomUUID()}`, reason: v.reason, created_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('attendance.punch_added', { type: 'staff', id: v.staff_id }, { punch: id, at: at.toISOString(), reason: v.reason });
    return id;
}

/** A manager voids a wrong punch. Input: reason. Errors: 404 another clinic's; 422. Side effect: audit `attendance.punch_voided`. */
export async function voidPunch(user: AuthUser, punchId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('attendance_punches').select(['id', 'staff_id', 'at', 'voided_at']).where('id', '=', punchId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const v = parse(z.object({ reason }), input);
    if (p.voided_at) throw ValidationError.of('reason', 'این ورود و خروج قبلاً باطل شده است.');
    await db().updateTable('attendance_punches').set({ voided_at: new Date(), voided_by: user.id, void_reason: v.reason }).where('id', '=', p.id).execute();
    await audit('attendance.punch_voided', { type: 'staff', id: p.staff_id ?? 0 }, { punch: p.id, at: p.at.toISOString(), reason: v.reason });
}

/**
 * Match a device user number (or a Finto person) to a person of the clinic, or change the match; a device number's
 * punches so far follow. Input: source (device|finto), device_user, staff_id (empty clears a Finto match). Errors: 422.
 * Side effect: audit `attendance.person_matched`.
 */
export async function matchDeviceUser(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(
        z.object({
            source: z.enum(['device', 'finto']).default('device'),
            device_user: z.string().trim().min(1, 'شمارهٔ کاربر دستگاه را بنویسید.').max(32),
            staff_id: z.preprocess((x) => (x === '' || x === null || x === undefined ? null : x), z.coerce.number().int().positive().nullable()),
        }),
        input,
    );
    const deviceUser = v.source === 'device' ? cleanUser(v.device_user) : v.device_user;
    if (v.staff_id) await clinicStaff(clinicId, v.staff_id, 'staff_id');
    else if (v.source === 'device') throw ValidationError.of('staff_id', 'همکار را انتخاب کنید.');
    const values = { staff_id: v.staff_id, updated_by: user.id, updated_at: new Date() };
    await db().insertInto('attendance_people').values({ clinic_id: clinicId, source: v.source, device_user: deviceUser, ...values }).onDuplicateKeyUpdate(values).execute();
    if (v.source === 'device') await db().updateTable('attendance_punches').set({ staff_id: v.staff_id }).where('clinic_id', '=', clinicId).where('device_user', '=', deviceUser).execute();
    await audit('attendance.person_matched', { type: 'staff', id: v.staff_id ?? 0 }, { source: v.source, device_user: deviceUser });
}

/** The device's numbers and Finto's people with who each is, then the device numbers seen but not matched yet. */
export async function devicePeople(clinicId: number) {
    const matched = await db().selectFrom('attendance_people').select(['source', 'device_user', 'name', 'staff_id']).where('clinic_id', '=', clinicId).orderBy('source').orderBy('device_user').execute();
    const waiting = await db()
        .selectFrom('attendance_punches')
        .select(['device_user', (eb) => eb.fn.countAll<number>().as('punches'), (eb) => eb.fn.max('at').as('last_at')])
        .where('clinic_id', '=', clinicId)
        .where('staff_id', 'is', null)
        .where('device_user', 'is not', null)
        .groupBy('device_user')
        .execute();
    return { matched, waiting: waiting.map((w) => ({ device_user: w.device_user!, punches: Number(w.punches), last_at: w.last_at })) };
}

/**
 * The bridge's batch of device punches (`POST /api/device/v1/attendance/punches`). Kept only while the clinic has
 * attendance on with the device as its source; otherwise answered `off`, so a bridge left running collects nothing.
 * Result: { status: added|off, added, unmatched, skipped }. Errors: 422 a malformed body.
 */
export async function receiveBridgePunches(device: { clinicId: number }, body: unknown) {
    const { punches, skipped } = readBridgePunches(body);
    const s = await attendanceSettings(device.clinicId);
    if (!s.enabled || s.source !== 'device') return { status: 'off' as const, added: 0, unmatched: 0, skipped };
    return { status: 'added' as const, ...(await recordDevicePunches(device.clinicId, 'device', punches)), skipped };
}

/**
 * A manager uploads the device's USB-drive file (attlog.dat). Result: added, unmatched, skipped. Errors: 422 attendance
 * off or from the app, or a file with no punch. Side effect: audit `attendance.file_imported`.
 */
export async function importDeviceFile(user: AuthUser, bytes: Buffer | undefined): Promise<{ added: number; unmatched: number; skipped: number }> {
    const clinicId = user.clinic!.clinicId;
    const s = await attendanceSettings(clinicId);
    if (!s.enabled || s.source !== 'device') throw ValidationError.of('file', 'اول در تنظیمات حضور و غیاب، «دستگاه اثر انگشت» را روشن کنید.');
    if (!bytes?.length) throw ValidationError.of('file', 'فایل attlog.dat دستگاه را انتخاب کنید.');
    const { punches, skipped } = readAttLog(bytes);
    const r = await recordDevicePunches(clinicId, 'file', punches, user.id);
    await audit('attendance.file_imported', { type: 'clinic', id: clinicId }, { added: r.added, unmatched: r.unmatched, skipped });
    return { ...r, skipped };
}
