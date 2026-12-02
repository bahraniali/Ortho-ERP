/**
 * «کارهای تیم» (decisions/0154; the third tab of «فضای کار» and renamed from «کارهای همه» by decisions/0320): the
 * manager's board of everyone's open, late and today's tasks, one line per person (even with nothing, so the free ones
 * show) and per role pool, and a tap to move a task to someone else. Since decisions/0320 (owner's go 2026-11-13) it
 * opens with «نیازمند مداخله» (what nobody will pick up on their own) and the clinic's follow-up measures over the last
 * 30 days, read from the records (server domain/tasks/oversight.ts); no target is shown until the pilot.
 * Since decisions/0324 (owner's go 2026-11-13) a person's line has «انتقال همهٔ کارها» (everything they hold, to one or
 * several colleagues or back to everyone of the role; switching a colleague off in settings opens it, `?move=1`) and
 * «مرخصی» (from a day to a day, with a stand-in); the leaves under way or to come are listed with «پایان مرخصی».
 * Only for `tasks.oversee`; the server checks every move.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import WorkspaceTabs from '@/Components/WorkspaceTabs';
import AppLayout from '@/Layouts/AppLayout';
import { addDays, faDate, faDay, faNum } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { Calendar, Move, Users } from '@/lib/icons';

interface Line { key: string; staff_id: number | null; role: string | null; label: string; open: number; late: number; today: number }
interface Row { id: number; title: string; kind: string; category: string | null; due_at: string | null; assignee_role: string | null; assignee_staff_id: number | null; first_name: string | null; last_name: string | null }
interface Measures { days: number; first_action_minutes: number | null; on_time_percent: number | null; leads_without_next: number; done: number; dropped: number }
interface Need { key: string; label: string; count: number; items: Array<{ id: number; title: string; url: string }>; url: string }
interface Absence { id: number; staff_id: number; from_day: string; to_day: string; note: string | null; name: string; stand_in: string | null }
interface Held { tasks: number; leads: number; series: number }
interface Props {
    absences: Absence[];
    /** What «انتقال همهٔ کارها» would move for the selected person; null for a pool line. */
    held: Held | null;
    measures: Measures;
    needs: Need[];
    lines: Line[];
    line: string | null;
    tasks: Row[];
    people: Array<{ id: number; role: string; name: string }>;
    roles: Record<string, string>;
    categories: Record<string, { kind: string; label: string }>;
}

