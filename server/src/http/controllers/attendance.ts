/**
 * «حضور و غیاب» (decisions/0336): its settings and who each device number or Finto person is, the monthly report with
 * a manager's corrections, the device's USB-drive file, and each person's own month with the app's clock button.
 * Rules live in domain/attendance. Never: show the Finto token, or one person's month to another without staff.manage.
 */
import type { Request, Response } from 'express';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { FintoError, syncFinto } from '../../domain/attendance/finto.js';
import { addPunch, clockFromApp, devicePeople, importDeviceFile, matchDeviceUser, todayPunches, voidPunch } from '../../domain/attendance/punches.js';
import { monthOf, monthReport } from '../../domain/attendance/report.js';
import { attendanceSettings, plainIp, saveAttendanceSettings } from '../../domain/attendance/settings.js';
import { ValidationError } from '../../lib/errors.js';
import { localDate, zonedInstant } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

/** The clinic's active people, for matching and corrections. */
const clinicPeople = (clinicId: number) => db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1).orderBy('u.name').execute();

/** The month asked for (`?month=1405-08`), else this one. */
const monthParam = (req: Request) => (/^\d{4}-\d{2}$/.test(queryStr(req, 'month')) ? queryStr(req, 'month') : monthOf(localDate()));

/** GET /settings/attendance — the settings (never the Finto token), the matches and the clinic's people. */
export async function settings(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await render(req, res, 'Settings/Attendance', { settings: await attendanceSettings(clinicId), people: await devicePeople(clinicId), staff: await clinicPeople(clinicId), current_ip: plainIp(req.ip ?? '') });
}

/** PUT /settings/attendance — save the settings. Errors: 422. Audited. */
export async function saveSettings(req: Request, res: Response) {
    await saveAttendanceSettings(req.user(), body(req));
    flash(req, { success: 'تنظیمات حضور و غیاب ذخیره شد.' });
    back(req, res);
}

/** PUT /settings/attendance/people — match a device number or a Finto person to a colleague. Errors: 422. Audited. */
export async function match(req: Request, res: Response) {
    await matchDeviceUser(req.user(), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** POST /settings/attendance/finto-sync — read Finto now. Errors: 422 with Finto's reason. */
export async function fintoSync(req: Request, res: Response) {
    try {
        const days = await syncFinto(clinicOf(req));
        flash(req, { success: `از فینتو خوانده شد (${days.toLocaleString('fa-IR')} روز کارکرد).` });
    } catch (e) {
        if (e instanceof FintoError) throw ValidationError.of('finto_token', e.message);
        throw e;
    }
    back(req, res);
}

/** GET /attendance — the month's report for every person (?month=1405-08). */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await render(req, res, 'Attendance/Index', { report: await monthReport(clinicId, monthParam(req)), staff: await clinicPeople(clinicId), settings: await attendanceSettings(clinicId) });
}

/** POST /attendance/punches — a manager adds a missed punch with a reason. Errors: 422. Audited. */
export async function punchStore(req: Request, res: Response) {
    await addPunch(req.user(), body(req));
    flash(req, { success: 'ورود و خروج ثبت شد.' });
    back(req, res);
}

/** POST /attendance/punches/:attendance_punch/void — a manager voids a wrong punch with a reason. Errors: 404, 422. Audited. */
export async function punchVoid(req: Request, res: Response) {
    await voidPunch(req.user(), idParam(req, 'attendance_punch'), body(req));
    flash(req, { success: 'باطل شد.' });
    back(req, res);
}

/** POST /attendance/file — the device's attlog.dat as the raw body; JSON { added, unmatched, skipped }. Errors: 422. Audited. */
export async function file(req: Request, res: Response) {
    res.json(await importDeviceFile(req.user(), Buffer.isBuffer(req.body) ? req.body : undefined));
}

/** GET /attendance/mine — the person's own month, and the clock button when the clinic clocks in from the app. */
export async function mine(req: Request, res: Response) {
    const user = req.user();
    const clinicId = clinicOf(req);
    const s = await attendanceSettings(clinicId);
    const report = s.enabled ? await monthReport(clinicId, monthParam(req), user.clinic!.staffId) : null;
    const today = s.enabled && s.source === 'app' ? await todayPunches(user, zonedInstant(localDate(), 0)) : [];
    await render(req, res, 'Attendance/Mine', { enabled: s.enabled, source: s.source, clock: s.enabled && s.source === 'app', today, report });
}

/** POST /attendance/clock — clock in or out from the app, on the clinic's internet only. Errors: 422. */
export async function clock(req: Request, res: Response) {
    const at = await clockFromApp(req.user(), req.ip ?? '');
    flash(req, { success: `ثبت شد: ${at.toLocaleTimeString('fa-IR', { timeZone: config.timezone, hour: '2-digit', minute: '2-digit' })}` });
    back(req, res);
}
