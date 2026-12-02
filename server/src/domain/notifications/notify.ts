/**
 * The notification engine (phase 8.1–8.2, decisions/0101–0102): an event → the clinic's rule → who
 * receives it → one row per person and channel; and each clinic's rules, set in «تنظیمات ← اعلان‌ها».
 *
 * Rules:
 * - every setting is the clinic's own (owner's ask 2026-10-31: each tenant applies its own); a clinic
 *   that changed nothing has the catalogue's defaults (events.ts);
 * - staff recipients are the clinic's active staff in the rule's roles, plus the doctor the event
 *   names when the rule says so and the people an event is for by its nature (`staffIds`); each person once. They always get the clinic app's row («اعلان‌ها»)
 *   and, when the rule says so, the same text by Bale or SMS;
 * - the patient is reached only by an event marked `patient` whose rule sends to them, on the
 *   patient's own choice when staff recorded one, else the rule's channel (events.ts PATIENT_CHANNELS);
 *   Bale and SMS rows are written only for a clinic with a connected wallet, which pays for them;
 * - `notify` writes in the caller's connection, so a notification exists only if the change it
 *   reports was committed; a `key` makes repeating it for the same person and channel a no-op. Rows
 *   for Bale, SMS and the patient app wait as `queued` for the worker (delivery.ts);
 * - a person reads and marks only their own notifications.
 * Never: call Core or the lab here (only delivery.ts does, outside any transaction), or show one
 * clinic's notifications to another.
 */
