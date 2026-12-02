/**
 * «صندوق استثناها» (phase 5.3, decisions/0084): the one queue the desk works from, holding only what
 * the automation could not finish by itself: visits nobody confirmed, payments waiting for a person,
 * receipts and scans not yet filed, freed slots nobody took, overdue tasks and messages that did not
 * reach the patient. Each source says how many, shows the first few and links to the screen that
 * handles it; urgent sources come first.
 *
 * Rules (automation report 2026-10-24, wave 1 «صندوق کار امروز»; owner's go 2026-10-31): a source is
 * shown only to whoever holds its permission and only when it has something in it; an item leaves the
 * queue when it is handled on its own screen, so nothing is stored here.
 * Never: change a record (reading only), or show another clinic's items.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import type { AuthUser } from '../identity/users.js';
import type { Permission } from '../identity/roles.js';
import { pendingCount } from '../patients/inbox.js';
import { waitingReceiptPatients } from '../payments/receipts.js';
import { openTasks } from '../tasks/tasks.js';

/** One source of the queue, as the page shows it. */
export interface ExceptionSource {
    key: string;
    label: string;
    count: number;
    /** urgent: it costs a visit or money today if left; normal otherwise. */
    urgency: 'urgent' | 'normal';
    /** The route that handles it, with its query, for `route(name, params)`. */
    route: { name: string; params?: Record<string, string | number> };
    action: string;
    /** The first few items, in words. */
    items: string[];
}

/** How many items of a source the queue spells out. */
const SAMPLE = 3;
/** How far ahead an unconfirmed visit is the desk's to chase (decided by the development team under the owner's go 2026-10-31; to review). */
const CONFIRM_AHEAD_DAYS = 2;
/** How far back a message that did not reach a patient is still worth a call. */
const NOTICE_DAYS = 7;

