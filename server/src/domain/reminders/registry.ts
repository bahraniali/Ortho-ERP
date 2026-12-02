/**
 * «یادآورها و کارهای خودکار» (decisions/0300, owner's go 2026-11-09): every reminder and automatic task of the
 * clinic on one page, each as one row «وقتی … برای … (کار یا پیام)» with one switch and, where it has one, one
 * role. Until now they were spread over five screens: «اعلان‌ها» in settings, the data checks and repeated work in
 * «کارهای تکراری», the rules in «فرایندها», and the no-show, survey and lab-message choices in «قوانین مطب».
 *
 * The page is a registry of sources: each source lists its rows from where they already live and saves a row's
 * switch and role back there through that place's own function, so every rule keeps one home and one audit trail.
 * A new kind of automation joins by adding a source to `REMINDER_SOURCES` (the treatments' conditions did, decisions/0297).
 *
 * Rules:
 * - a source is listed only for whoever may change it on its own page (its permission); saving checks it again;
 * - the switch and the role are all this page changes; the rest (texts, channels, days, a rule's sentence) stays on
 *   the source's own page, which each row links to;
 * - a row whose role is not one role (a notification to several roles, the patient, a repeated task's person)
 *   shows its recipients but offers no role to pick.
 * Never: store anything of its own, or change another clinic's settings.
 */
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { MESSAGE_RECIPES, recipeByCode } from '../automation/recipes.js';
import { createRule, readDefinition, setRuleActive, taskRoles, updateRule, type RuleAction } from '../automation/rules.js';
import { db } from '../../db/index.js';
import { isRole, ROLES, type Permission } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { NOTIFY_EVENTS, type NotifyEventKey } from '../notifications/events.js';
import { notificationRules, saveNotificationRule } from '../notifications/notify.js';
import { policy, setPolicy } from '../policies/policies.js';
import { EVENT_TASKS, EVENT_TASK_KEYS, eventTaskSettings, saveEventTaskSetting } from '../tasks/eventTasks.js';
import { CHECKS, CHECK_KEYS, checkSettings, saveCheckSetting } from '../tasks/fromData.js';
import { FREQUENCIES } from '../tasks/schedule.js';
import { listSeries, setSeriesActive } from '../tasks/series.js';
import { CONDITION_KIND_KEYS, CONDITION_KINDS } from '../services/conditions.js';
import { conditionTaskSettings, saveConditionTaskSetting } from '../services/conditionTasks.js';

/** What a row makes: a task someone closes, or a message (to staff or the patient). */
export type ReminderOutput = 'task' | 'message';

/** One row of the page. */
export interface ReminderRow {
    /** `<source>:<id>`, what the page sends back to save the row. */
    key: string;
    /** The area it belongs to, for grouping: «متقاضیان», «بیماران»… */
    area: string;
    /** Its name, as its source page calls it. */
    title: string;
    /** «وقتی …»: the event, in the clinic's words. */
    when: string;
    /** «برای …»: who gets it. */
    to: string;
    does: ReminderOutput;
    enabled: boolean;
    /** The one role it is for, when it has exactly one that may be picked here; else null. */
    role: string | null;
    roleEditable: boolean;
    /** Where the rest of it is set: its source page; null when the switch and role are all it has. */
    edit: { route: string; label: string } | null;
}

/** The switch and the role a person saves for one row. */
export interface ReminderChange {
    enabled: boolean;
    role: string | null;
}

/** A place where reminders live. */
export interface ReminderSource {
    key: string;
    /** Who may change these rows (the permission of the source's own page). */
    permission: Permission;
    rows(user: AuthUser): Promise<ReminderRow[]>;
    /** Save one row's switch and role through the source's own function. Throws 404 for an unknown id. */
    save(user: AuthUser, id: string, change: ReminderChange): Promise<void>;
}

const roleLabel = (r: string | null | undefined): string => (r && isRole(r) ? ROLES[r].label : 'همه');

