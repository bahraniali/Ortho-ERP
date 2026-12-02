/**
 * Tasks the clinic's own records make (decisions/0152): an item to reorder, a lot about to expire,
 * a doctor's last month to settle, a lab-bound visit whose order has not arrived. Nobody writes them
 * and nobody has to close them: when the record changes (the item is on a draft invoice, the lot is
 * used up, the month is settled, the order arrives) the task closes by itself.
 *
 * Rules:
 * - each check lists what is true now, each with a stable key; a key gets one task, ever
 *   (`source = 'data'`, `source_ref = data:<check>:<key>`), so a task a person closed early is not
 *   made again; a new episode has a new key (the day the item runs low, the lot's expiry, the month);
 * - an open data task whose key is no longer listed is closed with nobody as its closer; one still listed takes the
 *   finding's current title and text (a lab job's «نوبت بیمار فردا است» becomes «امروز» as the days pass);
 * - one thing, one task (decisions/0300): a lab-bound visit waiting only for jobs already late at the lab is the
 *   late job's task, whose title names the visit, not a second `lab_wait` task;
 * - every check is the clinic's own setting (on/off, the role it is for, its number of days), with
 *   the defaults below when it changed nothing; a check switched off makes nothing and closes nothing;
 * - the worker runs it every RUN_MINUTES: stock and settlements change by the hour, not the minute.
 * Never: order stock, settle money or move a visit; only tell someone it is time to.
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, fromJalali, jalaliLabel, JALALI_MONTHS, localDate, toJalali, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { moduleOn } from '../app/modules.js';
import { isRole } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { shoppingList } from '../inventory/shopping.js';
import { unreadyVisits } from '../lab/readiness.js';
import { jobsBack, lateJobs, ordersToSign, overdueLabInvoices } from '../labwork/labTasks.js';
import type { TaskCategory, TaskSubjectType } from './catalogue.js';
import { closeTasks, createTask } from './tasks.js';
import { plansOfStoppedTreatments, wonLeadsWithoutTreatment } from './integrityChecks.js';

/** Ten minutes: often enough for a lot used up this morning, light on the database. */
export const RUN_MINUTES = 10;

/** One thing that should be a task now. */
export interface Wanted {
    key: string;
    title: string;
    body?: string | null;
    category: TaskCategory;
    patientId?: number | null;
    subject?: { type: TaskSubjectType; id: number } | null;
    /** The one person whose work it is (the lab order's doctor, decisions/0293); else the check's role. */
    staffId?: number | null;
    link: string;
    dueOn: IsoDate;
}

/** A clinic's setting for one check, as applied. */
export interface CheckSetting {
    enabled: boolean;
    role: string | null;
    days: number | null;
}

interface Check {
    label: string;
    hint: string;
    /** The check's one number, if it has one. */
    days?: { label: string; min: number; max: number };
    defaults: CheckSetting;
    find(clinicId: number, today: IsoDate, days: number | null): Promise<Wanted[]>;
}

/**
 * The checks. Default roles are those whose work it already is in the starter roles (finance buys
 * and settles, reception talks to the patient about the visit); 30 days of expiry warning is a
 * month's use of most consumables. Decided by the development team under the owner's go 2026-11-01; to
 * review.
 */