import { db, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { isRole, STAFF_ROLE_KEYS, type Role } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { labEnabled } from '../lab/client.js';
import { eventOf, fillTemplate, isNotifyEvent, NOTIFY_EVENT_KEYS, PATIENT_CHANNELS, templateWords, type NotifyEventKey, type PatientChannel } from './events.js';

/** How many notifications «اعلان‌ها» lists, newest first. */
const LIST_LIMIT = 100;

/** Where a row goes: the clinic app's list, Bale or SMS through Core, or the patient app's chat. */
export type NotifyChannel = 'in_app' | 'msg' | 'app';

/** A clinic's rule for one event, as applied. */
export interface NotifyRule {
    event: NotifyEventKey;
    enabled: boolean;
    roles: Role[];
    to_doctor: boolean;
    to_patient: boolean;
    /** Staff also get the text by Bale or SMS. */
    staff_message: boolean;
    patient_channel: PatientChannel;
    /** The event's number (e.g. days before), or null when it has none. */
    param: number | null;
    /** «فوری»: its messages pass the quiet hours and the daily cap (decisions/0103). */
    urgent: boolean;
    /** The clinic's own wording; null = the catalogue's. */
    template: string | null;
    /** True when the clinic changed the catalogue's default. */
    customized: boolean;
}

/** What happened, for `notify`. */
export interface NotifyInput {
    clinicId: number;
    event: NotifyEventKey;
    /** The words the event's templates use. */
    words: Record<string, string | number>;
    /** The doctor (staff id) the event is about, for rules with «پزشکِ همان مورد». */
    doctorStaffId?: number | null;
    /** People the event is for by its nature (a late task's assignee, decisions/0151), on top of the rule's roles. */
    staffIds?: number[];
    /** The patient the event is about, for patient events. */
    patientId?: number | null;
    body?: string | null;
    /** Where tapping it leads, inside the clinic app. */
    url?: string | null;
    /** Repeating the same key for the same person and channel writes nothing. */
    key?: string | null;
    /** Messages wait until then (a recall, decisions/0105); the clinic app's rows are written as now. */
    notBefore?: Date | null;
}

/** One notification as «اعلان‌ها» shows it. */
export interface NotificationRow {
    id: number;
    event: string;
    urgent: number;
    title: string;
    body: string | null;
    url: string | null;
    created_at: Date;
    read_at: Date | null;
}

const isPatientChannel = (v: unknown): v is PatientChannel => typeof v === 'string' && v in PATIENT_CHANNELS;

/** The catalogue's rule for one event. */
function defaultRule(event: NotifyEventKey): NotifyRule {
    const e = eventOf(event);
    return { event, ...e.defaults, roles: [...e.defaults.roles], param: e.param?.default ?? null, template: null, customized: false };
}

/**
 * The data checks that are switched on for a clinic, among those that cover an event (events.ts `coveredBy`).
 * Both covering checks are on by default (tasks/fromData.ts CHECKS), so only a row saying `enabled = 0` turns
 * one off; read here rather than through fromData.ts, which already reaches this module through the lab.
 */
async function coveringChecksOn(conn: Conn, clinicId: number): Promise<Set<string>> {
    const covering = [...new Set(NOTIFY_EVENT_KEYS.flatMap((e) => eventOf(e).coveredBy ?? []))];
    const off = await conn.selectFrom('task_data_checks').select('check_key').where('clinic_id', '=', clinicId).where('check_key', 'in', covering).where('enabled', '=', 0).execute();
    const offKeys = new Set(off.map((r) => r.check_key));
    return new Set(covering.filter((k) => !offKeys.has(k)));
}

/**
 * Every event's rule for one clinic, in the catalogue's order. An event a task already covers (`coveredBy`) is off
 * by default while that task's check is on: one event, one signal (decisions/0300, owner's go 2026-11-09); a clinic
 * that set the rule itself keeps its own choice. No side effects.
 */
export async function notificationRules(clinicId: number, conn: Conn = db()): Promise<NotifyRule[]> {
    const rows = await conn.selectFrom('notification_rules').selectAll().where('clinic_id', '=', clinicId).execute();
    const own = new Map(rows.map((r) => [r.event, r]));
    const checksOn = await coveringChecksOn(conn, clinicId);
    return NOTIFY_EVENT_KEYS.map((event) => {
        const r = own.get(event);
        const d = defaultRule(event);
        const covered = eventOf(event).coveredBy;
        if (!r) return covered && checksOn.has(covered) ? { ...d, enabled: false } : d;
        return {
            event,
            enabled: !!r.enabled,
            roles: readJson<string[]>(r.roles, []).filter(isRole),
            to_doctor: !!r.to_doctor,
            to_patient: eventOf(event).patient && !!r.to_patient,
            staff_message: !!r.staff_message,
            patient_channel: isPatientChannel(r.patient_channel) ? r.patient_channel : d.patient_channel,
            param: d.param === null ? null : r.param ?? d.param,
            urgent: !!r.urgent,
            template: r.template,
            customized: true,
        };
    });
}

/** The clinic's rule for one event. */
export async function notificationRule(clinicId: number, event: NotifyEventKey, conn: Conn = db()): Promise<NotifyRule> {
    return (await notificationRules(clinicId, conn)).find((r) => r.event === event)!;
}

const ruleInput = z.object({
    event: z.string(),
    enabled: z.boolean(),
    roles: z.array(z.string()).max(STAFF_ROLE_KEYS.length).default([]),
    to_doctor: z.boolean().default(false),
    to_patient: z.boolean().default(false),
    staff_message: z.boolean().default(false),
    patient_channel: z.string().default('auto'),
    param: z.coerce.number().int().nullable().default(null),
    urgent: z.boolean().default(false),
    template: z.string().trim().max(200).nullable().default(null),
    reset: z.boolean().default(false),
});

/**
 * Save one event's rule for the manager's clinic, or with `reset` go back to the default.
 * Throws ValidationError 'event' (unknown), 'roles' (unknown role), 'patient_channel', 'param' (out
 * of the event's bounds), 'template' (a word the event does not have).
 * Side effects: audit `notifications.rule_saved` with the old rule.
 */
export async function saveNotificationRule(manager: AuthUser, input: unknown): Promise<void> {
    const clinicId = manager.clinic!.clinicId;
    const v = parse(ruleInput, input);
    if (!isNotifyEvent(v.event)) throw ValidationError.of('event', 'رویداد ناشناخته است.');
    const e = eventOf(v.event);
    if (!v.roles.every(isRole)) throw ValidationError.of('roles', 'نقش ناشناخته است.');
    if (!isPatientChannel(v.patient_channel)) throw ValidationError.of('patient_channel', 'راه رساندن به بیمار ناشناخته است.');
    const param = e.param ? v.param ?? e.param.default : null;
    if (e.param && (param! < e.param.min || param! > e.param.max)) throw ValidationError.of('param', `${e.param.label} باید بین ${e.param.min} و ${e.param.max} باشد.`);
    const template = v.template || null;
    const unknown = template ? templateWords(template).filter((w) => !(w in e.words)) : [];
    if (unknown.length) throw ValidationError.of('template', `این کلمه‌ها در این رویداد نیستند: ${unknown.map((w) => `{${w}}`).join('، ')}`);
    const before = await notificationRule(clinicId, v.event);
    await db().transaction().execute(async (tx) => {
        if (v.reset) await tx.deleteFrom('notification_rules').where('clinic_id', '=', clinicId).where('event', '=', v.event).execute();
        else {
            const values = {
                enabled: v.enabled ? 1 : 0,
                roles: toJson(STAFF_ROLE_KEYS.filter((r) => v.roles.includes(r))),
                to_doctor: v.to_doctor ? 1 : 0,
                to_patient: e.patient && v.to_patient ? 1 : 0,
                staff_message: v.staff_message ? 1 : 0,
                patient_channel: v.patient_channel,
                param,
                urgent: v.urgent ? 1 : 0,
                template,
                updated_by: manager.id,
            };
            await tx.insertInto('notification_rules').values({ clinic_id: clinicId, event: v.event, ...values }).onDuplicateKeyUpdate(values).execute();
        }
        await audit('notifications.rule_saved', { type: 'clinic', id: clinicId }, { event: v.event, reset: v.reset, before }, tx);
    });
}

/** The staff (ids) a rule reaches. */
async function staffRecipients(conn: Conn, clinicId: number, rule: NotifyRule, doctorStaffId: number | null | undefined, named: number[]): Promise<number[]> {
    const ids = new Set<number>();
    if (named.length) {
        const rows = await conn.selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('id', 'in', named).execute();
        rows.forEach((r) => ids.add(r.id));
    }
    if (rule.roles.length) {
        const rows = await conn.selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('role', 'in', rule.roles).execute();
        rows.forEach((r) => ids.add(r.id));
    }
    if (rule.to_doctor && doctorStaffId) {
        const doctor = await conn.selectFrom('staff').select('id').where('id', '=', doctorStaffId).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
        if (doctor) ids.add(doctor.id);
    }
    return [...ids];
}

/**
 * The channel the patient is reached on: their own choice if staff recorded one, else the rule's.
 * The patient app counts only while they use it (attached, treatment not over) and the lab is
 * connected; a patient who chose the app but left it gets a message instead. Bale or SMS needs the
 * clinic's wallet. Null when the patient cannot be reached that way. Pure.
 */
export function patientChannel(p: { notify_channel: string | null; app_account_id: number | null; app_finished_at: Date | null }, ruleChannel: PatientChannel, can: { lab: boolean; wallet: boolean }): NotifyChannel | null {
    const inApp = !!p.app_account_id && !p.app_finished_at && can.lab;
    const own = p.notify_channel === 'app' || p.notify_channel === 'message' ? p.notify_channel : null;
    const choice = own ?? ruleChannel;
    if (choice !== 'message' && inApp) return 'app';
    if (choice === 'app' && !own) return null;
    return can.wallet ? 'msg' : null;
}

type NewRow = { clinic_id: number; staff_id: number | null; patient_id: number | null; recipient: string; channel: NotifyChannel; status: 'done' | 'queued'; urgent: number; not_before?: Date | null; event: string; title: string; body: string | null; url: string | null; dedupe_key: string | null };

/**
 * Tell whoever the clinic's rule names that an event happened. Result: how many rows were written
 * (0 when the clinic switched the event off). Side effects: rows in `notifications`.
 */
export async function notify(input: NotifyInput, conn: Conn = db()): Promise<number> {
    const rule = await notificationRule(input.clinicId, input.event, conn);
    if (!rule.enabled) return 0;
    const e = eventOf(input.event);
    const text = (t: string) => fillTemplate(t, input.words).slice(0, 200);
    const patientText = text(rule.template ?? e.template);
    const staffText = e.patient && e.staffTemplate ? text(e.staffTemplate) : patientText;
    const wallet = !!(await conn.selectFrom('clinics').select('core_account_id').where('id', '=', input.clinicId).executeTakeFirst())?.core_account_id;
    const base = { clinic_id: input.clinicId, event: input.event, urgent: rule.urgent ? 1 : 0, body: input.body ?? null, url: input.url ?? null, dedupe_key: input.key ?? null };
    const rows: NewRow[] = [];
    for (const staffId of await staffRecipients(conn, input.clinicId, rule, input.doctorStaffId, input.staffIds ?? [])) {
        rows.push({ ...base, staff_id: staffId, patient_id: null, recipient: `s:${staffId}`, channel: 'in_app', status: 'done', title: staffText });
        if (rule.staff_message && wallet) rows.push({ ...base, staff_id: staffId, patient_id: null, recipient: `s:${staffId}`, channel: 'msg', status: 'queued', not_before: input.notBefore ?? null, title: staffText, url: null });
    }
    if (e.patient && rule.to_patient && input.patientId) {
        const p = await conn.selectFrom('patients').select(['id', 'notify_channel', 'app_account_id', 'app_finished_at']).where('id', '=', input.patientId).where('clinic_id', '=', input.clinicId).executeTakeFirst();
        const channel = p ? patientChannel(p, rule.patient_channel, { lab: labEnabled(), wallet }) : null;
        if (p && channel) rows.push({ ...base, staff_id: null, patient_id: p.id, recipient: `p:${p.id}`, channel, status: 'queued', not_before: input.notBefore ?? null, title: patientText, body: null, url: null });
    }
    if (!rows.length) return 0;
    const r = await conn.insertInto('notifications').ignore().values(rows).executeTakeFirst();
    return Number(r.numInsertedOrUpdatedRows ?? 0);
}

/** Whether a notification with this key was written for the patient, on any channel. No side effects. */
export async function reachedPatient(conn: Conn, clinicId: number, patientId: number, key: string): Promise<boolean> {
    const r = await conn.selectFrom('notifications').select('id').where('clinic_id', '=', clinicId).where('recipient', '=', `p:${patientId}`).where('dedupe_key', '=', key).executeTakeFirst();
    return !!r;
}

/** The signed-in person's staff id in their clinic; 403 for someone who is not staff there. */
function staffOf(user: AuthUser): { clinicId: number; staffId: number } {
    if (!user.clinic?.staffId) throw new HttpError(403, 'فقط همکاران مطب اعلان دارد.');
    return { clinicId: user.clinic.clinicId, staffId: user.clinic.staffId };
}

/** The person's own «اعلان‌ها» rows: the clinic app's channel only. */
const inbox = (clinicId: number, staffId: number) => db().selectFrom('notifications').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).where('channel', '=', 'in_app');