/** The automatic tasks that were notifications: lead follow-up, lost patient, unhappy survey (tasks/eventTasks.ts). */
const EVENT_WHEN: Record<(typeof EVENT_TASK_KEYS)[number], { when: string; area: string }> = {
    lead_follow: { when: 'روز پیگیری متقاضی برسد', area: 'متقاضیان' },
    patient_lost: { when: 'بیمار در حال درمان «گم‌شده» شود (روزها در «قوانین مطب»)', area: 'بیماران' },
    survey_low: { when: 'بیمار در نظرسنجی ۳ از ۵ یا کمتر بدهد', area: 'بیماران' },
};

const eventTasks: ReminderSource = {
    key: 'event',
    permission: 'tasks.manage',
    async rows(user) {
        const settings = await eventTaskSettings(user.clinic!.clinicId);
        return EVENT_TASK_KEYS.map((k) => ({
            key: `event:${k}`,
            area: EVENT_WHEN[k].area,
            title: EVENT_TASKS[k].label,
            when: EVENT_WHEN[k].when,
            to: k === 'lead_follow' ? `مسئول پیگیری متقاضی، وگرنه ${roleLabel(settings[k].role)}` : roleLabel(settings[k].role),
            does: 'task' as const,
            enabled: settings[k].enabled,
            role: settings[k].role,
            roleEditable: true,
            // The lost patient's days are a clinic rule; the other two have nothing more to set.
            edit: k === 'patient_lost' ? { route: 'settings.policies', label: 'روزهای «گم‌شده»' } : null,
        }));
    },
    save: (user, id, c) => saveEventTaskSetting(user, id, c),
};

/** The area of each data check (tasks/fromData.ts), for grouping. */
const CHECK_AREAS: Record<string, string> = {
    stock_reorder: 'انبار و مالی',
    stock_expiry: 'انبار و مالی',
    earnings_settle: 'انبار و مالی',
    lab_wait: 'لابراتوار',
    lab_sign: 'لابراتوار',
    lab_late: 'لابراتوار',
    lab_back: 'لابراتوار',
    lab_invoice_overdue: 'لابراتوار',
    stopped_plan: 'انبار و مالی',
    won_lead_untreated: 'متقاضیان',
};

const dataChecks: ReminderSource = {
    key: 'check',
    permission: 'tasks.manage',
    async rows(user) {
        const settings = await checkSettings(user.clinic!.clinicId);
        return CHECK_KEYS.map((k) => ({
            key: `check:${k}`,
            area: CHECK_AREAS[k] ?? 'سایر',
            title: CHECKS[k].label,
            when: CHECKS[k].hint,
            to: roleLabel(settings[k].role),
            does: 'task' as const,
            enabled: settings[k].enabled,
            role: settings[k].role,
            roleEditable: true,
            edit: { route: 'tasks.recurring', label: 'کارهای تکراری' },
        }));
    },
    async save(user, id, c) {
        const current = (await checkSettings(user.clinic!.clinicId))[id as keyof typeof CHECKS];
        if (!current) throw new HttpError(404);
        await saveCheckSetting(user, id, { enabled: c.enabled, role: c.role, days: current.days });
    },
};

/** Who a notification reaches, in words. */
function notifyTo(r: { roles: string[]; to_doctor: boolean; to_patient: boolean }): string {
    const who = [...(r.to_patient ? ['بیمار'] : []), ...r.roles.map(roleLabel), ...(r.to_doctor ? ['پزشکِ همان مورد'] : [])];
    return who.length ? who.join('، ') : 'هیچ‌کس';
}

/** The area of a notification event, from its key's first word. */
const NOTIFY_AREAS: Record<string, string> = { completion: 'پرونده', installment: 'انبار و مالی', payment: 'انبار و مالی', appointment: 'نوبت', session: 'پرونده', letter: 'پرونده', stock: 'انبار و مالی', process: 'بیماران', intake: 'بیماران', patient: 'بیماران', retention: 'بیماران', lab: 'لابراتوار', survey: 'بیماران', task: 'کارها', offer: 'بیماران' };

