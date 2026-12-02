/**
 * One task's page (decisions/0150): what it is about, its checklist (tick as you go), its subtasks
 * with their own assignee, and its files (sealed on the server; opening one is audited there).
 * A closed task stays readable as the record of the work. Since decisions/0300 it also shows its history (who took
 * it, each «جواب نداد» with its note, why it was «لازم نیست»), dials a call task's number and offers the same row
 * actions as «کارهای من». Since decisions/0320 it says why the records made it («چون …»), asks for the result when its
 * kind has results, keeps the result once closed, and offers «ارجاع» (a colleague or a role, with a note in the history).
 */
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useRef, useState } from 'react';
import CallButton from '@/Components/CallButton';
import JalaliDateInput from '@/Components/JalaliDateInput';
import TaskActions, { type Colleague } from '@/Components/rare/TaskActions';
import TaskDone, { blockedReasonOf } from '@/Components/rare/TaskDone';
import WorkspaceTabs from '@/Components/WorkspaceTabs';
import { Badge, Card, ChoiceCards, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faDateTime, faNum } from '@/lib/format';
import { uploadFile } from '@/lib/http';
import { ArrowLeft, Paperclip, Plus, Trash2 } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Props {
    /** Where «انجام» opens (decisions/0153), and the action that closes the task when saved there. */
    action: string | null;
    /** The words of that button: where it goes (decisions/0321); null when it is this page. */
    action_label: string | null;
    done_when: string | null;
    task: { id: number; kind: string; category: string | null; title: string; body: string | null; status: string; due_at: string | null; source: string; attempts: number; drop_reason: string | null; result: string | null; assignee_role: string | null; assignee_staff_id: number | null; done_at: string | null; created_at: string };
    can_work: boolean;
    /** «چون …»: why the records made it; null for one written by hand (decisions/0320). */
    reason: string | null;
    /** The results «انجام شد» asks for; empty for a plain one. */
    results: string[];
    /** Who «ارجاع» can reach. */
    colleagues: Colleague[];
    /** A treatment stage's own task: only the stage's outcome on the record closes it (decisions/0267). */
    stage_task: boolean;
    patient: { id: number; name: string } | null;
    lead: { id: number; name: string; mobile: string | null } | null;
    parent: { id: number; title: string; status: string } | null;
    subject: { type: string; label: string; name: string } | null;
    checklist: Array<{ id: number; label: string; done_at: string | null }>;
    subtasks: Array<{ id: number; title: string; status: string; assignee_role: string | null; due_at: string | null }>;
    files: Array<{ id: number; name: string; mime: string; size: number; created_at: string }>;
    /** Claims, unanswered calls and the reason it was dropped (decisions/0300). */
    notes: Array<{ id: number; kind: 'claimed' | 'no_answer' | 'dropped' | 'referred' | 'reopened' | 'released' | 'moved'; body: string | null; created_at: string; by: string | null }>;
    /** «لازم نیست» may close it (not a running treatment stage's own task). */
    droppable: boolean;
    /** The number a call task dials. */
    phone: string | null;
    roles: Record<string, string>;
    kinds: Record<string, string>;
    categories: Record<string, { kind: string; label: string }>;
}