/** The person's newest notifications. No side effects. */
export async function myNotifications(user: AuthUser): Promise<NotificationRow[]> {
    const { clinicId, staffId } = staffOf(user);
    return inbox(clinicId, staffId).select(['id', 'event', 'urgent', 'title', 'body', 'url', 'created_at', 'read_at']).orderBy('id', 'desc').limit(LIST_LIMIT).execute();
}

/** How many of a person's notifications are unread, for the menu's badge. No side effects. */
export async function unreadCount(clinicId: number, staffId: number): Promise<number> {
    const r = await inbox(clinicId, staffId).select((eb) => eb.fn.countAll<number>().as('n')).where('read_at', 'is', null).executeTakeFirst();
    return Number(r?.n ?? 0);
}

/**
 * Mark one of the person's notifications read and return where it leads. Throws HttpError 404 for
 * another person's or another clinic's. Side effects: `read_at`.
 */
export async function openNotification(user: AuthUser, id: number): Promise<string | null> {
    const { clinicId, staffId } = staffOf(user);
    const row = await inbox(clinicId, staffId).select(['id', 'url', 'read_at']).where('id', '=', id).executeTakeFirst();
    if (!row) throw new HttpError(404, 'اعلان پیدا نشد.');
    if (!row.read_at) await db().updateTable('notifications').set({ read_at: new Date() }).where('id', '=', id).execute();
    return row.url;
}

