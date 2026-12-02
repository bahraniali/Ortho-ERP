/**
 * The dashboard engine («خانه» per role, decisions/0239): the registry of widgets, which ones a
 * person sees and in what order, and the loader of each one's data.
 *
 * Rules it guarantees:
 * - a widget is built only for whoever holds its permissions (and, for the full clinic's widgets, only
 *   where the `clinic` module is on), so its data is never read for someone its page would refuse;
 * - every loader calls the domain function the widget's own page uses: the dashboard adds no figures
 *   of its own, so the dashboard and the page always agree;
 * - the role picks the order (`ROLE_LAYOUTS`); permissions decide what is in it, because a clinic may
 *   change any role's permissions (decisions/0045);
 * - "eager" widgets come with the page; the others are fetched one by one after the first paint, so a
 *   slow report never holds the desk's list of today.
 * Never: write a record, show another clinic's data, or show a doctor another doctor's money.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { setupState } from '../clinic/onboarding.js';
import { awaitingSignature, doctorDay } from '../clinical/doctorDay.js';
import { exceptionQueue, type ExceptionSource } from '../completion/exceptions.js';
import type { Role } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { boardSummary } from '../labwork/board.js';
import { listJobs, type LabJobView } from '../labwork/jobs.js';
import { earningsBoard } from '../payments/earnings.js';
import { financeOverview } from '../payments/payments.js';
import { overdueInstallments } from '../payments/plans.js';
import { tillDay } from '../payments/till.js';
import { listLeads } from '../crm/leads.js';
import { behindPatients } from '../patients/followUp.js';
import { reportContext } from '../reports/access.js';
import { leadFunnel } from '../reports/funnel.js';
import { pinsFor } from '../reports/pins.js';
import { clinicKpis, kpisBetween } from '../reports/kpis.js';
import { daySchedule, stagesToBook } from '../scheduling/calendar.js';
import { openTasks } from '../tasks/tasks.js';
import { doctorQueue } from '../visits/queue.js';
import { huddleOpens, morningHuddle } from './huddle.js';
import { patientTags } from './patientTags.js';

/** Every widget there is. */
export const WIDGET_KEYS = ['huddle', 'setup', 'attention', 'my_day', 'today', 'kpis', 'tasks', 'to_book', 'leads_today', 'unbooked', 'lab', 'my_earnings', 'finance', 'funnel', 'doctors', 'pins'] as const;
export type WidgetKey = (typeof WIDGET_KEYS)[number];

/** How much room a widget takes on a wide screen; on a phone every widget is one column. */
export type WidgetSize = 'full' | 'wide' | 'narrow';

/** What a loader gets: the person, today, and whether the full clinic is on. */
export interface WidgetContext {
    user: AuthUser;
    today: IsoDate;
    /** The `clinic` module: without it the clinic works as an app-first practice (decisions/0016). */
    fullClinic: boolean;
}

interface WidgetDef {
    title: string;
    size: WidgetSize;
    eager: boolean;
    /** Needs the full clinic: its links lead to routes behind `needsModule('clinic')`. */
    full: boolean;
    available: (ctx: WidgetContext) => boolean;
    load: (ctx: WidgetContext) => Promise<unknown>;
}

/** A widget in the page's list, without its data unless it is eager. */
export interface PlacedWidget {
    key: WidgetKey;
    title: string;
    size: WidgetSize;
    eager: boolean;
    data?: unknown;
}

/** How far back the dashboard's money and reports look: the same 30 days as «کارکرد من» opens with. */
export const DASHBOARD_DAYS = 30;
/** How many items a dashboard list shows before «همه». */
const LIST = 5;