export default function TaskShow(p: Props) {
    const { auth } = usePage<SharedProps>().props;
    const { task } = p;
    const open = task.status === 'open';
    return (
        <AppLayout title={task.title}>
            <WorkspaceTabs />
            <PageHeader
                title={task.title}
                subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone={task.kind === 'back' ? 'gray' : 'brand'}>{p.kinds[task.kind]}</Badge>{task.category && <Badge>{p.categories[task.category]?.label}</Badge>}{task.assignee_role && <span>برای {p.roles[task.assignee_role]}</span>}{task.due_at && <span>مهلت {faDate(task.due_at)}</span>}</span>}
                actions={open && p.can_work && (
                    <>
                        {!p.stage_task && <TaskDone taskId={task.id} results={p.results} blockedReason={blockedReasonOf(p.checklist.filter((i) => !i.done_at).length, p.subtasks.filter((s) => s.status === 'open').length)} className="btn-primary min-h-11" />}
                        {p.action && p.action_label && <Link href={p.action} className="btn-secondary min-h-11"><ArrowLeft size={18} />{p.action_label}</Link>}
                    </>
                )}
            />
            <div className="grid gap-4 lg:grid-cols-2">
                <Card title="دربارهٔ کار">
                    <dl className="grid gap-2 text-[14px]">
                        {p.patient && <Row k="بیمار"><Link href={route('patients.show', p.patient.id)} className="font-medium text-brand-700">{p.patient.name}</Link></Row>}
                        {p.lead && <Row k="متقاضی">{p.lead.name}</Row>}
                        {p.subject && <Row k={p.subject.label}>{p.subject.name}</Row>}
                        {p.reason && <Row k="چرا">{p.reason}</Row>}
                        {p.parent && <Row k="زیرکارِ"><Link href={route('tasks.show', p.parent.id)} className="text-brand-700">{p.parent.title}</Link></Row>}
                        {p.done_when && <Row k="بسته می‌شود با">{p.done_when}</Row>}
                        {p.stage_task && <Row k="بسته می‌شود با">ثبت نتیجهٔ همین مرحله در پروندهٔ بیمار</Row>}
                        <Row k="وضعیت">{open ? 'باز' : task.status === 'dropped' ? `لازم نبود ${faDateTime(task.done_at)}` : `بسته شد ${faDateTime(task.done_at)}`}</Row>
                        {task.drop_reason && <Row k="دلیل">{task.drop_reason}</Row>}
                        {task.result && <Row k="نتیجه">{task.result}</Row>}
                        {task.attempts > 0 && <Row k="تلاش‌ها">{faNum(task.attempts)} بار جواب نداد</Row>}
                    </dl>
                    {task.body && <p className="mt-3 whitespace-pre-line text-[14px] text-muted">{task.body}</p>}
                    {open && p.can_work && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                            {p.phone && <CallButton number={p.phone} patientId={p.patient?.id} leadId={p.lead?.id} className="btn-secondary min-h-9 px-3 text-[13px]" />}
                            <TaskActions task={task} me={auth!.clinic?.staffId ?? null} stage={!p.droppable} call={!!p.phone} referral={{ colleagues: p.colleagues, roles: p.roles }} />
                        </div>
                    )}
                </Card>
                {p.notes.length > 0 && <History notes={p.notes} />}
                <Checklist {...p} open={open} />
                <Subtasks {...p} open={open && !p.parent && auth!.permissions.includes('tasks.manage')} />
                <Files {...p} open={open} />
            </div>
        </AppLayout>
    );
}

const NOTE_WORDS: Record<Props['notes'][number]['kind'], string> = { claimed: 'برداشت', no_answer: 'جواب نداد', dropped: 'لازم نیست', referred: 'ارجاع', reopened: 'دوباره باز شد', released: 'به نقش برگشت', moved: 'با همهٔ کارهای یک همکار منتقل شد' };

/** What happened on the task besides its closing, oldest first. */
function History({ notes }: { notes: Props['notes'] }) {
    return (
        <Card title="سابقهٔ کار">
            <ul className="grid gap-2 text-[14px]">
                {notes.map((n) => (
                    <li key={n.id}>
                        <span className="font-medium">{NOTE_WORDS[n.kind]}</span>
                        <span className="text-[12px] text-muted"> · {n.by ?? 'خودکار'} · {faDateTime(n.created_at)}</span>
                        {n.body && <p className="text-muted">{n.body}</p>}
                    </li>
                ))}
            </ul>
        </Card>
    );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
    return <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted">{k}</dt><dd className="min-w-0">{children}</dd></div>;
}