/** Mark all of the person's notifications read. Side effects: `read_at`. */
export async function markAllRead(user: AuthUser): Promise<void> {
    const { clinicId, staffId } = staffOf(user);
    await db().updateTable('notifications').set({ read_at: new Date() }).where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).where('channel', '=', 'in_app').where('read_at', 'is', null).execute();
}

/**
 * A notification to the manager themselves with one event's current wording, so they see what their
 * staff (and, for a patient event, the patient) will get. Only in the clinic app: a test never costs a
 * message. Throws ValidationError 'event'. Side effects: one row in `notifications`.
 */
export async function sendTest(manager: AuthUser, input: unknown): Promise<void> {
    const { clinicId, staffId } = staffOf(manager);
    const { event } = parse(z.object({ event: z.string() }), input);
    if (!isNotifyEvent(event)) throw ValidationError.of('event', 'رویداد ناشناخته است.');
    const rule = await notificationRule(clinicId, event);
    const e = eventOf(event);
    const sample = Object.fromEntries([...Object.keys(e.words), 'name'].map((w) => [w, '…']));
    const title = `آزمایشی: ${fillTemplate(rule.template ?? e.template, sample)}`.slice(0, 200);
    await db().insertInto('notifications').values({ clinic_id: clinicId, staff_id: staffId, recipient: `s:${staffId}`, channel: 'in_app', status: 'done', event, title, body: 'این اعلان آزمایشی است و فقط برای شما فرستاده شد.' }).execute();
}
