/**
 * «کارهای من», the smart inbox (decisions/0272; before it «امروز من», decisions/0150 and 0154): the one page a
 * person starts their day from. It shows the person's open tasks, front-office and back-office, in the
 * server's order (overdue, today, finance, the rest) with each one's patient or lead, assignee, due time and
 * source, and «چرا؟» for those a rule made (decisions/0134); above them, the counters of the list-like
 * exception sources (files without a record, receipts, undelivered messages) the server let this person see,
 * each linking to the page that works it. Notifications are not listed: they are news, not work.
 * A tap on a task opens its page (checklist, subtasks, files); «انجام شد» closes it when nothing is left on it, and
 * the button beside it opens the page where the work is done (decisions/0153), named by that page.
 * Since decisions/0300 (one inbox, owner's go 2026-11-09): a call task dials from its row and asks «نتیجه چه شد؟»
 * (CallButton), every row has «من برمی‌دارم», «جواب نداد» and «لازم نیست» (Components/rare/TaskActions), and
 * «صندوق استثناها», «تکمیل پرونده» and, for the manager, «سلامت داده» are counters above the list.
 * Since decisions/0320 (owner's go 2026-11-13) it is the first tab of «فضای کار» (Components/WorkspaceTabs): clinical
 * work due by today comes first, every automatic task says «چون …», «انجام شد» asks for the result where the task's
 * kind has results (Components/rare/TaskDone), and «ارجاع» hands a task to a colleague with a note.
 * Since decisions/0321 («کمتر خواندن», owner's go 2026-11-13) a row reads in one glance: the title and who it is about,
 * one line of why and when, then labelled buttons only: «انجام شد», the page it opens by that page's name, the call,
 * and «بیشتر» for the rare ones. Each group and counter has its own icon and colour, so it is found by sight; a
 * closed or taken task can be taken back from the toast («برگرداندن»).
 * In the `setup` build file: the list is opened from the menu or «امروز», after the first page has fetched it.
 * Never: decide here who sees what; the server sends only what this person may see.
 */
import { Link, usePage } from '@inertiajs/react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import CallButton from '@/Components/CallButton';
import TaskActions, { type Colleague, type Referral } from '@/Components/rare/TaskActions';
import TaskDone, { blockedReasonOf } from '@/Components/rare/TaskDone';
import WorkspaceTabs from '@/Components/WorkspaceTabs';
import { Card, EmptyState, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum } from '@/lib/format';
import { AlertTriangle, ArrowLeft, Calendar, ClipboardCheck, ClockAlert, CreditCard, Flask, Heartbeat, Hourglass, Inbox, ListCheck, MessageOff, Plus, Receipt, Repeat, Scan, Stethoscope, Wallet } from '@/lib/icons';
import type { SharedProps } from '@/types';
import type { TaskCatalogue } from '@/Components/rare/TaskForm';

const TaskForm = lazy(() => import('@/Components/rare/TaskForm'));

type Rank = 'clinical' | 'overdue' | 'today' | 'finance' | 'rest';

interface Task {
    id: number; kind: string; category: string | null; title: string; body: string | null; due_at: string | null;
    assignee_role: string | null; assignee_staff_id: number | null; assignee_name: string | null; source: string; source_ref: string | null;
    patient_id: number | null; first_name: string | null; last_name: string | null; lead_id: number | null; lead_name: string | null;
    subject_type: string | null; subject_label: string | null; parent_title: string | null;
    checklist_total: number; checklist_done: number; subtasks_open: number;
    /** «جواب نداد» so far (decisions/0300). */
    attempts: number;
    /** The number a call task dials; null for other tasks (server inbox.ts `phoneOf`). */
    phone: string | null;
    rank: Rank;
    action: string;
    /** The words of the button that opens `action`, naming that page; null when it is the task's own page. */
    action_label: string | null;
    rule: { rule_id: number; name: string } | null;
    /** «چون …»: why the records made it; null for one written by hand (server reasons.ts). */
    reason: string | null;
    /** The results «انجام شد» asks for; empty for a plain one. */
    results: string[];
}

/** A list-like exception source: how many, and the page that works them. */
interface Counter {
    key: string; label: string; count: number; action: string;
    route: { name: string; params?: Record<string, string | number> };
}

/**
 * The inbox's ranks, in the server's order (decisions/0272), each with its own icon and colour (decisions/0321): a
 * person who does not read the heading still tells «دیرشده» from «مالی» by sight.
 */