export const CHECKS = {
    stock_reorder: {
        label: 'کمبود کالا',
        hint: 'وقتی روز سفارش کالایی از «فهرست خرید» رسیده و در هیچ پیش‌فاکتوری نیست. با رفتن به پیش‌فاکتور بسته می‌شود.',
        defaults: { enabled: true, role: 'finance', days: null },
        find: reorders,
    },
    stock_expiry: {
        label: 'نزدیک شدن انقضا',
        hint: 'وقتی بچ کالایی که هنوز در انبار است به تاریخ انقضا نزدیک می‌شود. با تمام شدن آن بچ بسته می‌شود.',
        days: { label: 'چند روز پیش از انقضا', min: 1, max: 180 },
        defaults: { enabled: true, role: 'finance', days: 30 },
        find: expiries,
    },
    earnings_settle: {
        label: 'تسویهٔ ماهانهٔ سهم پزشک',
        hint: 'بعد از پایان هر ماه شمسی، برای هر پزشکی که قانون سهم دارد و آن ماه را تسویه نکرده است.',
        defaults: { enabled: true, role: 'finance', days: null },
        find: settlements,
    },
    lab_wait: {
        label: 'دیر شدن کار لابراتوار',
        hint: 'نوبتی که به سفارش یا کار لابراتوار وابسته است در سه روز آینده است و کار هنوز نرسیده. اگر کار از روز تحویلش گذشته باشد همان کار «دیرکرد لابراتوار» این را هم می‌گوید. با رسیدن کار یا گذشتن نوبت بسته می‌شود.',
        defaults: { enabled: true, role: 'reception', days: null },
        find: labWaits,
    },
    // The lab board's tasks (decisions/0293, owner's decision 2026-11-09): the doctor signs the order, reception calls
    // a late lab and books the visit for work that came back, finance pays an overdue invoice.
    lab_sign: {
        label: 'دستور لابراتوار منتظر امضا',
        hint: 'کار لابراتوار تا امضای دستور پزشک فرستاده نمی‌شود؛ برای پزشک همان کار ساخته می‌شود. با امضای دستور بسته می‌شود.',
        defaults: { enabled: true, role: 'clinician', days: null },
        find: ordersToSign,
    },
    lab_late: {
        label: 'دیرکرد لابراتوار',
        hint: 'کاری که از روز تحویلش گذشته و هنوز از لابراتوار برنگشته: با لابراتوار تماس بگیرید. با رسیدن کار بسته می‌شود.',
        defaults: { enabled: true, role: 'reception', days: null },
        find: lateJobs,
    },
    lab_back: {
        label: 'کار رسیده از لابراتوار',
        hint: 'کاری که از لابراتوار رسیده و بیمار نوبتی ندارد: برای ویزیت تحویل یا امتحان نوبت بدهید. با گرفتن نوبت بسته می‌شود.',
        defaults: { enabled: true, role: 'reception', days: null },
        find: jobsBack,
    },
    lab_invoice_overdue: {
        label: 'صورت‌حساب لابراتوار سررسیدگذشته',
        hint: 'صورت‌حساب لابراتواری که از سررسیدش گذشته و تسویه نشده. با تسویه بسته می‌شود.',
        defaults: { enabled: true, role: 'finance', days: null },
        find: overdueLabInvoices,
    },
    // The reconciliation (decisions/0265): the modules disagree. Finance owns money, reception the leads; decided by
    // the development team under the owner's go 2026-11-08; to review. The checks of the software's own bookkeeping
    // (a ledger row missing, a process left behind) are not the clinic's work: they moved to «سلامت داده»
    // (system/dataHealth.ts, decisions/0300).
    stopped_plan: {
        label: 'اقساط درمان متوقف‌شده',
        hint: 'برنامهٔ اقساطی که درمانش متوقف شده و هنوز فعال است. با لغو یا تمام شدن برنامه بسته می‌شود.',
        defaults: { enabled: true, role: 'finance', days: null },
        find: plansOfStoppedTreatments,
    },
    won_lead_untreated: {
        label: 'متقاضی «شروع درمان» بدون درمان',
        hint: 'متقاضی‌ای که «شروع درمان» خورده ولی بیمارش درمانی ندارد.',
        defaults: { enabled: true, role: 'reception', days: null },
        find: wonLeadsWithoutTreatment,
    },
} as const satisfies Record<string, Check>;
export type CheckKey = keyof typeof CHECKS;
export const CHECK_KEYS = Object.keys(CHECKS) as CheckKey[];
const isCheckKey = (v: unknown): v is CheckKey => typeof v === 'string' && v in CHECKS;

/** Each check's setting for one clinic, its own or the default. No side effects. */
export async function checkSettings(clinicId: number, conn: Conn = db()): Promise<Record<CheckKey, CheckSetting>> {
    const rows = await conn.selectFrom('task_data_checks').selectAll().where('clinic_id', '=', clinicId).execute();
    const own = new Map(rows.map((r) => [r.check_key, r]));
    return Object.fromEntries(
        CHECK_KEYS.map((k) => {
            const r = own.get(k);
            return [k, r ? { enabled: !!r.enabled, role: r.role, days: r.days } : { ...CHECKS[k].defaults }];
        }),
    ) as Record<CheckKey, CheckSetting>;
}

const settingSchema = z.object({ enabled: z.boolean(), role: z.string().refine(isRole, 'نقش را انتخاب کنید.').nullish(), days: z.coerce.number().int().nullish() });

/**
 * Save the clinic's setting for one check. Throws 404 for an unknown check, ValidationError on a
 * wrong role or a number out of the check's bounds. Audited `task_check.updated`.
 */