export default function Team({ absences, held, measures, needs, lines, line, tasks, people, roles, categories }: Props) {
    const [moving, setMoving] = useState<Row | null>(null);
    const selected = lines.find((l) => l.key === line);
    const person = selected?.staff_id ? selected : null;
    // Switching a colleague off in settings lands here with `?move=1`: the hand-over opens at once.
    const [handing, setHanding] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('move') === '1' && !!person);
    const [leave, setLeave] = useState(false);
    return (
        <AppLayout title="کارهای تیم" wide>
            <WorkspaceTabs />
            <PageHeader title="کارهای تیم" subtitle="حجم کار هر نفر و هر نقش؛ با یک لمس کار را به نفر دیگری بدهید." />
            <div className="mb-4 grid gap-4 lg:grid-cols-2">
                <Needs needs={needs} />
                <MeasureCard m={measures} />
            </div>
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {lines.map((l) => (
                    <Link key={l.key} href={route('tasks.team', { line: l.key })} preserveScroll className={`press rounded-xl border p-3 text-right ${l.key === line ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>
                        <p className="truncate font-medium">{l.label}</p>
                        {l.staff_id && l.role && <p className="text-[12px] text-muted">{roles[l.role]}</p>}
                        <p className="mt-1 flex flex-wrap gap-2 text-[12px]">
                            <span>{faNum(l.open)} باز</span>
                            {l.late > 0 && <span className="font-medium text-bad">{faNum(l.late)} دیرشده</span>}
                            {l.today > 0 && <span className="text-brand-700">{faNum(l.today)} امروز</span>}
                        </p>
                    </Link>
                ))}
            </div>
            {absences.length > 0 && <Absences absences={absences} />}
            <Card
                title={selected ? `کارهای ${selected.label}` : 'کارها'}
                padded={false}
                actions={person && (
                    <span className="flex flex-wrap gap-2">
                        <button type="button" className="btn-secondary min-h-11" onClick={() => setHanding(true)}><Users size={18} />انتقال همهٔ کارها</button>
                        <button type="button" className="btn-ghost min-h-11" onClick={() => setLeave(true)}><Calendar size={18} />مرخصی</button>
                    </span>
                )}
            >
                {tasks.length ? (
                    <ul className="divide-y divide-line">
                        {tasks.map((t) => (
                            <li key={t.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                                <div className="min-w-0 flex-1">
                                    <Link href={route('tasks.show', t.id)} className="font-medium hover:text-brand-700">{t.title}</Link>
                                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                                        {t.first_name && <span className="text-ink">{t.first_name} {t.last_name}</span>}
                                        {t.category && <Badge>{categories[t.category]?.label}</Badge>}
                                        {t.due_at && <span className={new Date(t.due_at).getTime() < Date.now() ? 'font-medium text-bad' : ''}>مهلت {faDate(t.due_at)}</span>}
                                    </p>
                                </div>
                                <button type="button" className="btn-secondary min-h-10 px-3 text-[13px]" onClick={() => setMoving(t)}><Move size={16} />جابه‌جایی</button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <EmptyState title="کار بازی نیست." />
                )}
            </Card>
            {handing && person && <HandOver person={person} held={held} people={people.filter((p) => p.id !== person.staff_id)} roles={roles} onClose={() => setHanding(false)} />}
            {leave && person && <LeaveForm person={person} people={people.filter((p) => p.id !== person.staff_id)} roles={roles} onClose={() => setLeave(false)} />}
            <Modal open={!!moving} onClose={() => setMoving(null)} title={moving ? `«${moving.title}» برای چه کسی؟` : ''}>
                {moving && (
                    <div className="grid gap-4">
                        <ChoiceCards columns={2} value={moving.assignee_staff_id} onChange={(v) => router.post(route('tasks.assign', moving.id), { staff_id: v }, { preserveScroll: true, onSuccess: () => setMoving(null) })} options={people.map((p) => ({ value: p.id, label: p.name, hint: roles[p.role] }))} />
                        <p className="text-[13px] text-muted">یا به همهٔ یک نقش:</p>
                        <ChoiceCards size="sm" columns={3} value={moving.assignee_staff_id ? null : moving.assignee_role} onChange={(v) => router.post(route('tasks.assign', moving.id), { role: v }, { preserveScroll: true, onSuccess: () => setMoving(null) })} options={Object.entries(roles).map(([value, label]) => ({ value, label }))} />
                    </div>
                )}
            </Modal>
        </AppLayout>
    );
}

/** «نیازمند مداخله»: the lines that have something, each with a few by name and the page that holds them all. */
function Needs({ needs }: { needs: Need[] }) {
    return (
        <Card title="نیازمند مداخله">
            {needs.length ? (
                <ul className="grid gap-3">
                    {needs.map((n) => (
                        <li key={n.key}>
                            <p className="flex items-center justify-between gap-2">
                                <span className="font-medium">{n.label} <span className="text-bad">({faNum(n.count)})</span></span>
                                <Link href={n.url} className="text-[13px] text-brand-700">همه</Link>
                            </p>
                            <ul className="mt-1 grid gap-0.5 text-[13px]">
                                {n.items.map((i) => <li key={i.id}><Link href={i.url} className="text-muted hover:text-brand-700">{i.title}</Link></li>)}
                            </ul>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-[13px] text-muted">کار بی‌مسئول، کار خیلی دیرشده یا متقاضی بی‌اقدام بعدی نیست.</p>
            )}
        </Card>
    );
}

/** Minutes as the manager reads them: minutes under an hour, hours under a day, else days. */
const span = (min: number) => (min < 60 ? `${faNum(min)} دقیقه` : min < 1440 ? `${faNum(Math.round(min / 60))} ساعت` : `${faNum(Math.round(min / 1440))} روز`);

/** The follow-up measures of the last days, each «—» while there is nothing to measure. */
function MeasureCard({ m }: { m: Measures }) {
    const rows: Array<[string, string, string]> = [
        ['تا اولین اقدام', m.first_action_minutes === null ? '—' : span(m.first_action_minutes), 'میانهٔ زمان از ساخت کار تا اولین اقدام یک نفر روی آن'],
        ['انجام به‌موقع', m.on_time_percent === null ? '—' : `${faNum(m.on_time_percent)}٪`, 'از کارهای مهلت‌دار که یک نفر بست'],
        ['متقاضی بی‌اقدام بعدی', faNum(m.leads_without_next), 'باز، بی‌روز پیگیری و بی‌کار باز'],
        ['انجام شد / لازم نبود', `${faNum(m.done)} / ${faNum(m.dropped)}`, 'کارهای ساخته‌شده در همین بازه'],
    ];
    return (
        <Card title={`پیگیری‌ها در ${faNum(m.days)} روز گذشته`}>
            <dl className="grid grid-cols-2 gap-3">
                {rows.map(([k, v, hint]) => (
                    <div key={k}>
                        <dt className="text-[12px] text-muted">{k}</dt>
                        <dd className="text-lg font-semibold">{v}</dd>
                        <dd className="text-[11px] text-faint">{hint}</dd>
                    </div>
                ))}
            </dl>
        </Card>
    );
}

/** The leaves under way or to come, each with who covers and «پایان مرخصی» (the work comes back at once). */
function Absences({ absences }: { absences: Absence[] }) {
    return (
        <Card title="مرخصی‌ها" className="mb-4" padded={false}>
            <ul className="divide-y divide-line">
                {absences.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[14px] sm:px-5">
                        <span className="min-w-0 flex-1">
                            <span className="font-medium">{a.name}</span>
                            <span className="text-muted"> از {faDay(a.from_day)} تا {faDay(a.to_day)}، کارها با {a.stand_in ?? 'همهٔ نقش'}</span>
                            {a.note && <span className="block text-[13px] text-muted">{a.note}</span>}
                        </span>
                        <button type="button" className="btn-ghost min-h-11" onClick={() => router.post(route('tasks.absences.end', a.id), {}, { preserveScroll: true })}>پایان مرخصی</button>
                    </li>
                ))}
            </ul>
        </Card>
    );
}

/**
 * «انتقال همهٔ کارها»: what the person holds, the colleagues who take it (several share it, one patient or enquiry to
 * one person), or none: back to everyone of the role, the owner's default (decisions/0324).
 */
function HandOver({ person, held, people, roles, onClose }: { person: Line; held: Held | null; people: Props['people']; roles: Record<string, string>; onClose: () => void }) {
    const [to, setTo] = useState<number[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const send = () => {
        setBusy(true);
        router.post(route('tasks.move_all', person.staff_id!), { to }, { preserveScroll: true, onSuccess: onClose, onError: (e) => setError(Object.values(e)[0] ?? 'ثبت نشد.'), onFinish: () => setBusy(false) });
    };
    const parts = held ? [held.tasks && `${faNum(held.tasks)} کار باز`, held.leads && `${faNum(held.leads)} متقاضی`, held.series && `${faNum(held.series)} کار تکراری`].filter(Boolean) : [];
    return (
        <Modal open onClose={onClose} title={`انتقال همهٔ کارهای ${person.label}`}>
            <div className="grid gap-4">
                <p className="text-[14px]">{parts.length ? `${parts.join('، ')} منتقل می‌شود.` : 'این همکار کار بازی ندارد.'}</p>
                <Field label="به چه کسانی؟" hint="اگر چند نفر را بزنید، کارها نوبتی بین آن‌ها پخش می‌شود و کارهای هر بیمار یا متقاضی پیش یک نفر می‌ماند. اگر کسی را نزنید، کارها برای همهٔ نقش می‌شود." error={error ?? undefined}>
                    <ChoiceCards multiple allowEmpty columns={2} value={to} onChange={(v: number[]) => setTo(v)} options={people.map((p) => ({ value: p.id, label: p.name, hint: roles[p.role] }))} />
                </Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary min-h-11" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary min-h-11" disabled={busy || !parts.length} onClick={send}>{to.length ? `انتقال به ${faNum(to.length)} نفر` : 'برگرداندن به همهٔ نقش'}</button>
                </div>
            </div>
        </Modal>
    );
}

/** «مرخصی»: from a day to a day and who covers; with nobody, the work goes to everyone of the role (decisions/0324). */
function LeaveForm({ person, people, roles, onClose }: { person: Line; people: Props['people']; roles: Record<string, string>; onClose: () => void }) {
    const form = useForm({ from_day: todayIso(), to_day: addDays(todayIso(), 7), stand_in_staff_id: null as number | null, note: '' });
    return (
        <Modal open onClose={onClose} title={`مرخصی ${person.label}`}>
            <div className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="از روز" error={form.errors.from_day}><JalaliDateInput value={form.data.from_day} onChange={(v) => form.setData('from_day', v)} maxYear={1410} /></Field>
                    <Field label="تا روز" error={form.errors.to_day}><JalaliDateInput value={form.data.to_day} onChange={(v) => form.setData('to_day', v)} maxYear={1410} /></Field>
                </div>
                <Field label="جانشین" hint="در روزهای مرخصی کارهای باز و کارهای تازهٔ این همکار به جانشین می‌رسد و بعد از مرخصی، آنچه جانشین برنداشته، برمی‌گردد. بدون جانشین، کارها برای همهٔ نقش می‌شود." error={form.errors.stand_in_staff_id}>
                    <ChoiceCards allowEmpty columns={2} value={form.data.stand_in_staff_id} onChange={(v: number | null) => form.setData('stand_in_staff_id', v)} options={people.map((p) => ({ value: p.id, label: p.name, hint: roles[p.role] }))} />
                </Field>
                <Field label="یادداشت (اختیاری)" error={form.errors.note}><input className="input" value={form.data.note} maxLength={200} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary min-h-11" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={() => form.post(route('tasks.absences.store', person.staff_id!), { preserveScroll: true, onSuccess: onClose })}>ثبت مرخصی</button>
                </div>
            </div>
        </Modal>
    );
}
