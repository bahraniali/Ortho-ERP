/**
 * The dashboard's widgets (decisions/0239): one component per widget key the server's registry
 * (server/src/domain/dashboard/widgets.ts) sends, each drawing only the data it was given.
 * Rules: every number links to the page that handles it; a widget never computes a figure the server
 * did not send; lists stay short and end in «همه». Never fetches on its own: the page loads the data.
 */
import { Link, router } from '@inertiajs/react';
import type { ReactNode } from 'react';
import SetupSteps from '@/Components/SetupSteps';
import ToBookList from '@/Components/ToBookList';
import type { DoctorRow, Funnel, KpiSet } from '@/Components/rare/reports';
import { Badge, EmptyState, StatusDot } from '@/Components/ui';
import { STATUS_TONE, type CalendarAppointment, type ToBook } from '@/lib/appointments';
import { faDate, faDayShort, faNum, faTime, money } from '@/lib/format';
import { AlertTriangle, Check } from '@/lib/icons';
import type { SetupState } from '@/lib/setup';

/** A tag on a patient of today, as domain/dashboard/patientTags.ts sends it. */
export interface PatientTag { key: string; label: string; tone: 'bad' | 'warn' | 'brand' | 'ok' }

/** A source of «نیاز به توجه»: domain/completion/exceptions.ts `ExceptionSource`. */
export interface AttentionItem { key: string; label: string; count: number; urgency: 'urgent' | 'normal'; route: { name: string; params?: Record<string, string | number> }; action: string; items: string[] }

interface Task { id: number; title: string; due_at: string | null; patient_id: number | null; first_name: string | null; last_name: string | null }
interface DayRow { at: string; patient: { id: number; name: string }; reason: string; state: 'expected' | 'in_clinic' | 'left' | 'no_show'; state_label: string; unit: string | null; visit_id: number | null; drafts: number; tags: PatientTag[] }
interface Awaiting { session_id: number; patient: { id: number; name: string }; day: string; service: string | null }
export interface LabLine { id: number; patient: { id: number; name: string }; lab: string; title: string; status_label: string; due_on: string | null }
interface BookingType { id: number; name: string; duration_min: number }

/** What a morning huddle line is about: domain/dashboard/huddle.ts `HuddleKey`. */
export type HuddleKey = 'appointments' | 'new_patients' | 'debtors' | 'lab' | 'tasks';

/** One line of the morning huddle (owner's ask 2026-11-15), as domain/dashboard/huddle.ts sends it. */
export interface HuddleItem { key: HuddleKey; count: number; route: { name: string; params?: Record<string, string> }; first?: string; late?: number }

/** Each widget's data, by key. */
export interface WidgetData {
    /** The morning huddle strip: the person's lines of today, those at zero left out. */
    huddle: { items: HuddleItem[] };
    setup: SetupState;
    attention: { items: AttentionItem[] };
    my_day: { rows: DayRow[]; awaiting: Awaiting[]; awaiting_count: number };
    today: { appointments: Array<CalendarAppointment & { tags: PatientTag[] }> };
    kpis: { days: number; current: KpiSet; previous: KpiSet };
    tasks: { tasks: Task[] };
    to_book: { items: ToBook[]; types: BookingType[] };
    /** Reception's sales (decisions/0300): enquiries due for a call today or earlier, and how many came in today. */
    leads_today: { due: Array<{ id: number; name: string; mobile: string | null; interest: string | null; next_follow_up_on: string | null }>; due_count: number; new_today: number };
    /** Patients in treatment with no visit booked (decisions/0300), longest gap first. */
    unbooked: { patients: Array<{ id: number; name: string; mobile: string | null; days: number; lost: boolean }>; count: number };
    /** The lab board's card (decisions/0293): `focus` puts the role's part first; `counts` only for `labwork.manage`, money only for `labwork.pay`. */
    lab: { mine: boolean; focus: 'doctor' | 'desk' | 'finance' | 'all'; counts: { ready: number; out: number; late: number; back: number; to_sign: number } | null; to_sign: LabLine[]; late: LabLine[]; back: LabLine[]; owed: number | null; overdue_invoices: number | null };
    my_earnings: { from: string; to: string; current: number; previous: number; collected: number };
    finance: { received_today: number; payments_today: number; to_review: number | null; awaiting_payment: number; overdue: { count: number; amount: number } };
    funnel: Funnel;
    doctors: { doctors: DoctorRow[] };
    /** The person's pinned reports (decisions/0345); each tile fetches its own figure. */
    pins: { pins: Array<{ id: number; ref: string; title: string; display: 'figure' | 'chart' }> };
}
export type WidgetKey = keyof WidgetData;