export async function saveCheckSetting(user: AuthUser, key: string, input: unknown): Promise<void> {
    if (!isCheckKey(key)) throw new HttpError(404);
    const v = parse(settingSchema, input);
    const bounds: { min: number; max: number } | undefined = 'days' in CHECKS[key] ? (CHECKS[key] as { days: { min: number; max: number } }).days : undefined;
    const days = bounds ? Math.min(bounds.max, Math.max(bounds.min, v.days ?? CHECKS[key].defaults.days ?? bounds.min)) : null;
    const row = { enabled: v.enabled ? 1 : 0, role: v.role ?? null, days, updated_by: user.id };
    await db().insertInto('task_data_checks').values({ clinic_id: user.clinic!.clinicId, check_key: key, ...row }).onDuplicateKeyUpdate(row).execute();
    await audit('task_check.updated', { type: 'clinic', id: user.clinic!.clinicId }, { check: key, ...row });
}

/**
 * Worker step: every RUN_MINUTES (or when `force`), each active clinic's checks. Returns how many
 * tasks were made or closed. Safe to repeat.
 */
export async function runDataTasks(now = new Date(), opts: { force?: boolean } = {}): Promise<number> {
    if (!opts.force && now.getMinutes() % RUN_MINUTES !== 0) return 0;
    const today = localDate(now);
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let changed = 0;
    for (const { id } of clinics) {
        const settings = await checkSettings(id);
        for (const key of CHECK_KEYS) if (settings[key].enabled) changed += await syncCheck(id, key, settings[key], today);
    }
    return changed;
}

/**
 * One check's tasks for findings known now, before the check's next run: a change that is sure to be a finding (a
 * stopped treatment with its plan still running, decisions/0270) raises it at once instead of up to RUN_MINUTES
 * later. Same task, same reference and role as the run would make, so the run then keeps or closes it as usual; a
 * check the clinic switched off makes nothing. Result: how many tasks were made. Writes in the caller's connection.
 */
export async function raiseFindings(conn: Conn, clinicId: number, key: CheckKey, wanted: Wanted[]): Promise<number> {
    const setting = (await checkSettings(clinicId))[key];
    if (!setting.enabled) return 0;
    for (const w of wanted) await createTask({ clinicId, kind: w.patientId ? 'front' : 'back', category: w.category, title: w.title, body: w.body ?? null, patientId: w.patientId ?? null, subject: w.subject ?? null, staffId: w.staffId ?? null, role: setting.role, dueAt: zonedInstant(w.dueOn, 20 * 60), source: 'data', sourceRef: `data:${key}:${w.key}`, link: w.link }, conn);
    return wanted.length;
}

/** Make the missing tasks of one check and close those whose reason is gone. */
async function syncCheck(clinicId: number, key: CheckKey, setting: CheckSetting, today: IsoDate): Promise<number> {
    const prefix = `data:${key}:`;
    const wanted = await CHECKS[key].find(clinicId, today, setting.days);
    const refs = new Set(wanted.map((w) => prefix + w.key));
    const known = await db().selectFrom('tasks').select(['id', 'source_ref', 'status', 'title', 'body']).where('clinic_id', '=', clinicId).where('source', '=', 'data').where('source_ref', 'like', `${prefix}%`).execute();
    const seen = new Map(known.map((k) => [k.source_ref, k]));
    let changed = 0;
    for (const w of wanted) {
        const had = seen.get(prefix + w.key);
        if (had) {
            if (had.status === 'open' && (had.title !== w.title || had.body !== (w.body ?? null))) await db().updateTable('tasks').set({ title: w.title.slice(0, 200), body: w.body ?? null }).where('id', '=', had.id).execute();
            continue;
        }
        await createTask({ clinicId, kind: w.patientId ? 'front' : 'back', category: w.category, title: w.title, body: w.body ?? null, patientId: w.patientId ?? null, subject: w.subject ?? null, staffId: w.staffId ?? null, role: setting.role, dueAt: zonedInstant(w.dueOn, 20 * 60), source: 'data', sourceRef: prefix + w.key, link: w.link });
        changed++;
    }
    for (const k of known) if (k.status === 'open' && k.source_ref && !refs.has(k.source_ref)) changed += await closeTasks(db(), { clinicId, sourceRef: k.source_ref, doneBy: null });
    return changed;
}