const nameOf = (r: { first_name: string | null; last_name: string | null }) => `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim();
const fa = (n: number) => n.toLocaleString('fa-IR');
const clock = (d: Date) => d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });

type Finder = (user: AuthUser, today: IsoDate) => Promise<ExceptionSource | null>;

/** A source built from rows, or null when there is nothing in it. */
const source = (s: Omit<ExceptionSource, 'items' | 'count'>, count: number, items: string[]): ExceptionSource | null => (count ? { ...s, count, items: items.slice(0, SAMPLE) } : null);

/** Confirmed visits of the next days the patient has not confirmed. */
const unconfirmedVisits: Finder = async (user, today) => {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .select(['a.day', 'a.starts_at', 'p.first_name', 'p.last_name'])
        .where('a.clinic_id', '=', user.clinic!.clinicId)
        .where('a.status', '=', 'confirmed')
        .where('a.patient_confirmed_at', 'is', null)
        .where('a.day', '>', today)
        .where('a.day', '<=', addDays(today, CONFIRM_AHEAD_DAYS))
        .orderBy('a.starts_at')
        .execute();
    const tomorrow = rows.some((r) => r.day === addDays(today, 1));
    return source({ key: 'unconfirmed', label: 'نوبت‌های تأییدنشده', urgency: tomorrow ? 'urgent' : 'normal', route: { name: 'calendar', params: { day: addDays(today, 1) } }, action: 'تماس و تأیید' }, rows.length, rows.map((r) => `${nameOf(r)} · ${r.day === addDays(today, 1) ? 'فردا' : 'پس‌فردا'} ${clock(r.starts_at)}`));
};

/** Visits held for a payment that has not come. */
const awaitingPayment: Finder = async (user) => {
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .select(['a.starts_at', 'a.payment_due_at', 'p.first_name', 'p.last_name'])
        .where('a.clinic_id', '=', user.clinic!.clinicId)
        .where('a.status', '=', 'pending_payment')
        .orderBy('a.payment_due_at')
        .execute();
    const soon = rows.some((r) => r.payment_due_at && r.payment_due_at.getTime() - Date.now() < 86_400_000);
    return source({ key: 'awaiting_payment', label: 'نوبت در انتظار پرداخت', urgency: soon ? 'urgent' : 'normal', route: { name: 'calendar' }, action: 'پیگیری پرداخت' }, rows.length, rows.map((r) => `${nameOf(r)} · نوبت ${r.starts_at.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}`));
};

/** Card transfers the patient reported, waiting for finance's check. */
const cardTransfers: Finder = async (user) => {
    const rows = await db()
        .selectFrom('payments as pay')
        .innerJoin('patients as p', 'p.id', 'pay.patient_id')
        .select(['pay.amount', 'p.first_name', 'p.last_name'])
        .where('pay.clinic_id', '=', user.clinic!.clinicId)
        .where('pay.status', '=', 'submitted')
        .orderBy('pay.id')
        .execute();
    return source({ key: 'card_review', label: 'کارت‌به‌کارت در انتظار تأیید', urgency: 'urgent', route: { name: 'payments.index' }, action: 'بررسی واریز' }, rows.length, rows.map((r) => `${nameOf(r)} · ${fa(r.amount)} ریال`));
};

/** Receipt pictures not yet turned into payments (decisions/0075). */
const receipts: Finder = async (user) => {
    const names = await waitingReceiptPatients(user.clinic!.clinicId);
    return source({ key: 'receipts', label: 'رسیدهای ثبت‌نشده', urgency: 'normal', route: { name: 'payments.index' }, action: 'ثبت دریافت' }, names.length, names);
};

/** Scans and ZIPs waiting in the unfiled inbox (decisions/0069). */
const unfiled: Finder = async (user) => {
    const n = await pendingCount(user.clinic!.clinicId);
    return source({ key: 'unfiled', label: 'مدارک بی‌پرونده', urgency: 'normal', route: { name: 'documents.inbox' }, action: 'ثبت در پرونده' }, n, []);
};

/** Freed slots of the next days that the waitlist did not fill and no offer is out for. */
const unfilledOpenings: Finder = async (user, today) => {
    const rows = await db()
        .selectFrom('waitlist_openings as o')
        .innerJoin('appointments as a', 'a.id', 'o.appointment_id')
        .leftJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select(['a.starts_at', 't.name as type'])
        .where('o.clinic_id', '=', user.clinic!.clinicId)
        .where('o.status', '=', 'open')
        .where('a.starts_at', '>', new Date())
        .where('a.starts_at', '<', zonedInstant(addDays(today, CONFIRM_AHEAD_DAYS + 1), 0))
        .where(({ not, exists, selectFrom }) => not(exists(selectFrom('waitlist_offers as x').select('x.id').whereRef('x.opening_id', '=', 'o.appointment_id').where('x.status', '=', 'open'))))
        .orderBy('a.starts_at')
        .execute();
    return source({ key: 'openings', label: 'نوبت آزادشده بدون جایگزین', urgency: 'normal', route: { name: 'waitlist' }, action: 'پرکردن نوبت' }, rows.length, rows.map((r) => `${r.type ?? 'نوبت'} · ${r.starts_at.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })} ${clock(r.starts_at)}`));
};

/** This person's open tasks already past their due time. */
const overdueTasks: Finder = async (user) => {
    const rows = (await openTasks(user, 200)).filter((t) => t.due_at && t.due_at.getTime() < Date.now());
    return source({ key: 'tasks', label: 'کارهای سررسیدگذشته', urgency: 'normal', route: { name: 'tasks.index' }, action: 'انجام کارها' }, rows.length, rows.map((t) => (t.first_name ? `${t.title} · ${nameOf(t)}` : t.title)));
};

/** Visit messages that did not reach the patient in the last days: the desk calls instead. */
const failedNotices: Finder = async (user, today) => {
    const rows = await db()
        .selectFrom('patient_notices as n')
        .innerJoin('patients as p', 'p.id', 'n.patient_id')
        .select(['n.status', 'n.error', 'p.first_name', 'p.last_name'])
        .where('n.clinic_id', '=', user.clinic!.clinicId)
        .where('n.status', 'in', ['failed', 'skipped'])
        .where('n.created_at', '>=', zonedInstant(addDays(today, -NOTICE_DAYS), 0))
        .orderBy('n.id', 'desc')
        .execute();
    return source({ key: 'notices', label: 'پیام‌های نرسیده به بیمار', urgency: 'normal', route: { name: 'calendar' }, action: 'تماس تلفنی' }, rows.length, rows.map((r) => `${nameOf(r)} · ${r.status === 'skipped' ? 'شمارهٔ همراه ندارد' : 'ارسال نشد'}`));
};

/**
 * Each source with the permission that sees it, in the order the page lists equals. `list`: a list by nature
 * (one record per item, worked on its own page), counted in «کارهای من» instead of becoming tasks (decisions/0272).
 */
const SOURCES: Array<{ permission: Permission; find: Finder; list?: true }> = [
    { permission: 'payments.review', find: cardTransfers },
    { permission: 'appointments.manage', find: unconfirmedVisits },
    { permission: 'appointments.manage', find: awaitingPayment },
    { permission: 'appointments.manage', find: unfilledOpenings },
    { permission: 'appointments.manage', find: failedNotices, list: true },
    { permission: 'payments.record', find: receipts, list: true },
    { permission: 'patients.manage', find: unfiled, list: true },
    { permission: 'tasks.view', find: overdueTasks },
];

/**
 * This person's exception queue: the sources their permissions open that have something in them,
 * urgent ones first, then by size. No side effects.
 */
export async function exceptionQueue(user: AuthUser, today: IsoDate = localDate()): Promise<ExceptionSource[]> {
    const found = await Promise.all(SOURCES.filter((s) => user.can(s.permission)).map((s) => s.find(user, today)));
    return found.filter((s): s is ExceptionSource => !!s).sort((a, b) => (a.urgency === b.urgency ? b.count - a.count : a.urgency === 'urgent' ? -1 : 1));
}

/**
 * How many items wait in this person's «صندوق استثناها» that «کارهای من» does not already show: the sources that
 * are not lists by nature (those have their own counters) and not the overdue tasks (they are the inbox's own
 * rows). The inbox's counter for the queue (decisions/0300). No side effects.
 */
export async function exceptionCount(user: AuthUser, today: IsoDate = localDate()): Promise<number> {
    const found = await Promise.all(SOURCES.filter((s) => !s.list && s.find !== overdueTasks && user.can(s.permission)).map((s) => s.find(user, today)));
    return found.reduce((n, s) => n + (s?.count ?? 0), 0);
}

/** One list-like source as «کارهای من» shows it: how many, and the page that works them. */
export type ListCounter = Pick<ExceptionSource, 'key' | 'label' | 'count' | 'route' | 'action'>;

/**
 * The counters «کارهای من» shows beside the tasks (decisions/0272, owner's go 2026-11-08): only the sources
 * that are lists by nature (files without a record, receipts waiting, messages not delivered), each only for
 * whoever holds the permission its page needs and only when it has something in it. No side effects.
 */
export async function listCounters(user: AuthUser, today: IsoDate = localDate()): Promise<ListCounter[]> {
    const found = await Promise.all(SOURCES.filter((s) => s.list && user.can(s.permission)).map((s) => s.find(user, today)));
    return found.filter((s): s is ExceptionSource => !!s).map(({ key, label, count, route, action }) => ({ key, label, count, route, action }));
}