const notifications: ReminderSource = {
    key: 'notify',
    permission: 'settings.manage',
    async rows(user) {
        const rules = await notificationRules(user.clinic!.clinicId);
        return rules.map((r) => {
            const e = NOTIFY_EVENTS[r.event];
            const single = !e.patient && r.roles.length <= 1;
            return {
                key: `notify:${r.event}`,
                area: NOTIFY_AREAS[r.event.split('.')[0]] ?? 'سایر',
                title: e.label,
                when: e.hint,
                to: notifyTo(r),
                does: 'message' as const,
                enabled: r.enabled,
                role: single ? (r.roles[0] ?? null) : null,
                roleEditable: single,
                edit: { route: 'settings.notifications', label: 'متن و راه رساندن' },
            };
        });
    },
    async save(user, id, c) {
        const rule = (await notificationRules(user.clinic!.clinicId)).find((r) => r.event === id);
        if (!rule) throw new HttpError(404);
        const single = !NOTIFY_EVENTS[id as NotifyEventKey].patient && rule.roles.length <= 1;
        const roles = single && c.role ? [c.role] : rule.roles;
        await saveNotificationRule(user, { ...rule, enabled: c.enabled, roles });
    },
};

/** The message recipes' codes: their rules are rows of `leadMessages`, not of `rules`. */
const MESSAGE_RECIPE_CODES = new Set(MESSAGE_RECIPES.map((r) => r.code));

const rules: ReminderSource = {
    key: 'rule',
    permission: 'processes.manage',
    async rows(user) {
        const rows = await db().selectFrom('automation_rules').select(['id', 'name', 'is_active', 'definition', 'recipe']).where('clinic_id', '=', user.clinic!.clinicId).orderBy('id').execute();
        return rows.flatMap((r) => {
            const def = readDefinition(r.definition);
            if (!def || (r.recipe && MESSAGE_RECIPE_CODES.has(r.recipe))) return [];
            const roles = taskRoles(def.actions);
            const single = roles.length === 1;
            // A rule that only sends messages (decisions/0302) reaches the enquirer or the patient, not a role.
            const messagesOnly = !roles.length;
            return [{
                key: `rule:${r.id}`,
                area: 'قانون‌های مطب',
                title: r.name,
                when: 'قانونی که مطب خودش ساخته است',
                to: messagesOnly ? 'متقاضی یا بیمار' : roles.map(roleLabel).join('، '),
                does: messagesOnly ? ('message' as const) : ('task' as const),
                enabled: !!r.is_active,
                role: single ? roles[0] : null,
                roleEditable: single,
                edit: { route: 'automation.index', label: 'جملهٔ قانون' },
            }];
        });
    },
    async save(user, id, c) {
        const r = await db().selectFrom('automation_rules').select(['id', 'name', 'definition']).where('id', '=', Number(id)).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
        const def = r && readDefinition(r.definition);
        if (!r || !def) throw new HttpError(404);
        const roles = new Set<string>(taskRoles(def.actions));
        // A rule names staff roles only (automation/rules.ts); the temporary support role is never one.
        const role = c.role && c.role !== 'support' ? (c.role as TaskRole) : null;
        const withRole = (a: RuleAction): RuleAction => (a.type === 'create_task' ? { ...a, role: role! } : a);
        if (role && roles.size === 1 && !roles.has(role)) await updateRule(user, r.id, { name: r.name, definition: { ...def, actions: def.actions.map(withRole) } });
        await setRuleActive(user, r.id, c.enabled);
    },
};

