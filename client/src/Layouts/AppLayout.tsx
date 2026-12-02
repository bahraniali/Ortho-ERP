/**
 * The staff layout: the dark menu frame with the items the person may see, the page sheet, the phone bar, the
 * toasts and the mirror banner.
 * Rules it guarantees: a menu item shows only when its route exists and the person's permissions and the clinic's
 * modules allow it.
 */
import { Head, Link, router, usePage } from '@inertiajs/react';
import { lazy, type MouseEvent, type ReactNode, Suspense, useEffect, useState } from 'react';
import ErrorBoundary from '@/Components/ErrorBoundary';
import { AlertTriangle, Banknote, Book, BarChart, Bell, UserAlert, Building2, FileText, CheckIn, ClipboardCheck, Globe, Inbox, Calendar, CheckSquare, ChevronDown, Clock, Flask, Hourglass, Key, LayoutDashboard, ListCheck, LogOut, Menu, Message, Moon, Sun, Photo, Receipt, Scan, Search, Settings2, Smartphone, Stethoscope, Tooth, UserPlus, Users, Wallet, Warehouse } from '@/lib/icons';
import { type AppBadges, useAppBadges } from '@/lib/live';
import CallerId from '@/Components/CallerId';
// In the first-load file although it lives in rare/ (lib/chunks.ts): a toast right after a cold load's first action
// must not wait for the background file (frontend review, 2026-11-15).
import Toast, { type ToastMessage } from '@/Components/rare/Toast';
import GlobalSearch from '@/Components/GlobalSearch';
import { menuPrefetch } from '@/lib/prefetch';
import { useSettingsMenu } from '@/lib/settingsMenu';
import { pluginIcon } from '@/lib/pluginIcons';
import { setThemeChoice, THEME_LABELS, themeChoice, type ThemeChoice } from '@/lib/theme';
import { ROLE_LABELS, type SharedProps } from '@/types';
import { wipeOfflineCopy } from '@/lib/offlineWipe';


const MirrorBanner = lazy(() => import('@/Components/rare/MirrorBanner'));

type NavItem = { label: string; short?: string; route: string; match: string | string[]; icon: ReactNode; show: boolean; badge?: number; badgeTone?: 'brand' | 'bad'; group?: NavGroup; desktopOnly?: boolean };

/**
 * The side menu's groups, in order; an item without a group is a daily screen at the top. The menu
 * was one list of about twenty-five items (owner's go 2026-11-01, decisions/0130).
 */
type NavGroup = 'follow' | 'money' | 'links';
const GROUPS: Array<{ key: NavGroup; label: string }> = [
    { key: 'follow', label: 'پیگیری و تکمیل' },
    { key: 'money', label: 'مالی و انبار' },
    { key: 'links', label: 'ارتباط‌ها' },
];

/**
 * The phone's bottom bar, by priority: the first four of these the person may open. The bar used to
 * be the menu's first four items, so an owner kept «راه‌اندازی مطب» there after setup and never had
 * «بیماران» (owner's go 2026-11-01, decisions/0127). A doctor thus gets امروز، روز من، تقویم and
 * بیماران; someone without «روز من» gets the next one in line instead. «کارهای من» comes before «پرداخت‌ها», so
 * reception's fourth tab is their inbox with its overdue badge (decisions/0300, owner's go 2026-11-09); finance
 * keeps «پرداخت‌ها», its own daily screen.
 */
const QUICK_TABS = ['today', 'doctor_day', 'calendar', 'patients.index', 'tasks.index', 'payments.index', 'dashboard'];
const FINANCE_TABS = QUICK_TABS.filter((t) => t !== 'tasks.index');

/** The bottom bar's items: the menu items named in the role's tab list that are shown, in that order, at most four. */
function quickTabs(items: NavItem[], role: string | undefined): NavItem[] {
    return (role === 'finance' ? FINANCE_TABS : QUICK_TABS).map((name) => items.find((i) => i.route === name && i.show)).filter((i): i is NavItem => !!i).slice(0, 4);
}