const clinicOf = (ctx: WidgetContext) => ctx.user.clinic!.clinicId;
const zonedStart = (day: IsoDate) => zonedInstant(day, 0);
const isClinician = (ctx: WidgetContext) => !!ctx.user.clinic?.isClinician;
/** Takes appointments and earns: every doctor and an assistant marked as provider (decisions/0312). */
const isProvider = (ctx: WidgetContext) => !!ctx.user.clinic?.isProvider;
/** A doctor whose role is the doctor's sees only their own lab work; an owner who treats sees all. */
const ownWorkOnly = (ctx: WidgetContext) => ctx.user.clinic?.role === 'clinician';

const WIDGETS: Record<WidgetKey, WidgetDef> = {
    // The morning huddle (owner's ask 2026-11-15): a strip above the cards, not a card. Fetched after the first paint so
    // its counts never hold the page change; every line links into the full clinic.
    huddle: {
        title: 'امروز در یک نگاه',
        size: 'full',
        eager: false,
        full: true,
        available: huddleOpens,
        load: morningHuddle,
    },
    setup: {
        title: 'راه‌اندازی مطب',
        size: 'full',
        eager: true,
        full: false,
        available: (c) => c.user.can('settings.manage'),
        load: async (c) => {
            const s = await setupState(clinicOf(c));
            return s.hidden || s.done === s.total ? null : s;
        },
    },
    attention: {
        title: 'نیاز به توجه',
        size: 'full',
        eager: true,
        full: true,
        available: () => true,
        load: attention,
    },
    my_day: {
        title: 'بیماران امروز من',
        size: 'wide',
        eager: true,
        full: true,
        available: (c) => isProvider(c) && c.user.can('clinical.draft'),
        load: async (c) => {
            const day = await doctorDay(clinicOf(c), c.user.clinic!.staffId, c.today);
            const tags = await patientTags(c.user, day.rows.map((r) => r.patient.id), c.today);
            return {
                rows: day.rows.map((r) => ({ at: r.at, patient: r.patient, reason: r.reason, state: r.state, state_label: r.state_label, unit: r.unit, visit_id: r.visit_id, drafts: r.sessions.filter((s) => s.status !== 'signed').length, tags: tags[r.patient.id] ?? [] })),
                awaiting: day.awaiting.slice(0, LIST),
                awaiting_count: day.awaiting.length,
            };
        },
    },
    today: {
        title: 'نوبت‌های امروز',
        size: 'wide',
        eager: true,
        full: false,
        available: (c) => c.user.can('appointments.view'),
        load: async (c) => {
            const schedule = await daySchedule(clinicOf(c), c.today);
            const appointments = schedule.appointments.filter((a) => !a.status.startsWith('cancelled'));
            const tags = await patientTags(c.user, appointments.map((a) => a.patient.id), c.today);
            return { appointments: appointments.map((a) => ({ ...a, tags: tags[a.patient.id] ?? [] })) };
        },
    },
    kpis: {
        title: 'عملکرد ۳۰ روز',
        size: 'full',
        eager: false,
        full: true,
        available: (c) => c.user.can('reports.view'),
        load: async (c) => clinicKpis(clinicOf(c), DASHBOARD_DAYS, c.today),
    },
    tasks: {
        title: 'کارهای باز',
        size: 'narrow',
        eager: true,
        full: false,
        available: (c) => c.user.can('tasks.view'),
        load: async (c) => ({ tasks: await openTasks(c.user, 8) }),
    },
    to_book: {
        title: 'منتظر نوبت',
        size: 'narrow',
        eager: false,
        full: false,
        available: (c) => c.user.can('appointments.view'),
        load: async (c) => ({
            items: await stagesToBook(clinicOf(c), 10),
            types: await db().selectFrom('appointment_types').select(['id', 'name', 'duration_min']).where('clinic_id', '=', clinicOf(c)).where('is_active', '=', 1).orderBy('sort').execute(),
        }),
    },
    // Reception's sales and recall work on «خانه» (decisions/0300, owner's go 2026-11-09): the enquiries to call
    // today and the patients in treatment with no visit booked, each from its own page's function.
    leads_today: {
        title: 'متقاضیان امروز',
        size: 'narrow',
        eager: false,
        full: true,
        available: (c) => c.user.can('patients.view'),
        load: async (c) => {
            const due = await listLeads(clinicOf(c), { due: true }, c.today);
            const fresh = await db().selectFrom('leads').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicOf(c)).where('created_at', '>=', zonedStart(c.today)).executeTakeFirst();
            return { due: due.slice(0, LIST).map((l) => ({ id: l.id, name: l.name, mobile: l.mobile, interest: l.interest, next_follow_up_on: l.next_follow_up_on })), due_count: due.length, new_today: Number(fresh?.n ?? 0) };
        },
    },
    unbooked: {
        title: 'بیماران بی‌نوبت',
        size: 'narrow',
        eager: false,
        full: true,
        available: (c) => c.user.can('appointments.manage'),
        load: async (c) => {
            const rows = await behindPatients(clinicOf(c), c.today);
            return { patients: rows.slice(0, LIST).map((p) => ({ id: p.patient_id, name: p.name, mobile: p.mobile, days: p.days, lost: p.kind === 'lost' })), count: rows.length };
        },
    },
    lab: {
        title: 'لابراتوار',
        size: 'narrow',
        eager: false,
        full: true,
        // The lab board's card (decisions/0293): the desk and the chair move jobs, finance pays the labs.
        available: (c) => c.user.can('labwork.manage') || c.user.can('labwork.pay'),
        load: labSummary,
    },
    my_earnings: {
        title: 'کارکرد من',
        size: 'narrow',
        eager: false,
        full: true,
        available: isProvider,
        load: async (c) => {
            const staffId = c.user.clinic!.staffId;
            const from = addDays(c.today, -(DASHBOARD_DAYS - 1));
            const [current, previous] = await Promise.all([
                earningsBoard(clinicOf(c), from, c.today, staffId),
                earningsBoard(clinicOf(c), addDays(from, -DASHBOARD_DAYS), addDays(from, -1), staffId),
            ]);
            const total = (b: typeof current) => b.doctors[0]?.earning.total ?? 0;
            return { from, to: c.today, current: total(current), previous: total(previous), collected: current.doctors[0]?.work.collected ?? 0 };
        },
    },
    finance: {
        title: 'صندوق و وصول',
        size: 'narrow',
        eager: false,
        full: true,
        available: (c) => c.user.can('payments.record') || c.user.can('payments.review'),
        load: async (c) => {
            const [overview, overdue, till] = await Promise.all([financeOverview(clinicOf(c)), overdueInstallments(clinicOf(c), c.today), tillDay(clinicOf(c), c.today)]);
            return {
                received_today: till.methods.reduce((sum, m) => sum + m.amount, 0),
                payments_today: till.count,
                to_review: c.user.can('payments.review') ? overview.submitted.length : null,
                awaiting_payment: overview.waiting.length,
                overdue: { count: overdue.length, amount: overdue.reduce((sum, i) => sum + i.remaining, 0) },
            };
        },
    },
    funnel: {
        title: 'از متقاضی تا درمان (۳۰ روز)',
        size: 'wide',
        eager: false,
        full: true,
        available: (c) => c.user.can('reports.view'),
        load: async (c) => leadFunnel(clinicOf(c), addDays(c.today, -(DASHBOARD_DAYS - 1)), c.today, c.today),
    },
    doctors: {
        title: 'کارکرد پزشکان (۳۰ روز)',
        size: 'wide',
        eager: false,
        full: true,
        available: (c) => c.user.can('reports.view'),
        load: async (c) => ({ doctors: (await kpisBetween(clinicOf(c), addDays(c.today, -(DASHBOARD_DAYS - 1)), c.today)).doctors }),
    },
    // The reports the person pinned (decisions/0345): the list comes with the page (none: no card), each pin's figure
    // is fetched on its own after the first paint (dashboard.pin), and each pin is re-checked against the person's
    // permissions on every read (domain/reports/pins.ts).
    pins: {
        title: 'گزارش‌های من',
        size: 'full',
        eager: true,
        full: false,
        available: (c) => !!c.user.clinic?.staffId,
        load: async (c) => {
            const pins = await pinsFor(await reportContext(c.user, { clinic: c.fullClinic }, c.today));
            return pins.length ? { pins } : null;
        },
    },
};