const GROUPS: Array<{ key: Rank; label: string; icon: ReactNode }> = [
    { key: 'clinical', label: 'بالینی، بیمار منتظر است', icon: <Stethoscope size={20} className="text-info" /> },
    { key: 'overdue', label: 'دیرشده', icon: <ClockAlert size={20} className="text-bad" /> },
    { key: 'today', label: 'امروز', icon: <Calendar size={20} className="text-warn" /> },
    { key: 'finance', label: 'مالی، پیش از ادامهٔ درمان', icon: <Wallet size={20} className="text-ok" /> },
    { key: 'rest', label: 'بقیهٔ کارها', icon: <ListCheck size={20} className="text-muted" /> },
];

/** Each counter's icon and colour by its key (decisions/0321); one not listed here gets the plain inbox icon. */
const COUNTER_ICONS: Record<string, ReactNode> = {
    exceptions: <AlertTriangle size={22} className="text-warn" />,
    completion: <ClipboardCheck size={22} className="text-info" />,
    unconfirmed: <Calendar size={22} className="text-warn" />,
    awaiting_payment: <Wallet size={22} className="text-ok" />,
    card_review: <CreditCard size={22} className="text-ok" />,
    receipts: <Receipt size={22} className="text-ok" />,
    unfiled: <Scan size={22} className="text-info" />,
    openings: <Hourglass size={22} className="text-info" />,
    notices: <MessageOff size={22} className="text-bad" />,
    lab_plans: <Flask size={22} className="text-info" />,
    data_health: <Heartbeat size={22} className="text-bad" />,
};

export default function Tasks({ tasks, counters, kind, colleagues, ...catalogue }: { tasks: Task[]; counters: Counter[]; kind: string | null; colleagues: Colleague[] } & TaskCatalogue) {
    const { auth } = usePage<SharedProps>().props;
    const can = (p: string) => auth!.permissions.includes(p);
    const [adding, setAdding] = useState(false);
    const tabs: Array<[string | null, string]> = [[null, 'همه'], ...Object.entries(catalogue.kinds)];
    const groups = GROUPS.map((g) => ({ ...g, tasks: tasks.filter((t) => t.rank === g.key) })).filter((g) => g.tasks.length);
    const me = auth!.clinic?.staffId ?? null;
    const referral: Referral = { colleagues, roles: catalogue.roles };
    return (
        <AppLayout title="کارهای من">
            <WorkspaceTabs />
            <PageHeader
                title="کارهای من"
                subtitle="کارهای شما و نقش شما، به ترتیبی که باید انجام شوند"
                actions={
                    <>
                        {can('tasks.manage') && <Link href={route('tasks.recurring')} className="btn-secondary"><Repeat size={18} />کارهای تکراری</Link>}
                        {can('tasks.manage') && <button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus size={18} />کار جدید</button>}
                    </>
                }
            />
            {counters.length > 0 && <Counters counters={counters} />}
            <div className="mb-3 flex gap-2" role="tablist">
                {tabs.map(([k, label]) => (
                    <Link key={k ?? 'all'} href={route('tasks.index', k ? { kind: k } : {})} role="tab" aria-selected={kind === k} className={`press inline-flex min-h-11 items-center rounded-full border px-4 text-[14px] ${kind === k ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-surface'}`}>{label}</Link>
                ))}
            </div>
            {groups.length ? (
                <div className="grid gap-4">
                    {groups.map((g) => (
                        <Card key={g.key} title={<span className={`flex items-center gap-2 ${g.key === 'overdue' ? 'text-bad' : ''}`}>{g.icon}{g.label} <span className="text-muted">({faNum(g.tasks.length)})</span></span>} padded={false}>
                            <ul className="divide-y divide-line">{g.tasks.map((t) => <TaskRow key={t.id} t={t} late={g.key === 'overdue'} me={me} catalogue={catalogue} canRules={can('processes.manage')} referral={referral} />)}</ul>
                        </Card>
                    ))}
                </div>
            ) : (
                <Card><EmptyState title="کار بازی نیست.">کارهای مراحل درمان، نوبت‌دادن‌ها، پیگیری‌ها، کارهای اداری و کارهایی که قانون‌ها و اطلاعات می‌سازند اینجا جمع می‌شوند.</EmptyState></Card>
            )}
            <Modal open={adding} onClose={() => setAdding(false)} title="کار جدید">
                {adding && <Suspense fallback={<p className="text-muted">در حال باز کردن…</p>}><TaskForm catalogue={catalogue} onDone={() => setAdding(false)} /></Suspense>}
            </Modal>
        </AppLayout>
    );
}

/** The list-like sources as counts, each opening its own page; they stay lists there, not tasks. */
function Counters({ counters }: { counters: Counter[] }) {
    return (
        <ul className="mb-4 grid gap-2 sm:grid-cols-3" aria-label="فهرست‌های منتظر">
            {counters.map((c) => (
                <li key={c.key}>
                    <Link href={route(c.route.name, c.route.params)} className="press flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 hover:border-brand-500">
                        <span className="shrink-0">{COUNTER_ICONS[c.key] ?? <Inbox size={22} className="text-brand-700" />}</span>
                        <span className="min-w-0 flex-1">
                            <span className="block font-medium">{c.label}</span>
                            <span className="text-[13px] text-muted">{c.action}</span>
                        </span>
                        <span className="text-xl font-semibold">{faNum(c.count)}</span>
                    </Link>
                </li>
            ))}
        </ul>
    );
}