const series: ReminderSource = {
    key: 'series',
    permission: 'tasks.manage',
    async rows(user) {
        return (await listSeries(user.clinic!.clinicId)).map((s) => ({
            key: `series:${s.id}`,
            area: 'کارهای تکراری',
            title: s.title,
            when: `کار ${FREQUENCIES[s.frequency as keyof typeof FREQUENCIES] ?? s.frequency}`,
            to: s.assignee_role ? roleLabel(s.assignee_role) : 'یک همکار',
            does: 'task' as const,
            enabled: !!s.is_active,
            role: s.assignee_role,
            roleEditable: false,
            edit: { route: 'tasks.recurring', label: 'کارهای تکراری' },
        }));
    },
    save: (user, id, c) => setSeriesActive(user, Number(id), c.enabled),
};

/** The role a rule's task names. */
type TaskRole = Extract<RuleAction, { type: 'create_task' }>['role'];

/** Where each message recipe is: «وقتی …» in the page's words. */
const MESSAGE_WHEN: Record<string, string> = {
    lead_welcome_message: 'متقاضی تازه ثبت شود',
    lead_return_message: 'روز برگشت «درمان در آینده» برسد',
    lead_win_back_message: 'چند روز از انصراف متقاضی بگذرد و برنگشته باشد',
};

/**
 * Messages to the enquirer (decisions/0302): one row per message recipe, whether or not the clinic added it yet.
 * Switching one on adds the recipe's rule (or switches the one there on); off switches it off. The wording and days
 * stay on the rules page, where the rule is an ordinary rule.
 */
const leadMessages: ReminderSource = {
    key: 'lead_message',
    permission: 'processes.manage',
    async rows(user) {
        const own = await db().selectFrom('automation_rules').select(['recipe', 'is_active']).where('clinic_id', '=', user.clinic!.clinicId).where('recipe', 'in', [...MESSAGE_RECIPE_CODES]).execute();
        return MESSAGE_RECIPES.map((r) => ({
            key: `lead_message:${r.code}`,
            area: 'متقاضیان',
            title: r.name,
            when: MESSAGE_WHEN[r.code] ?? r.name,
            to: 'متقاضی',
            does: 'message' as const,
            enabled: own.some((x) => x.recipe === r.code && x.is_active),
            role: null,
            roleEditable: false,
            edit: { route: 'automation.index', label: 'متن و روزها' },
        }));
    },
    async save(user, code, c) {
        const recipe = MESSAGE_RECIPE_CODES.has(code) ? recipeByCode(code) : undefined;
        if (!recipe) throw new HttpError(404);
        const rule = await db().selectFrom('automation_rules').select('id').where('clinic_id', '=', user.clinic!.clinicId).where('recipe', '=', code).orderBy('id').executeTakeFirst();
        if (rule) return setRuleActive(user, rule.id, c.enabled);
        if (c.enabled) await createRule(user, { name: recipe.name, definition: recipe.definition }, code);
    },
};