/**
 * Each role's order. What a person needs first comes first: the doctor their patients, the desk the
 * day and its tasks, the manager the state of the practice (owner's request 2026-11-07, decisions/0239).
 * The person's own pinned reports (decisions/0345) come right after what their role needs first, since they chose them.
 * Widgets a person's permissions do not open drop out, so a changed role still gets a sensible page.
 * The morning huddle (owner's ask 2026-11-15) leads every role: it is the day at a glance before any detail.
 */
export const ROLE_LAYOUTS: Record<Role, WidgetKey[]> = {
    owner: ['huddle', 'setup', 'attention', 'kpis', 'pins', 'my_day', 'today', 'finance', 'funnel', 'lab', 'doctors', 'tasks', 'to_book', 'my_earnings'],
    clinician: ['huddle', 'attention', 'my_day', 'pins', 'lab', 'my_earnings', 'tasks'],
    reception: ['huddle', 'attention', 'today', 'tasks', 'pins', 'leads_today', 'unbooked', 'to_book', 'lab', 'finance'],
    assistant: ['huddle', 'attention', 'today', 'pins', 'lab', 'tasks'],
    finance: ['huddle', 'attention', 'finance', 'pins', 'lab', 'kpis', 'doctors', 'tasks'],
    support: ['huddle', 'attention', 'today', 'kpis', 'pins'],
};