function Checklist({ task, checklist, open }: Props & { open: boolean }) {
    const form = useForm({ label: '' });
    const tick = (id: number, done: boolean) => router.post(route('tasks.checklist.toggle', [task.id, id]), { done }, { preserveScroll: true });
    return (
        <Card title="چک‌لیست">
            {checklist.length ? (
                <ul className="grid gap-1">
                    {checklist.map((i) => (
                        <li key={i.id} className="flex items-center gap-2">
                            <label className="flex min-h-10 flex-1 items-center gap-2">
                                <input type="checkbox" className="size-5" checked={!!i.done_at} disabled={!open} onChange={(e) => tick(i.id, e.target.checked)} />
                                <span className={i.done_at ? 'text-muted line-through' : ''}>{i.label}</span>
                            </label>
                            {open && <button type="button" className="btn-ghost min-h-10 px-2" aria-label="حذف" onClick={() => router.delete(route('tasks.checklist.destroy', [task.id, i.id]), { preserveScroll: true })}><Trash2 size={16} /></button>}
                        </li>
                    ))}
                </ul>
            ) : <p className="text-[13px] text-muted">چک‌لیستی ندارد.</p>}
            {open && (
                <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); form.post(route('tasks.checklist.store', task.id), { preserveScroll: true, onSuccess: () => form.reset() }); }}>
                    <input className="input flex-1" placeholder="مورد تازه" aria-label="مورد تازهٔ چک‌لیست" value={form.data.label} onChange={(e) => form.setData('label', e.target.value)} />
                    <button type="submit" className="btn-secondary" disabled={form.processing} aria-label="افزودن به چک‌لیست"><Plus size={16} /></button>
                </form>
            )}
            {form.errors.label && <p className="mt-1 text-[12px] text-bad">{form.errors.label}</p>}
        </Card>
    );
}

function Subtasks({ task, subtasks, roles, open }: Props & { open: boolean }) {
    const [adding, setAdding] = useState(false);
    const form = useForm({ title: '', role: null as string | null, due_day: '' });
    return (
        <Card title="زیرکارها" actions={open && !adding && <button type="button" className="btn-secondary" onClick={() => setAdding(true)}><Plus size={16} />زیرکار</button>}>
            {subtasks.length ? (
                <ul className="divide-y divide-line">
                    {subtasks.map((s) => (
                        <li key={s.id} className="flex items-center gap-2 py-2">
                            <Link href={route('tasks.show', s.id)} className={`flex-1 ${s.status === 'open' ? 'font-medium' : 'text-muted line-through'}`}>{s.title}</Link>
                            {s.assignee_role && <Badge>{roles[s.assignee_role]}</Badge>}
                            {s.due_at && <span className="text-[12px] text-muted">{faDate(s.due_at)}</span>}
                        </li>
                    ))}
                </ul>
            ) : !adding && <p className="text-[13px] text-muted">زیرکاری ندارد. کار اصلی تا بسته شدن زیرکارها باز می‌ماند.</p>}
            {adding && (
                <div className="mt-3 grid gap-3">
                    <Field label="عنوان" error={form.errors.title}><input className="input" autoFocus value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
                    <Field label="برای نقش"><ChoiceCards size="sm" allowEmpty value={form.data.role} onChange={(v) => form.setData('role', v)} options={Object.entries(roles).map(([value, label]) => ({ value, label }))} /></Field>
                    <Field label="مهلت"><JalaliDateInput optional value={form.data.due_day} onChange={(v) => form.setData('due_day', v)} maxYear={1410} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('tasks.subtasks.store', task.id), { preserveScroll: true, onSuccess: () => { form.reset(); setAdding(false); } })}>ثبت</button>
                    </div>
                </div>
            )}
        </Card>
    );
}

function Files({ task, files, open }: Props & { open: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const send = async (file: File) => {
        setBusy(true);
        setError(null);
        try {
            await uploadFile(route('tasks.files.store', { task: task.id, name: file.name }), file);
            router.reload({ only: ['files'] });
        } catch (e) {
            setError(e instanceof Error ? e.message : 'فایل فرستاده نشد.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card title="پیوست‌ها" actions={open && <button type="button" className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}><Paperclip size={16} />افزودن</button>}>
            <input ref={input} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); e.target.value = ''; }} />
            {files.length ? (
                <ul className="grid gap-1">
                    {files.map((f) => <li key={f.id}><a href={route('tasks.files.show', [task.id, f.id])} target="_blank" rel="noreferrer" className="text-brand-700">{f.name}</a> <span className="text-[12px] text-muted">{faDate(f.created_at)}</span></li>)}
                </ul>
            ) : <p className="text-[13px] text-muted">پیوستی ندارد.</p>}
            {error && <p className="mt-1 text-[12px] text-bad">{error}</p>}
        </Card>
    );
}