/** A link at the top of a widget's card, to the page it summarises. */
export const WIDGET_LINKS: Partial<Record<WidgetKey, { label: string; route: string; params?: Record<string, string> }>> = {
    setup: { label: 'همهٔ مراحل', route: 'setup' },
    my_day: { label: 'روز من', route: 'doctor_day' },
    today: { label: 'امروز', route: 'today' },
    kpis: { label: 'عملکرد مطب', route: 'kpis' },
    tasks: { label: 'همه کارها', route: 'tasks.index' },
    lab: { label: 'لابراتوار', route: 'labwork.index' },
    leads_today: { label: 'متقاضیان', route: 'leads.index', params: { due: '1' } },
    unbooked: { label: 'پیگیری بیماران', route: 'follow_up' },
    my_earnings: { label: 'جزئیات', route: 'earnings.mine' },
    finance: { label: 'پرداخت‌ها', route: 'payments.index' },
    funnel: { label: 'متقاضیان', route: 'leads.index' },
    doctors: { label: 'عملکرد مطب', route: 'kpis' },
    pins: { label: 'گزارش‌ها', route: 'reports.index' },
};

const clock = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });
const DAY_TONES = { expected: 'idle', in_clinic: 'brand', left: 'ok', no_show: 'bad' } as const;

/** The tags of a patient's row; an alert gets the warning icon so it is not read as a status. */
export function Tags({ tags }: { tags: PatientTag[] }) {
    if (!tags.length) return null;
    return (
        <span className="flex flex-wrap gap-1">
            {tags.map((t) => <Badge key={t.key} tone={t.tone}>{t.key === 'alert' && <AlertTriangle size={12} className="me-0.5" />}{t.label}</Badge>)}
        </span>
    );
}

const Row = ({ children }: { children: ReactNode }) => <li className="flex items-center gap-3 px-4 py-3 sm:px-5">{children}</li>;

/** «نیاز به توجه»: what is waiting for this person, urgent first; one quiet line when nothing is. */
export function AttentionWidget({ data }: { data: WidgetData['attention'] }) {
    if (!data.items.length) return <p className="flex items-center gap-2 px-4 py-3 text-muted sm:px-5"><Check size={16} className="text-ok" />چیزی منتظر شما نیست.</p>;
    return (
        <ul className="divide-y divide-line">
            {data.items.map((s) => (
                <li key={s.key} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                    <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 font-medium">
                            {s.label}
                            <span className="font-normal text-muted">({faNum(s.count)})</span>
                            {s.urgency === 'urgent' && <Badge tone="bad">فوری</Badge>}
                        </p>
                        <p className="truncate text-[12px] text-muted">{s.items.join('، ')}</p>
                    </div>
                    <Link href={route(s.route.name, s.route.params)} className="btn-secondary min-h-9 shrink-0 px-3 text-[13px]">{s.action}</Link>
                </li>
            ))}
        </ul>
    );
}

/** The doctor's patients of today with where each one is, then the sessions to sign. */
export function MyDayWidget({ data }: { data: WidgetData['my_day'] }) {
    const next = data.rows.find((r) => r.state === 'in_clinic') ?? data.rows.find((r) => r.state === 'expected' && new Date(r.at).getTime() > Date.now() - LATE_GRACE_MIN * 60_000);
    return (
        <>
            {next && <NextUp time={clock.format(new Date(next.at))} name={next.patient.name} href={route('patients.show', next.patient.id)} detail={<>{next.reason}{next.unit && ` · ${next.unit}`}{next.state === 'in_clinic' && ` · ${next.state_label}`}</>} />}
            {data.rows.length ? (
                <ul className="divide-y divide-line">
                    {data.rows.map((r) => (
                        <Row key={`${r.patient.id}-${r.at}`}>
                            <span className="ltr w-12 shrink-0 text-center font-semibold">{clock.format(new Date(r.at))}</span>
                            <div className="min-w-0 flex-1">
                                <Link href={route('patients.show', r.patient.id)} className="font-medium hover:text-brand-700">{r.patient.name}</Link>
                                <p className="truncate text-[12px] text-muted">{r.reason}{r.unit && ` · ${r.unit}`}{r.drafts > 0 && ` · ${faNum(r.drafts)} جلسهٔ باز`}</p>
                                <Tags tags={r.tags} />
                            </div>
                            <StatusDot tone={DAY_TONES[r.state]} live={r.state === 'in_clinic'}>{r.state_label}</StatusDot>
                        </Row>
                    ))}
                </ul>
            ) : (
                <EmptyState title="امروز بیماری برای شما ثبت نشده است." />
            )}
            {data.awaiting_count > 0 && (
                <div className="border-t border-line px-4 py-3 sm:px-5">
                    <p className="mb-1 text-[13px] font-medium">منتظر امضای شما ({faNum(data.awaiting_count)})</p>
                    <ul className="flex flex-wrap gap-2">
                        {data.awaiting.map((a) => <li key={a.session_id}><Link href={route('sessions.show', a.session_id)} className="btn-ghost min-h-9 px-2 text-[13px]">{a.patient.name} · {faDayShort(a.day)}</Link></li>)}
                    </ul>
                </div>
            )}
        </>
    );
}