/** Whether this person may see this widget here. */
function opens(key: WidgetKey, ctx: WidgetContext): boolean {
    const w = WIDGETS[key];
    return (!w.full || ctx.fullClinic) && w.available(ctx);
}

/**
 * The person's dashboard: their role's widgets they may see, in order, with the eager ones' data.
 * A widget whose data is empty (`null`) is left out. No side effects.
 */
export async function dashboardFor(ctx: WidgetContext): Promise<PlacedWidget[]> {
    const keys = ROLE_LAYOUTS[ctx.user.clinic!.role].filter((k) => opens(k, ctx));
    const placed = await Promise.all(
        keys.map(async (key): Promise<PlacedWidget | null> => {
            const w = WIDGETS[key];
            if (!w.eager) return { key, title: w.title, size: w.size, eager: false };
            const data = await w.load(ctx);
            return data === null ? null : { key, title: w.title, size: w.size, eager: true, data };
        }),
    );
    return placed.filter((p): p is PlacedWidget => p !== null);
}

/**
 * One widget's data, for the page's call after the first paint. Throws HttpError 404 for an unknown
 * widget and 403 for one this person may not see. No side effects.
 */
export async function widgetData(ctx: WidgetContext, key: string): Promise<unknown> {
    if (!(WIDGET_KEYS as readonly string[]).includes(key)) throw new HttpError(404);
    if (!opens(key as WidgetKey, ctx)) throw new HttpError(403);
    return WIDGETS[key as WidgetKey].load(ctx);
}

/** The widget context of a person today. */
export function widgetContext(user: AuthUser, fullClinic: boolean, today: IsoDate = localDate()): WidgetContext {
    return { user, today, fullClinic };
}

/**
 * «نیاز به توجه»: the person's exception queue (decisions/0084) plus what waits for them alone: the
 * doctor's calls and signatures, lab work past its day, installments past theirs. Urgent first.
 */