/** Who works the task: you, a named colleague, a role's pool, or nobody yet. */
function assigneeOf(t: Task, me: number | null, roles: Record<string, string>): string {
    if (t.assignee_staff_id) return t.assignee_staff_id === me ? 'شما' : (t.assignee_name ?? 'یک همکار');
    if (t.assignee_role) return roles[t.assignee_role] ?? t.assignee_role;
    return 'بدون مسئول';
}

/**
 * One task (decisions/0321): its title and who it is about, one line of why and when, and labelled buttons only:
 * «انجام شد» (or, for a treatment stage, the words that say how it closes), the page it is worked on, the call, then
 * the row's own actions with the rare ones under «بیشتر».
 */
function TaskRow({ t, late, me, catalogue, canRules, referral }: { t: Task; late: boolean; me: number | null; catalogue: TaskCatalogue; canRules: boolean; referral: Referral }) {
    // A process stage's own task closes with the stage's outcome on the record, never by a tick (decisions/0267).
    const stage = t.source === 'process' && /^stage:\d+$/.test(t.source_ref ?? '');
    const who = t.patient_id ? `${t.first_name ?? ''} ${t.last_name ?? ''}`.trim() : (t.lead_name ? `متقاضی: ${t.lead_name}` : t.subject_type ? `${catalogue.subjects[t.subject_type]}${t.subject_label ? `: ${t.subject_label}` : ''}` : null);
    const assignee = assigneeOf(t, me, catalogue.roles);
    // «انجام شد» folds the row away at once and the request goes on; a refusal brings it back (owner's decisions
    // 2026-11-15). app.css's `fold-away` also hides the folded row's buttons from the keyboard (frontend review,
    // 2026-11-15); its one child carries the padding.
    const [folded, setFolded] = useState(false);
    const fold = { onClosing: () => setFolded(true), onRefused: () => setFolded(false) };
    return (
        <li aria-hidden={folded} data-done={folded} className="fold-away">
            <div>
                <div className="grid gap-2 px-4 py-4 text-[14px] sm:px-5">
                    <div>
                        <Link href={route('tasks.show', t.id)} className="text-[15px] font-semibold hover:text-brand-700">{t.title}</Link>
                        {who && (t.patient_id ? <Link href={route('patients.show', t.patient_id)} className="ms-2 text-ink hover:text-brand-700">{who}</Link> : <span className="ms-2">{who}</span>)}
                        {t.parent_title && <p className="text-[13px] text-faint">زیرکارِ «{t.parent_title}»</p>}
                        {t.body && <p className="line-clamp-2 text-muted">{t.body}</p>}
                    </div>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                        {t.due_at && <span className={late ? 'font-semibold text-bad' : ''}>مهلت {faDate(t.due_at)}</span>}
                        {t.reason && (
                            // «چون …» (decisions/0320); a rule's task links to its rule (decisions/0134).
                            t.rule && canRules ? <Link href={route('automation.index')} className="hover:text-brand-700">{t.reason}</Link> : <span>{t.reason}</span>
                        )}
                        {assignee !== 'شما' && <span>با {assignee}</span>}
                        {t.checklist_total > 0 && <span className="inline-flex items-center gap-1"><ListCheck size={14} />{faNum(t.checklist_done)} از {faNum(t.checklist_total)}</span>}
                        {t.attempts > 0 && <span>{faNum(t.attempts)} بار جواب نداد</span>}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                        {stage
                            ? <span className="text-[13px] text-muted">با ثبت نتیجهٔ مرحله در پروندهٔ بیمار بسته می‌شود.</span>
                            : <TaskDone taskId={t.id} results={t.results} blockedReason={blockedReasonOf(t.checklist_total - t.checklist_done, t.subtasks_open)} className="btn-primary min-h-11 px-4" fold={fold} />}
                        {t.action_label && <Link href={t.action} className="btn-secondary min-h-11 px-4"><ArrowLeft size={18} />{t.action_label}</Link>}
                        {t.phone && <CallButton number={t.phone} patientId={t.patient_id ?? undefined} leadId={t.lead_id ?? undefined} className="btn-secondary min-h-11 px-4" />}
                        <TaskActions task={t} me={me} stage={stage} call={!!t.phone} referral={referral} fold />
                    </div>
                </div>
            </div>
        </li>
    );
}
