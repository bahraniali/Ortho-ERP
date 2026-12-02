/**
 * «خانه» (decisions/0239): the person's widgets in their role's order. The eager ones come with
 * the page; each other one is fetched on its own right after, so a slow report never holds the list of
 * today. The page reloads the eager widgets and the morning huddle every two minutes while it is visible,
 * since the desk keeps it open all day. The huddle (owner's ask 2026-11-15) is a strip above the cards, its code
 * in the background file like the later widgets. While a card loads it shows a skeleton in the shape of its
 * content, and a card whose call failed offers «دوباره» (owner's ask 2026-11-15).
 * On the desktop edition a late nightly backup adds a warning above the widgets (decisions/0369).
 * Never decides what a person may see: the server sends only their widgets.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import BookingModal from '@/Components/BookingModal';
import type { BackupWarningProps } from '@/Components/rare/BackupWarning';
import type { PublicUpdateProps } from '@/Components/rare/PublicUpdateNotice';
import Huddle from '@/Components/rare/Huddle';
import {
    AttentionWidget, MyDayWidget, SetupWidget, TasksWidget, TodayWidget, ToBookWidget, WIDGET_LINKS,
    type WidgetData, type WidgetKey,
} from '@/Components/dashboard/Widgets';
import { Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import type { ToBook } from '@/lib/appointments';
import { faDay } from '@/lib/format';
import { getJson, isAbort } from '@/lib/http';
import { AlertTriangle, BarChart, Calendar, CheckSquare, Flask, ListCheck, RefreshCw, Stethoscope, UserAlert, UserPlus, Wallet } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Placed { key: WidgetKey; title: string; size: 'full' | 'wide' | 'narrow'; eager: boolean; data?: unknown }

// Only a desktop with a missed backup draws it (decisions/0369), so other servers' first page never loads it.
const BackupWarning = lazy(() => import('@/Components/rare/BackupWarning'));
// Only a self-hosted public install running an older version draws it (decisions/0376).
const PublicUpdateNotice = lazy(() => import('@/Components/rare/PublicUpdateNotice'));

// The widgets whose data comes later live in the background file (Components/rare/, decisions/0106).
type LaterModule = typeof import('@/Components/rare/LaterWidgets');
const later = <K extends keyof LaterModule>(name: K) => lazy(() => import('@/Components/rare/LaterWidgets').then((m) => ({ default: m[name] })));
const KpisWidget = later('KpisWidget');
const FunnelWidget = later('FunnelWidget');
const DoctorsWidget = later('DoctorsWidget');
const LabWidget = later('LabWidget');
const FinanceWidget = later('FinanceWidget');
const MyEarningsWidget = later('MyEarningsWidget');
const LeadsTodayWidget = later('LeadsTodayWidget');
const UnbookedWidget = later('UnbookedWidget');
// Pinned reports (decisions/0345) live with the report pages' pieces, fetched only for someone with pins.
const PinsWidget = lazy(() => import('@/Components/rare/reportView').then((m) => ({ default: m.PinsWidget })));

const SPAN: Record<Placed['size'], string> = { full: 'lg:col-span-3', wide: 'lg:col-span-2', narrow: 'lg:col-span-1' };
/** How often the eager widgets (today, tasks, attention) are read again while the page is open. */
const REFRESH_MS = 120_000;