async function attention(c: WidgetContext): Promise<{ items: ExceptionSource[] }> {
    const clinicId = clinicOf(c);
    const staffId = c.user.clinic!.staffId;
    const [queue, calls, awaiting, late, overdue] = await Promise.all([
        exceptionQueue(c.user, c.today),
        isClinician(c) ? doctorQueue(clinicId) : [],
        isClinician(c) && c.user.can('clinical.sign') ? awaitingSignature(clinicId, staffId) : [],
        c.user.can('labwork.manage') ? listJobs(clinicId, 'late', undefined, ownWorkOnly(c) ? staffId : undefined) : [],
        c.user.can('payments.record') || c.user.can('payments.review') ? overdueInstallments(clinicId, c.today) : [],
    ]);
    const mine = calls.filter((q) => q.status === 'waiting' && (q.clinician_id === staffId || q.clinician_id === null));
    const own: Array<ExceptionSource | null> = [
        mine.length ? { key: 'doctor_calls', label: 'بیمار منتظر پزشک', count: mine.length, urgency: 'urgent', route: { name: 'today' }, action: 'رفتن سر یونیت', items: mine.slice(0, 3).map((q) => `${q.patient.name}${q.unit ? ` · ${q.unit}` : ''}`) } : null,
        awaiting.length ? { key: 'signatures', label: 'جلسه‌های منتظر امضای شما', count: awaiting.length, urgency: 'normal', route: { name: 'doctor_day' }, action: 'امضا', items: awaiting.slice(0, 3).map((a) => a.patient.name) } : null,
        late.length ? { key: 'lab_late', label: 'کار لابراتوار دیرکرده', count: late.length, urgency: 'normal', route: { name: 'labwork.index', params: { filter: 'late' } }, action: 'تماس با لابراتوار', items: late.slice(0, 3).map((j) => `${j.patient.name} · ${j.lab.name}`) } : null,
        overdue.length ? { key: 'overdue_installments', label: 'قسط عقب‌افتاده', count: overdue.length, urgency: 'normal', route: { name: 'payments.index' }, action: 'پیگیری وصول', items: overdue.slice(0, 3).map((i) => i.patient.name) } : null,
    ];
    const items = [...own.filter((s): s is ExceptionSource => !!s), ...queue].sort((a, b) => (a.urgency === b.urgency ? 0 : a.urgency === 'urgent' ? -1 : 1));
    return { items };
}

/** Which part of the lab card comes first for a role (owner's decision 2026-11-09, decisions/0293). */
type LabFocus = 'doctor' | 'desk' | 'finance' | 'all';

function labFocus(c: WidgetContext): LabFocus {
    const role = c.user.clinic!.role;
    if (role === 'owner') return 'all';
    if (role === 'clinician') return 'doctor';
    return c.user.can('labwork.manage') ? 'desk' : 'finance';
}

/**
 * «لابراتوار» on «خانه» (decisions/0239, 0293): the doctor sees the orders waiting for their signature, the desk
 * the work back and late, finance what the clinic owes the labs; each with the board's counts. A doctor whose role
 * is the doctor's sees only their own patients' jobs; money only reaches `labwork.pay`.
 */
async function labSummary(c: WidgetContext) {
    const mine = ownWorkOnly(c) ? c.user.clinic!.staffId : undefined;
    const moves = c.user.can('labwork.manage');
    const summary = await boardSummary(c.user, mine);
    const open = moves ? await listJobs(clinicOf(c), 'open', undefined, mine) : [];
    const pick = (f: (j: LabJobView) => boolean) => open.filter(f);
    const view = (j: LabJobView) => ({ id: j.id, patient: j.patient, lab: j.lab.name, title: j.title, status_label: j.status_label, due_on: j.due_on });
    return {
        mine: !!mine,
        focus: labFocus(c),
        counts: moves ? { ready: pick((j) => j.status === 'ready' && j.order !== 'draft').length, out: pick((j) => j.status === 'sent').length, late: summary.late, back: summary.back, to_sign: summary.to_sign } : null,
        to_sign: pick((j) => j.status === 'ready' && j.order === 'draft').slice(0, LIST).map(view),
        late: pick((j) => j.late).slice(0, LIST).map(view),
        back: pick((j) => j.status === 'received' || j.status === 'try_in').slice(0, LIST).map(view),
        owed: summary.owed,
        overdue_invoices: summary.overdue_invoices,
    };
}
