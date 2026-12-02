/**
 * The automatic tasks that replaced three notifications (decisions/0300, owner's go 2026-11-09): a lead's
 * follow-up day, a patient lost from the schedule and an unhappy survey answer each become a task someone owns and
 * closes, instead of news nobody has to act on. This module holds their switch and role per clinic; the code that
 * makes each task lives with its record (crm/leadFollow.ts, patients/followUp.ts, crm/surveys.ts).
 *
 * Rules:
 * - each setting is the clinic's own, stored beside the data checks' (`task_data_checks`, the switch and role of
 *   every automatic task); a clinic that changed nothing has the defaults below;
 * - migration 0240 carried each clinic's old notification switch and first role into these rows.
 * Never: make or close tasks here.
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { isRole } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';

/** A clinic's setting for one event task. */
export interface EventTaskSetting {
    enabled: boolean;
    role: string | null;
}

/**
 * The event tasks with the role whose work each already was as a notification: reception follows up leads and
 * calls lost patients (decisions/0107, 0112), the manager hears an unhappy patient. All on, like the
 * notifications they replace.
 */
export const EVENT_TASKS = {
    lead_follow: {
        label: 'روز پیگیری متقاضی',
        hint: 'روز پیگیری متقاضی رسیده است؛ کار به «مسئول پیگیری» همان متقاضی می‌رسد و اگر کسی انتخاب نشده به این نقش. با ثبت تماس یا یادداشت روی متقاضی بسته می‌شود.',
        defaults: { enabled: true, role: 'reception' },
    },
    patient_lost: {
        label: 'بیمار گم‌شده',
        hint: 'بیمار در حال درمان بیش از روزهای «گم‌شده» نوبتی نداشته است. با ثبت نتیجهٔ تماس با بیمار بسته می‌شود.',
        defaults: { enabled: true, role: 'reception' },
    },
    survey_low: {
        label: 'نظر ناراضی',
        hint: 'بیماری در نظرسنجی ۳ از ۵ یا کمتر داد؛ با او تماس بگیرید. با ثبت نتیجهٔ تماس با بیمار بسته می‌شود.',
        defaults: { enabled: true, role: 'owner' },
    },
} as const satisfies Record<string, { label: string; hint: string; defaults: EventTaskSetting }>;
export type EventTaskKey = keyof typeof EVENT_TASKS;
export const EVENT_TASK_KEYS = Object.keys(EVENT_TASKS) as EventTaskKey[];
export const isEventTaskKey = (v: unknown): v is EventTaskKey => typeof v === 'string' && v in EVENT_TASKS;

/** Every event task's setting for one clinic, its own or the default. No side effects. */
export async function eventTaskSettings(clinicId: number, conn: Conn = db()): Promise<Record<EventTaskKey, EventTaskSetting>> {
    const rows = await conn.selectFrom('task_data_checks').select(['check_key', 'enabled', 'role']).where('clinic_id', '=', clinicId).where('check_key', 'in', EVENT_TASK_KEYS).execute();
    const own = new Map(rows.map((r) => [r.check_key, r]));
    return Object.fromEntries(
        EVENT_TASK_KEYS.map((k) => {
            const r = own.get(k);
            return [k, r ? { enabled: !!r.enabled, role: r.role ?? EVENT_TASKS[k].defaults.role } : { ...EVENT_TASKS[k].defaults }];
        }),
    ) as Record<EventTaskKey, EventTaskSetting>;
}

/** One event task's setting for one clinic. */
export async function eventTaskSetting(clinicId: number, key: EventTaskKey, conn: Conn = db()): Promise<EventTaskSetting> {
    return (await eventTaskSettings(clinicId, conn))[key];
}

const settingSchema = z.object({ enabled: z.boolean(), role: z.string().refine(isRole, 'نقش را انتخاب کنید.').nullish() });

/**
 * Save the clinic's setting for one event task. Throws 404 for an unknown key, ValidationError on a wrong role.
 * Audited `task_check.updated`, like the data checks' settings.
 */
export async function saveEventTaskSetting(user: AuthUser, key: string, input: unknown): Promise<void> {
    if (!isEventTaskKey(key)) throw new HttpError(404);
    const v = parse(settingSchema, input);
    const row = { enabled: v.enabled ? 1 : 0, role: v.role ?? EVENT_TASKS[key].defaults.role, days: null, updated_by: user.id };
    await db().insertInto('task_data_checks').values({ clinic_id: user.clinic!.clinicId, check_key: key, ...row }).onDuplicateKeyUpdate(row).execute();
    await audit('task_check.updated', { type: 'clinic', id: user.clinic!.clinicId }, { check: key, ...row });
}