export default function Dashboard({ today, widgets, backup = null, update = null }: { today: string; widgets: Placed[]; backup?: BackupWarningProps | null; update?: PublicUpdateProps | null }) {
    const { auth } = usePage<SharedProps>().props;
    const can = (p: string) => auth!.permissions.includes(p);
    const { data: later, load, retry } = useLaterWidgets(widgets);
    const [booking, setBooking] = useState<ToBook | null>(null);
    const types = (later.to_book as WidgetData['to_book'] | undefined)?.types ?? [];
    const hasHuddle = widgets.some((w) => w.key === 'huddle');
    const cards = widgets.filter((w) => w.key !== 'huddle');

    useEffect(() => {
        const id = window.setInterval(() => {
            if (document.visibilityState !== 'visible') return;
            router.reload({ only: ['widgets'] });
            // Read again in place: the old counts stay until the new ones come, so the strip never blinks.
            if (hasHuddle) load('huddle');
        }, REFRESH_MS);
        return () => window.clearInterval(id);
    }, [hasHuddle, load]);

    const dataOf = (w: Placed) => (w.eager ? w.data : later[w.key]);
    return (
        <AppLayout title="خانه">
            <PageHeader
                title={`سلام، ${auth!.user.name}`}
                subtitle={faDay(today)}
                actions={can('patients.manage') && <Link href={route('patients.create')} className="btn-primary"><UserPlus size={18} />بیمار جدید</Link>}
            />
            {hasHuddle && (
                <section aria-label="امروز در یک نگاه" className="mb-5">
                    {later.huddle === undefined ? <HuddleSkeleton /> : later.huddle === FAILED ? <Failed onRetry={() => retry('huddle')} /> : <Huddle data={later.huddle as WidgetData['huddle']} />}
                </section>
            )}
            <div className="grid grid-cols-1 gap-5 lg:grid-flow-row-dense lg:grid-cols-3">
                {backup && <Suspense fallback={null}><BackupWarning {...backup} /></Suspense>}
                {update && <Suspense fallback={null}><PublicUpdateNotice {...update} /></Suspense>}
                {cards.map((w, n) => {
                    const data = dataOf(w);
                    const link = WIDGET_LINKS[w.key];
                    return (
                        <Card key={w.key} title={<WidgetTitle k={w.key} title={w.title} />} className={`enter ${SPAN[w.size]}`} style={{ '--i': n } as CSSProperties} padded={false}
                            actions={link && <Link href={route(link.route, link.params)} className="btn-ghost text-[13px]">{link.label}</Link>}>
                            {data === undefined ? <Skeleton k={w.key} /> : data === FAILED ? <Failed onRetry={() => retry(w.key)} /> : <Suspense fallback={<Skeleton k={w.key} />}>{body(w.key, data, can('appointments.manage') ? setBooking : undefined)}</Suspense>}
                        </Card>
                    );
                })}
            </div>
            {booking && (
                <BookingModal open onClose={() => setBooking(null)} types={types} patient={booking.patient}
                    stage={{ id: booking.stage_instance_id, label: booking.label, type_id: booking.type_id, window: booking.window }} />
            )}
        </AppLayout>
    );
}

/** A widget's body by its key. */
function body(key: WidgetKey, data: unknown, onBook?: (i: ToBook) => void): ReactNode {
    switch (key) {
        case 'huddle': return null;
        case 'setup': return <SetupWidget data={data as WidgetData['setup']} />;
        case 'attention': return <AttentionWidget data={data as WidgetData['attention']} />;
        case 'my_day': return <MyDayWidget data={data as WidgetData['my_day']} />;
        case 'today': return <TodayWidget data={data as WidgetData['today']} />;
        case 'kpis': return <KpisWidget data={data as WidgetData['kpis']} />;
        case 'tasks': return <TasksWidget data={data as WidgetData['tasks']} />;
        case 'to_book': return <ToBookWidget data={data as WidgetData['to_book']} onBook={onBook} />;
        case 'leads_today': return <LeadsTodayWidget data={data as WidgetData['leads_today']} />;
        case 'unbooked': return <UnbookedWidget data={data as WidgetData['unbooked']} />;
        case 'lab': return <LabWidget data={data as WidgetData['lab']} />;
        case 'my_earnings': return <MyEarningsWidget data={data as WidgetData['my_earnings']} />;
        case 'finance': return <FinanceWidget data={data as WidgetData['finance']} />;
        case 'funnel': return <FunnelWidget data={data as WidgetData['funnel']} />;
        case 'doctors': return <DoctorsWidget data={data as WidgetData['doctors']} />;
        case 'pins': return <PinsWidget data={data as WidgetData['pins']} />;
    }
}

/** Marks a widget whose call failed, so it says so instead of loading forever. */
const FAILED = Symbol('failed');

/**
 * The data of the widgets that are not sent with the page, fetched once each, side by side. `load` reads one again
 * keeping what is shown until the answer comes; `retry` clears a failed one first, so its skeleton shows meanwhile.
 * Every call is cancelled when the page goes.
 */