/** The clinic's policies that are reminders (registry.ts of policies), as switches; their other values stay. */
const policies: ReminderSource = {
    key: 'policy',
    permission: 'settings.manage',
    async rows(user) {
        const clinicId = user.clinic!.clinicId;
        const [noShow, survey, labSms] = await Promise.all([policy(clinicId, 'no_show.action'), policy(clinicId, 'survey.after'), policy(clinicId, 'labwork.ready_sms')]);
        const edit = { route: 'settings.policies', label: 'قوانین مطب' };
        return [
            { key: 'policy:no_show', area: 'نوبت', title: 'پیگیری عدم حضور', when: 'برای نوبتی «عدم حضور» ثبت شود', to: roleLabel('reception'), does: 'task' as const, enabled: noShow.action === 'task', role: 'reception', roleEditable: false, edit },
            { key: 'policy:survey', area: 'بیماران', title: 'نظرسنجی پس از ویزیت', when: 'ویزیت بیمار انجام شود (نظرسنجی، حداکثر هر چند روز یک بار)', to: 'بیمار', does: 'message' as const, enabled: survey.mode === 'on', role: null, roleEditable: false, edit },
            { key: 'policy:lab_sms', area: 'لابراتوار', title: 'پیام رسیدن کار لابراتوار', when: 'کار لابراتوار بیمار به مطب برسد', to: 'بیمار', does: 'message' as const, enabled: labSms !== 'off', role: null, roleEditable: false, edit },
        ];
    },
    async save(user, id, c) {
        const clinicId = user.clinic!.clinicId;
        if (id === 'no_show') return setPolicy(clinicId, 'clinic', 0, 'no_show.action', { ...(await policy(clinicId, 'no_show.action')), action: c.enabled ? 'task' : 'record' }, user.id);
        if (id === 'survey') return setPolicy(clinicId, 'clinic', 0, 'survey.after', { ...(await policy(clinicId, 'survey.after')), mode: c.enabled ? 'on' : 'off' }, user.id);
        if (id === 'lab_sms') return setPolicy(clinicId, 'clinic', 0, 'labwork.ready_sms', c.enabled ? 'auto' : 'off', user.id);
        throw new HttpError(404);
    },
};

/**
 * The treatments' conditions (decisions/0297): an unmet condition before a visit is one task per kind for its role,
 * closed when the condition is met (services/conditionTasks.ts). Which conditions a treatment has is set on
 * «شرط‌های پیش‌فرض درمان» and on each treatment's page; here only the task's switch and role.
 */
const conditions: ReminderSource = {
    key: 'condition',
    permission: 'tasks.manage',
    async rows(user) {
        const settings = await conditionTaskSettings(user.clinic!.clinicId);
        return CONDITION_KIND_KEYS.map((k) => ({
            key: `condition:${k}`,
            area: 'شرط‌های درمان',
            title: `شرط «${k === 'document' ? 'مدرک لازم' : CONDITION_KINDS[k].label}»`,
            when: `${CONDITION_KINDS[k].hint}، پیش از جلسه‌ای که این شرط را دارد`,
            to: roleLabel(settings[k].role),
            does: 'task' as const,
            enabled: settings[k].enabled,
            role: settings[k].role,
            roleEditable: true,
            edit: { route: 'settings.treatment_conditions', label: 'شرط‌های پیش‌فرض درمان' },
        }));
    },
    save: (user, id, c) => saveConditionTaskSetting(user, id, c),
};

/** Every source, in the page's order; the treatments' conditions (decisions/0297) come after the event tasks. */
export const REMINDER_SOURCES: ReminderSource[] = [eventTasks, conditions, dataChecks, leadMessages, rules, series, policies, notifications];

/** The rows this person may change, source by source. No side effects. */
export async function reminderRows(user: AuthUser): Promise<ReminderRow[]> {
    const lists = await Promise.all(REMINDER_SOURCES.filter((s) => user.can(s.permission)).map((s) => s.rows(user)));
    return lists.flat();
}

const changeSchema = z.object({ key: z.string().max(80), enabled: z.boolean(), role: z.string().refine(isRole, 'نقش را انتخاب کنید.').nullish().transform((v) => v ?? null) });

/**
 * Save one row's switch and role through its source. Throws 404 for an unknown row, 403 without the source's
 * permission, ValidationError on a wrong role. Side effects: whatever the source's own save does (each audited).
 */
export async function saveReminder(user: AuthUser, input: unknown): Promise<void> {
    const v = parse(changeSchema, input);
    const [sourceKey, ...rest] = v.key.split(':');
    const id = rest.join(':');
    const source = REMINDER_SOURCES.find((s) => s.key === sourceKey);
    if (!source || !id) throw new HttpError(404);
    if (!user.can(source.permission)) throw new HttpError(403);
    if (v.role && !isRole(v.role)) throw ValidationError.of('role', 'نقش را انتخاب کنید.');
    await source.save(user, id, { enabled: v.enabled, role: v.role });
}