/** Items whose order-by day has come and that are on no draft invoice (inventory/shopping.ts). */
async function reorders(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const out: Wanted[] = [];
    for (const group of await shoppingList(clinicId)) {
        for (const l of group.lines) {
            if (l.in_draft || l.order_by > today) continue;
            out.push({
                key: `${l.item.id}:${l.low_on}`,
                title: `سفارش ${l.item.name}`,
                body: `موجودی از ${jalaliLabel(l.low_on)} کم می‌آید${group.supplier ? `؛ تأمین‌کننده: ${group.supplier.name}` : ''}.`,
                category: 'stock',
                subject: { type: 'item', id: l.item.id },
                link: '/inventory/shopping',
                dueOn: l.order_by < today ? today : l.order_by,
            });
        }
    }
    return out;
}

/** Lots still in stock that expire within `days` (or already have). */
async function expiries(clinicId: number, today: IsoDate, days: number | null): Promise<Wanted[]> {
    const rows = await db()
        .selectFrom('stock_moves as m')
        .innerJoin('inventory_items as i', 'i.id', 'm.item_id')
        .select((e) => ['m.item_id', 'i.name', 'm.lot', 'm.expires_on', e.fn.sum<number>('m.qty').as('qty')])
        .where('m.clinic_id', '=', clinicId)
        .where('m.expires_on', 'is not', null)
        .where('m.expires_on', '<=', addDays(today, days ?? 30))
        .groupBy(['m.item_id', 'i.name', 'm.lot', 'm.expires_on'])
        .having((e) => e.fn.sum('m.qty'), '>', 0)
        .execute();
    return rows.map((r) => {
        const on = String(r.expires_on).slice(0, 10);
        return {
            key: `${r.item_id}:${r.lot ?? '-'}:${on}`,
            title: on < today ? `${r.name} منقضی شده است` : `انقضای ${r.name}`,
            body: `${r.lot ? `بچ ${r.lot}، ` : ''}انقضا ${jalaliLabel(on)}. مصرفش را جلو بیندازید یا مرجوع کنید.`,
            category: 'stock',
            subject: { type: 'item', id: r.item_id },
            link: `/inventory/items/${r.item_id}`,
            dueOn: on < today ? today : on,
        };
    });
}

/** Doctors with an earning rule who have not settled the last finished Jalali month. */
async function settlements(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const j = toJalali(today);
    const monthStart = fromJalali(j.jy, j.jm, 1);
    const lastMonthEnd = addDays(monthStart, -1);
    const last = toJalali(lastMonthEnd);
    const doctors = await db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select((e) => ['s.id', 'u.name', e.selectFrom('earning_settlements as x').select((f) => f.fn.max('x.period_to').as('to')).whereRef('x.staff_id', '=', 's.id').whereRef('x.clinic_id', '=', 's.clinic_id').as('settled_to')])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_active', '=', 1)
        .where('s.is_clinician', '=', 1)
        .where((e) => e.exists(e.selectFrom('earning_rules as r').select('r.id').whereRef('r.staff_id', '=', 's.id').whereRef('r.clinic_id', '=', 's.clinic_id').where('r.basis', '!=', 'none')))
        .execute();
    const month = `${JALALI_MONTHS[last.jm - 1]} ${last.jy}`;
    return doctors
        .filter((d) => !d.settled_to || String(d.settled_to).slice(0, 10) < lastMonthEnd)
        .map((d) => ({ key: `${d.id}:${last.jy}-${last.jm}`, title: `تسویهٔ سهم ${d.name} برای ${month}`, category: 'finance' as const, subject: { type: 'staff' as const, id: d.id }, link: '/earnings', dueOn: addDays(monthStart, 4) }));
}

/**
 * Lab-bound visits in the next days whose order has not arrived (lab/readiness.ts), except a visit that waits
 * only for jobs already late at the lab: `lab_late`'s task for that job names the visit (decisions/0300).
 */
async function labWaits(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    // Dental lab jobs count in every clinic; ORTHO Lab's orders only where its module is on (decisions/0293).
    const visits = await unreadyVisits(clinicId, today, db(), await moduleOn(clinicId, 'lab'));
    const late = (j: { status: string; due_on: string | null }) => j.status === 'sent' && !!j.due_on && j.due_on < today;
    return visits.filter((v) => v.waiting.length || !v.jobs.every(late)).map((v) => ({
        key: String(v.id),
        title: `کار لابراتوار ${v.first_name} ${v.last_name} نرسیده`,
        body: `نوبت ${v.type} در ${jalaliLabel(String(v.day).slice(0, 10))}. با لابراتوار تماس بگیرید یا نوبت را جابه‌جا کنید.`,
        category: 'lab',
        patientId: v.patient_id,
        link: `/patients/${v.patient_id}`,
        dueOn: today,
    }));
}