function useLaterWidgets(widgets: Placed[]) {
    const [data, setData] = useState<Partial<Record<WidgetKey, unknown>>>({});
    const ctrl = useRef(new AbortController());
    const keys = widgets.filter((w) => !w.eager).map((w) => w.key).join(',');
    const load = useCallback((key: WidgetKey) => {
        getJson<{ data: unknown }>(route('dashboard.widget', key), { signal: ctrl.current.signal }).then(
            (r) => setData((d) => ({ ...d, [key]: r.data })),
            (e) => !isAbort(e) && setData((d) => ({ ...d, [key]: FAILED })),
        );
    }, []);
    useEffect(() => {
        ctrl.current = new AbortController();
        for (const key of keys ? (keys.split(',') as WidgetKey[]) : []) load(key);
        return () => ctrl.current.abort();
    }, [keys, load]);
    const retry = (key: WidgetKey) => {
        setData((d) => ({ ...d, [key]: undefined }));
        load(key);
    };
    return { data, load, retry };
}

/**
 * Each widget's mark: an icon on its own pastel (decisions/0347), so the page reads by colour and shape before words.
 * The families say the kind of thing: sky for the day's plan, mint for care and money in, peach for what needs a
 * hand, lavender for one's own work, sun for what waits on someone else.
 */
const MARKS: Partial<Record<WidgetKey, [typeof Calendar, string]>> = {
    setup: [ListCheck, 'bg-brand-50 text-brand-700'],
    attention: [AlertTriangle, 'bg-peach text-peach-ink'],
    my_day: [Stethoscope, 'bg-mint text-mint-ink'],
    today: [Calendar, 'bg-sky text-sky-ink'],
    tasks: [CheckSquare, 'bg-lav text-lav-ink'],
    to_book: [Calendar, 'bg-sun text-sun-ink'],
    leads_today: [UserPlus, 'bg-sky text-sky-ink'],
    unbooked: [UserAlert, 'bg-peach text-peach-ink'],
    lab: [Flask, 'bg-sun text-sun-ink'],
    kpis: [BarChart, 'bg-lav text-lav-ink'],
    funnel: [BarChart, 'bg-sky text-sky-ink'],
    doctors: [BarChart, 'bg-lav text-lav-ink'],
    finance: [Wallet, 'bg-mint text-mint-ink'],
    my_earnings: [Wallet, 'bg-mint text-mint-ink'],
};

function WidgetTitle({ k, title }: { k: WidgetKey; title: string }) {
    const mark = MARKS[k];
    if (!mark) return title;
    const [Icon, tone] = mark;
    return <span className="flex items-center gap-2.5"><span className={`flex h-8 w-8 items-center justify-center rounded-xl ${tone}`} aria-hidden><Icon size={17} /></span>{title}</span>;
}

/**
 * The widgets drawn as tiles while they load; every other one is a list of rows. A skeleton in the content's shape
 * keeps the page from jumping when the data lands (owner's ask 2026-11-15). The shimmer stops for a device set to
 * reduce motion (app.css).
 */
const TILES: WidgetKey[] = ['kpis', 'finance', 'my_earnings', 'pins'];
const BUSY = { 'aria-busy': true, 'aria-label': 'در حال بارگیری' } as const;
const FOUR = [0, 1, 2, 3];

function Skeleton({ k }: { k: WidgetKey }) {
    if (TILES.includes(k)) return <div className="grid grid-cols-2 gap-3 p-4 sm:px-5 lg:grid-cols-4" {...BUSY}>{FOUR.map((i) => <div key={i} className="skeleton h-16 rounded-2xl" />)}</div>;
    return <div className="divide-y divide-line" {...BUSY}>{FOUR.slice(1).map((i) => <div key={i} className="space-y-1.5 px-4 py-3 sm:px-5"><div className="skeleton h-4 w-1/2" /><div className="skeleton h-3 w-1/3" /></div>)}</div>;
}

/** The huddle strip's shape while it loads: a few pills. */
function HuddleSkeleton() {
    return <div className="flex gap-2.5 overflow-hidden" {...BUSY}>{FOUR.map((i) => <div key={i} className="skeleton h-14 w-40 shrink-0 rounded-2xl" />)}</div>;
}

/** A widget whose call failed says so and offers to try again, without reloading the page. */
function Failed({ onRetry }: { onRetry: () => void }) {
    return (
        <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-bad sm:px-5" role="alert">
            این بخش باز نشد.
            <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={onRetry}><RefreshCw size={15} />دوباره</button>
        </p>
    );
}