/** How long after its start a confirmed visit still counts as «نفر بعد» (the patient may be a little late). */
const LATE_GRACE_MIN = 30;

/** Minutes since midnight in the clinic's time zone, as the calendar counts a visit's start (`start_min`). */
function tehranMinutes(): number {
    const [h, m] = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Tehran' }).format(new Date()).split(':').map(Number);
    return h * 60 + m;
}

/**
 * «نفر بعد»: the first confirmed visit that has not started more than half an hour ago, set apart at the top of the
 * list so the desk sees whom to expect without reading the rows (decisions/0347). Picks a row the server sent; counts
 * nothing.
 */
function NextUp({ time, name, href, detail }: { time: string; name: string; href: string; detail: ReactNode }) {
    return (
        <div className="m-3 flex items-center gap-4 rounded-2xl bg-lav px-4 py-3.5 text-lav-ink sm:mx-4">
            <div className="shrink-0 text-center">
                <p className="text-[11px] font-semibold">نفر بعد</p>
                <p className="font-display ltr text-[22px] leading-7 font-bold">{time}</p>
            </div>
            <div className="min-w-0 flex-1 border-s border-lav-ink/20 ps-4">
                <Link href={href} className="font-display block truncate text-[17px] font-bold text-ink hover:underline">{name}</Link>
                <p className="truncate text-[12px]">{detail}</p>
            </div>
            <span className="live-dot shrink-0" aria-hidden />
        </div>
    );
}

/** Today's visits of the clinic in time order, with each patient's tags. */
export function TodayWidget({ data }: { data: WidgetData['today'] }) {
    if (!data.appointments.length) return <EmptyState title="امروز نوبتی ثبت نشده است.">از تقویم یا پرونده بیمار نوبت بدهید.</EmptyState>;
    const now = tehranMinutes();
    const next = data.appointments.find((a) => a.status === 'confirmed' && a.start_min > now - LATE_GRACE_MIN);
    return (
        <>
        {next && <NextUp time={faTime(next.start)} name={next.patient.name} href={route('patients.show', next.patient.id)} detail={<>{next.type}{next.resource && ` · ${next.resource}`}</>} />}
        <ul className="divide-y divide-line">
            {data.appointments.map((a) => (
                <Row key={a.id}>
                    <span className="ltr w-12 shrink-0 text-center font-semibold">{faTime(a.start)}</span>
                    <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: a.color ?? 'var(--color-brand-500)' }} aria-hidden />
                    <div className="min-w-0 flex-1">
                        <Link href={route('patients.show', a.patient.id)} className="font-medium hover:text-brand-700">{a.patient.name}</Link>
                        <p className="truncate text-[12px] text-muted">{a.type}{a.resource && ` · ${a.resource}`}</p>
                        <Tags tags={a.tags} />
                    </div>
                    <StatusDot tone={STATUS_TONE[a.status]} live={a.status === 'checked_in'}>{a.status_label}</StatusDot>
                </Row>
            ))}
        </ul>
        </>
    );
}

/** The person's open tasks, each with «انجام شد». */
export function TasksWidget({ data }: { data: WidgetData['tasks'] }) {
    if (!data.tasks.length) return <EmptyState title="کار بازی نیست." />;
    return (
        <ul className="divide-y divide-line">
            {data.tasks.map((t) => (
                <Row key={t.id}>
                    <button type="button" className="btn-secondary min-h-10 min-w-10 px-2" aria-label="انجام شد" onClick={() => router.post(route('tasks.done', t.id), {}, { preserveScroll: true })}><Check size={16} /></button>
                    <div className="min-w-0 flex-1">
                        <p className="font-medium">{t.title}</p>
                        <p className="text-[12px] text-muted">
                            {t.patient_id && <Link href={route('patients.show', t.patient_id)} className="hover:text-brand-700">{t.first_name} {t.last_name}</Link>}
                            {t.due_at && <> · مهلت {faDate(t.due_at)}</>}
                        </p>
                    </div>
                </Row>
            ))}
        </ul>
    );
}

/** Treatment visits waiting for a booking. */
export function ToBookWidget({ data, onBook }: { data: WidgetData['to_book']; onBook?: (i: ToBook) => void }) {
    return <ToBookList items={data.items} onBook={onBook} />;
}

export function SetupWidget({ data }: { data: WidgetData['setup'] }) {
    return (
        <>
            {data.welcome && <p className="border-b border-line px-4 py-3 leading-7 sm:px-5">{data.welcome}</p>}
            <SetupSteps steps={data.steps.filter((st) => st.available && !st.done).slice(0, 3)} />
        </>
    );
}