export default function AppLayout({ title, children, wide = false }: { title?: string; children: ReactNode; wide?: boolean }) {
    const page = usePage<SharedProps>();
    const { auth, flash, appName, modules, coreBilling, unreadNotifications, overdueTasks, callerId, simpleMenu, attendance } = page.props;
    const can = (p: string) => auth!.permissions.includes(p);
    // The patient app's settings and packages: the owner and clinicians, when the clinic turned the module on.
    const managesApp = !!modules?.app && !!auth?.clinic && (auth.clinic.role === 'owner' || auth.clinic.isClinician);
    const [open, setOpen] = useState(false);
    const [toast, setToast] = useState<ToastMessage | null>(null);
    const [badges, setBadges] = useState<AppBadges>({ unread: 0, incidents: 0, photos: 0 });
    // The patient-app desk (chat, emergencies, photos): module on and `app.messages` (decisions/0046).
    const appOn = !!modules?.app && can('app.messages');
    // The full clinic's screens; a clinic made by web sign-up opens them with «مطب کامل» (decisions/0017).
    const full = !!modules?.clinic;
    // The simple menu keeps the daily screens and hides the rest; a hidden screen still opens by its
    // address and keeps its permissions (decided by the development team under the owner's go 2026-10-31,
    // decisions/0126; to review).
    const rich = full && !simpleMenu;
    useAppBadges(appOn, setBadges);
    // «جستجو» on every page, Ctrl+K (⌘K) on a computer (owner's go 2026-11-01, decisions/0128): patients,
    // leads, one's tasks and payments since the owner's go 2026-11-08 (decisions/0274). Offered to whoever
    // may search one group; the server answers only the groups each person may see.
    const searchOn = ['patients.view', 'tasks.view', 'payments.record'].some(can);
    const [searching, setSearching] = useState(false);
    useEffect(() => {
        if (!searchOn) return;
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching(true); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [searchOn]);

    useEffect(() => {
        // A new id each time, so the same words twice in a row still show and time out afresh.
        if (flash.success) setToast({ id: Date.now(), tone: 'ok', text: flash.success, undo: flash.undo });
        else if (flash.error) setToast({ id: Date.now(), tone: 'bad', text: flash.error });
    }, [flash.success, flash.error, flash.undo?.url, flash.undo?.data?.step]);

    // The lab board (decisions/0293) needs the full clinic and one who moves or pays for lab work.
    const labBoard = rich && (can('labwork.manage') || can('labwork.pay'));
    const daily: NavItem[] = [
        { label: 'خانه', route: 'dashboard', match: 'dashboard', icon: <LayoutDashboard size={18} />, show: true },
        // «امروز»: who is on the way, in the clinic and gone (phase 1, decisions/0049).
        { label: 'امروز', route: 'today', match: 'today', icon: <CheckIn size={18} />, show: full && can('appointments.view') },
        // «روز من»: a doctor's own patients and unsigned sessions (decisions/0062).
        { label: 'روز من', route: 'doctor_day', match: 'doctor_day', icon: <Stethoscope size={18} />, show: full && !!auth?.clinic?.isProvider && can('clinical.draft') },
        { label: 'پرداخت‌ها', route: 'payments.index', match: 'payments.*', icon: <Wallet size={18} />, show: full && (can('payments.record') || can('payments.review')), group: 'money' },
        // «چک‌ها» (decisions/0327): received cheques and their due dates, for the desk and finance.
        { label: 'چک‌ها', route: 'cheques.index', match: 'cheques.*', icon: <Banknote size={18} />, show: full && can('payments.record'), group: 'money' },
        // «کارکرد من»: a doctor's own earnings and settlements, read only (decisions/0081).
        { label: 'کارکرد من', route: 'earnings.mine', match: 'earnings.mine', icon: <Wallet size={18} />, show: rich && !!auth?.clinic?.isProvider, group: 'money' },
        // «حضور و غیاب» (decisions/0336): the manager's month of everyone; the others see and clock their own.
        { label: 'حضور و غیاب', route: 'attendance.index', match: 'attendance.*', icon: <Clock size={18} />, show: attendance && can('staff.manage'), group: 'money' },
        // «حقوق و دستمزد» (decisions/0337): finance's monthly payslips.
        { label: 'حقوق و دستمزد', route: 'payroll.index', match: ['payroll.index', 'payroll.payslips.*'], icon: <Wallet size={18} />, show: rich && can('payments.adjust'), group: 'money' },
        { label: 'حضور من', route: 'attendance.mine', match: 'attendance.mine', icon: <Clock size={18} />, show: attendance && !can('staff.manage'), group: 'money' },
        // «تکمیل پرونده»: each person's own gaps in the records (decisions/0082), and «صندوق استثناها»: only what the
        // automation could not finish (decisions/0084). Since decisions/0300 both are counters on «کارهای من», so
        // the menu keeps them only for someone without that page.
        { label: 'تکمیل پرونده', short: 'تکمیل', route: 'completion.index', match: 'completion.*', icon: <ClipboardCheck size={18} />, show: rich && !can('tasks.view'), group: 'follow' },
        { label: 'صندوق استثناها', short: 'استثناها', route: 'exceptions', match: 'exceptions', icon: <Inbox size={18} />, show: rich && !can('tasks.view') && (can('appointments.manage') || can('payments.record') || can('payments.review') || can('patients.manage')), group: 'follow' },
        // «اعلان‌ها»: the person's own notifications (decisions/0101); phones reach it from the header's bell, so the drawer leaves it out (decisions/0130).
        { label: 'اعلان‌ها', route: 'notifications.index', match: 'notifications.*', icon: <Bell size={18} />, show: !!auth?.clinic?.staffId, badge: unreadNotifications, badgeTone: 'brand', desktopOnly: true },
        { label: 'تقویم نوبت‌ها', short: 'تقویم', route: 'calendar', match: 'calendar', icon: <Calendar size={18} />, show: full && can('appointments.view') },
        { label: 'بیماران', route: 'patients.index', match: 'patients.*', icon: <Users size={18} />, show: can('patients.view') },
        // «دانشنامه» (decisions/0340): every member reads the clinic's book; an assistant opens their doctors' books here.
        { label: 'دانشنامه', route: 'knowledge.index', match: 'knowledge.*', icon: <Book size={18} />, show: rich && !!auth?.clinic?.staffId },
        // «نامه‌ها»: letters and referrals (decisions/0086).
        { label: 'نامه‌ها', route: 'letters.index', match: 'letters.*', icon: <FileText size={18} />, show: rich && can('clinical.draft'), group: 'follow' },
        // «مدارک بی‌پرونده»: scans and ZIPs waiting to be filed (decisions/0069).
        { label: 'مدارک بی‌پرونده', short: 'بی‌پرونده', route: 'documents.inbox', match: 'documents.inbox*', icon: <Scan size={18} />, show: can('patients.manage'), group: 'follow' },
        // «فضای کار» (decisions/0320, owner's go 2026-11-13): one entry for «کارهای من», «پیگیری‌ها» (enquiries, patients
        // with nothing booked, the waitlist, each still its own page) and «کارهای تیم»; the tabs are on every one of those
        // pages (Components/WorkspaceTabs). The red badge counts one's overdue tasks (decisions/0300), on the menu and the
        // phone's bottom bar. Someone without «کارهای من» keeps the three lists as separate items. No short name: the phone
        // bar, the menu and the page heading say the same «فضای کار», so nobody wonders whether they are three places
        // (decisions/0321).
        { label: 'فضای کار', route: 'tasks.index', match: ['tasks.*', 'data_health', 'leads.*', 'follow_up', 'waitlist'], icon: <CheckSquare size={18} />, show: rich && can('tasks.view'), group: 'follow', badge: overdueTasks, badgeTone: 'bad' },
        // «پیگیری بیماران»: in treatment with nothing booked (decisions/0107).
        { label: 'پیگیری بیماران', short: 'پیگیری', route: 'follow_up', match: 'follow_up', icon: <UserAlert size={18} />, show: rich && !can('tasks.view') && can('appointments.manage'), group: 'follow' },
        { label: 'متقاضیان', route: 'leads.index', match: 'leads.*', icon: <UserPlus size={18} />, show: rich && !can('tasks.view') && can('patients.view'), group: 'follow' },
        { label: 'فهرست انتظار', route: 'waitlist', match: 'waitlist*', icon: <Hourglass size={18} />, show: rich && !can('tasks.view') && can('appointments.view'), group: 'follow' },
        // «لابراتوار»: the one lab board, dental labs' work and ORTHO Lab's orders (decisions/0203, 0293); without the
        // full clinic or its permissions, the same entry opens ORTHO Lab's desk (decisions/0034).
        { label: 'لابراتوار', route: labBoard ? 'labwork.index' : 'lab.cases', match: ['labwork.*', 'lab.cases*'], icon: <Flask size={18} />, show: labBoard || (!!modules?.lab && can('patients.view')), group: 'money' },
        // «انبار»: stock, purchases and counts (decisions/0093).
        { label: 'انبار', route: 'inventory.index', match: 'inventory.*', icon: <Warehouse size={18} />, show: rich && can('inventory.use'), group: 'money' },
        // «گزارش‌ها» (decisions/0345): the catalogue of every role's reports, and the way to «عملکرد مطب» (decisions/0113)
        // and the other report pages, which keep their own addresses. The server lists only what the person may see.
        { label: 'گزارش‌ها', route: 'reports.index', match: ['reports.*', 'kpis', 'forecast'], icon: <BarChart size={18} />, show: rich, group: 'money' },
        // «ارتو»: the user's Ortho.ir work (decisions/0032); Ortho.ir decides what their role there may do.
        { label: 'ارتو', route: 'ortho_ir.home', match: 'ortho_ir.*', icon: <Globe size={18} />, show: !!modules?.ortho_ir, group: 'links' },
        { label: 'مالی لابراتوار', route: 'lab.finance', match: 'lab.finance*', icon: <Receipt size={18} />, show: !!modules?.lab && (!!auth!.clinic?.isClinician || auth!.clinic?.role === 'owner'), group: 'links' },
    ];
    const app: NavItem[] = [
        { label: 'بیماران اپلیکیشن', route: 'app.patients', match: 'app.patients*', icon: <Smartphone size={18} />, show: !!modules?.app && can('patients.view') },
        // Since decisions/0320 the app's chats, reports and photo sets are tasks in «کارهای من» and the lab's plans a
        // counter there, so «کارهای انجام‌نشده» stays in the menu only for someone without that page.
        { label: 'کارهای انجام‌نشده', route: 'app.todo', match: 'app.todo', icon: <Inbox size={18} />, show: appOn && !(rich && can('tasks.view')), badge: badges.unread + badges.incidents + badges.photos, badgeTone: badges.incidents ? 'bad' : 'brand' },
        { label: 'پیام‌ها', route: 'app.inbox', match: 'app.inbox*', icon: <Message size={18} />, show: appOn, badge: badges.unread, badgeTone: 'brand' },
        { label: 'موارد اورژانسی', short: 'اورژانس', route: 'app.incidents', match: 'app.incidents*', icon: <AlertTriangle size={18} />, show: appOn, badge: badges.incidents, badgeTone: 'bad' },
        { label: 'بازبینی عکس‌ها', short: 'عکس‌ها', route: 'app.photos', match: 'app.photos*', icon: <Photo size={18} />, show: appOn, badge: badges.photos, badgeTone: 'brand' },
    ];
    // One «تنظیمات» item for every settings screen, grouped on its own page (lib/settingsMenu.tsx, decisions/0047).
    const settingsMenu = useSettingsMenu();
    const setup: NavItem[] = [
        { label: 'راه‌اندازی مطب', route: 'setup', match: 'setup', icon: <ListCheck size={18} />, show: can('settings.manage') },
        { label: 'تنظیمات', route: 'settings.index', match: ['settings.*', ...settingsMenu.flatMap((g) => g.items.flatMap((i) => [i.match].flat()))], icon: <Settings2 size={18} />, show: settingsMenu.length > 0 },
    ];
    // The plugins' items, already filtered by the server for this person (decisions/0354), each in its group.
    daily.push(...(page.props.plugins?.nav ?? []).map((i): NavItem => ({ label: i.label, route: i.route, match: i.match, icon: pluginIcon(i.icon, 18), show: true, group: i.group ?? undefined })));
    const shown = (l: NavItem[]) => l.filter((i) => i.show);
    const nav = (
        <nav className="flex flex-col gap-0.5 p-3" aria-label="منوی اصلی">
            {shown(daily).filter((i) => !i.group).map((i) => <NavLink key={i.route} item={i} />)}
            {GROUPS.map((g) => {
                const items = shown(daily).filter((i) => i.group === g.key);
                return items.length > 0 && (
                    <div key={g.key} className="contents">
                        <p className="mt-4 mb-1 px-3 text-[12px] font-medium text-faint">{g.label}</p>
                        {items.map((i) => <NavLink key={i.route} item={i} />)}
                    </div>
                );
            })}
            {shown(app).length > 0 && <p className="mt-4 mb-1 flex items-center gap-1 px-3 text-[12px] font-medium text-faint"><Smartphone size={14} />اپلیکیشن بیمار</p>}
            {shown(app).map((i) => <NavLink key={i.route} item={i} />)}
            {shown(setup).length > 0 && <div className="mt-4" />}
            {shown(setup).map((i) => <NavLink key={i.route} item={i} />)}
        </nav>
    );

    return (
        <div className="min-h-screen">
            <Head title={title} />
            {/* On a computer the page is a rounded sheet laid on the menu's colour (decisions/0347): this layer is that colour. */}
            <div data-sidebar aria-hidden className="fixed inset-0 -z-10 hidden bg-surface lg:block print:hidden" />
            <aside data-sidebar className="fixed inset-y-0 right-0 z-30 hidden w-60 flex-col bg-surface text-ink lg:flex print:hidden">
                <Brand name={appName} clinic={auth!.clinic?.name} />
                {searchOn && (
                    <div className="px-3 pt-3">
                        <button type="button" className="input flex items-center gap-2 text-right text-faint" onClick={() => setSearching(true)} aria-label="جستجو">
                            <Search size={16} /><span className="flex-1">جستجو</span><kbd className="ltr text-[11px]">Ctrl K</kbd>
                        </button>
                    </div>
                )}
                <div className="flex-1 overflow-y-auto">{nav}</div>
                <UserBox />
            </aside>
            {open && (
                <div className="fade-in fixed inset-0 z-40 bg-ink/40 lg:hidden" onClick={() => setOpen(false)}>
                    <aside data-sidebar className="drawer-in absolute inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col bg-surface text-ink" onClick={(e) => e.stopPropagation()}>
                        <Brand name={appName} clinic={auth!.clinic?.name} />
                        <div className="flex-1 overflow-y-auto" onClick={() => setOpen(false)}>{nav}</div>
                        <UserBox />
                    </aside>
                </div>
            )}
            <div className="lg:my-2 lg:mr-60 lg:ml-2 lg:min-h-[calc(100vh-1rem)] lg:rounded-[24px] lg:bg-canvas print:m-0 print:rounded-none">
                <header className="sticky top-0 z-20 flex h-14 items-center gap-3 bg-canvas/85 px-4 backdrop-blur-md lg:hidden print:hidden">
                    <button className="btn-ghost min-h-11 min-w-11" onClick={() => setOpen(true)} aria-label="منو"><Menu size={20} /></button>
                    <span className="flex-1 truncate font-semibold">{auth!.clinic?.name ?? appName}</span>
                    {searchOn && <button type="button" className="btn-ghost min-h-11 min-w-11" onClick={() => setSearching(true)} aria-label="جستجو"><Search size={20} /></button>}
                    {!!auth?.clinic?.staffId && (
                        <Link href={route('notifications.index')} className="btn-ghost relative min-h-11 min-w-11" aria-label={unreadNotifications ? `اعلان‌ها، ${unreadNotifications} خوانده‌نشده` : 'اعلان‌ها'}>
                            <Bell size={20} />
                            {unreadNotifications > 0 && <span className="absolute top-1.5 left-1.5 h-2 w-2 rounded-full bg-bad" aria-hidden />}
                        </Link>
                    )}
                </header>
                {page.props.deployment?.readOnly && <Suspense fallback={null}><MirrorBanner /></Suspense>}
                <main className={`mx-auto px-4 pt-4 pb-28 lg:px-8 lg:pt-8 lg:pb-8 ${wide ? 'max-w-[1500px]' : 'max-w-6xl'}`}>
                    <ErrorBoundary key={page.url}>{children}</ErrorBoundary>
                </main>
                {callerId && <CallerId />}
                {searching && <GlobalSearch onClose={() => setSearching(false)} recentOn={can('patients.view')} />}
            </div>
            <TabBar tabs={quickTabs(daily, auth?.clinic?.role)} />
            {toast && <Toast key={toast.id} toast={toast} onGone={() => setToast((t) => (t?.id === toast.id ? null : t))} onUndoFailed={(text) => setToast({ id: Date.now(), tone: 'bad', text })} />}
        </div>
    );
}

function NavLink({ item }: { item: NavItem }) {
    const active = [item.match].flat().some((m) => route().current(m));
    return (
        <Link href={route(item.route)} {...menuPrefetch(route(item.route))} aria-current={active ? 'page' : undefined}
            className={`menu-link relative flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 transition-colors duration-200 ${item.desktopOnly ? 'max-lg:hidden' : ''} ${active ? 'bg-subtle font-semibold text-ink before:absolute before:inset-y-2.5 before:-right-2 before:w-1 before:rounded-full before:bg-brand-500 [&>svg]:text-brand-700' : 'text-muted hover:bg-canvas hover:text-ink'}`}>
            {item.icon}
            {item.label}
            <NavBadge item={item} />
        </Link>
    );
}

function NavBadge({ item, at = 'ms-auto' }: { item: NavItem; at?: string }) {
    if (!item.badge) return null;
    return <span className={`${at} rounded-full px-1.5 text-[11px] font-semibold leading-5 text-white ${item.badgeTone === 'bad' ? 'bg-bad' : 'bg-brand-600'}`} aria-label={`${item.badge} مورد`}>{item.badge > 99 ? '۹۹+' : item.badge}</span>;
}

/** Where the phone bar's pill stood on the last page, so the next page's bar slides it from there (the layout mounts anew on each visit). */
let lastTab = -1;

/**
 * The phone's floating bottom bar (decisions/0347): the tabs on the menu's colour, the open one under a pill that
 * slides from the tab of the page before.
 */
function TabBar({ tabs }: { tabs: NavItem[] }) {
    const current = tabs.findIndex((i) => [i.match].flat().some((m) => route().current(m)));
    const [at, setAt] = useState(lastTab < 0 ? current : lastTab);
    useEffect(() => {
        const frame = requestAnimationFrame(() => setAt(current));
        lastTab = current;
        return () => cancelAnimationFrame(frame);
    }, [current]);
    if (!tabs.length) return null;
    return (
        <nav data-sidebar aria-label="دسترسی سریع" className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md rounded-[22px] bg-surface p-1.5 shadow-float dark:ring-1 dark:ring-line lg:hidden print:hidden">
            <div className="relative grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
                {at >= 0 && <span aria-hidden className="absolute inset-y-0 right-0 rounded-2xl bg-subtle transition-transform duration-200 ease-[var(--ease-out)]" style={{ width: `${100 / tabs.length}%`, transform: `translateX(${-at * 100}%)` }} />}
                {tabs.map((i, n) => <TabLink key={i.route} item={i} active={n === current} />)}
            </div>
        </nav>
    );
}

function TabLink({ item, active }: { item: NavItem; active: boolean }) {
    return (
        <Link href={route(item.route)} {...menuPrefetch(route(item.route))} aria-current={active ? 'page' : undefined}
            className={`menu-link press relative flex min-h-13 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] transition-colors duration-150 ${active ? 'font-semibold text-ink [&>svg]:text-brand-700' : 'text-muted'}`}>
            {item.icon}
            {item.short ?? item.label}
            <NavBadge item={item} at="absolute top-1 left-1/2 -translate-x-full" />
        </Link>
    );
}

/** The clinic's name under its own logo when it set one (decisions/0282), else the app's tooth mark. */
function Brand({ name, clinic }: { name: string; clinic?: string }) {
    const brand = usePage<SharedProps>().props.brand;
    const logo = brand?.logo;
    // The dark-background logo wherever the menu is dark: at night, or on a dark menu colour (shared/theme.ts).
    const dark = brand?.logo_dark ?? logo;
    return (
        <div className="flex h-16 items-center gap-2.5 px-5">
            {logo ? (
                <>
                    <img src={route('clinic_images.show', logo)} alt="" className="logo-day h-9 max-w-16 shrink-0 object-contain" />
                    <img src={route('clinic_images.show', dark!)} alt="" className="logo-night h-9 max-w-16 shrink-0 object-contain" />
                </>
            ) : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white"><Tooth size={18} /></span>}
            <span className="min-w-0">
                <span className="font-display block truncate font-bold leading-5">{clinic ?? name}</span>
                {clinic && <span className="block truncate text-[12px] leading-4 text-faint">{name}</span>}
            </span>
        </div>
    );
}

function UserBox() {
    const { auth } = usePage<SharedProps>().props;
    const [switching, setSwitching] = useState(false);
    const others = auth!.memberships.filter((m) => m.id !== auth!.clinic?.id);
    return (
        <div className="m-3 rounded-2xl bg-canvas p-1.5 ps-3">
            {switching && others.length > 0 && (
                <div className="mb-2 flex flex-col gap-1">
                    {others.map((m) => (
                        <button key={m.id} type="button" className="btn-secondary justify-start" onClick={() => router.post(route('clinic.switch'), { clinic_id: m.id })}>
                            <Building2 size={16} />{m.name}
                        </button>
                    ))}
                </div>
            )}
            <div className="flex items-center justify-between gap-2">
                <button type="button" className="min-w-0 text-right" onClick={() => setSwitching(!switching)} disabled={!others.length} aria-expanded={switching}>
                    <p className="truncate font-medium">{auth!.user.name}</p>
                    <p className="flex items-center gap-1 truncate text-[12px] text-faint">
                        {ROLE_LABELS[auth!.clinic?.role ?? ''] ?? ''}
                        {others.length > 0 && <><span>· تغییر مطب</span><ChevronDown size={12} /></>}
                    </p>
                </button>
                <span className="flex shrink-0">
                    <ThemeSwitch />
                    <Link href={route('account')} className="btn-ghost min-h-11 min-w-11" title="حساب من و رمز عبور" aria-label="حساب من"><Key size={18} /></Link>
                    <button className="btn-ghost min-h-11 min-w-11" title="خروج" aria-label="خروج" onClick={signOut}><LogOut size={18} /></button>
                </span>
            </div>
        </div>
    );
}

const NEXT_THEME: Record<ThemeChoice, ThemeChoice> = { auto: 'light', light: 'dark', dark: 'auto' };
const THEME_ICONS = { light: Sun, dark: Moon, auto: Smartphone };

/** «روز / شب / مثل گوشی» for this browser (decisions/0284): each press moves to the next choice. */
function ThemeSwitch() {
    const [choice, setChoice] = useState<ThemeChoice>(themeChoice);
    const Icon = THEME_ICONS[choice];
    const next = NEXT_THEME[choice];
    const press = (e: MouseEvent<HTMLButtonElement>) => {
        setThemeChoice(next, e.currentTarget);
        setChoice(next);
    };
    return (
        <button type="button" className="btn-ghost min-h-11 min-w-11" title={`ظاهر: ${THEME_LABELS[choice]} (زدن: ${THEME_LABELS[next]})`} aria-label={`ظاهر: ${THEME_LABELS[choice]}`} onClick={press}>
            <Icon size={18} />
        </button>
    );
}

/** «خروج»: the device's offline «امروز» and its key go first (decisions/0349), then the session. */
function signOut(): void {
    void wipeOfflineCopy().then(() => router.post(route('logout')));
}
