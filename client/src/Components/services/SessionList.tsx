/**
 * «جلسه‌های درمان» on a treatment's page (decisions/0296, owner's decisions 2026-11-09): the one place that says
 * which sessions a treatment has, in order, and which of its actions each one opens. It replaced the visit cards
 * with their forms (decisions/0227, 0287), the per-visit open/closed switches (0288) and the hand-built path for
 * everything a list can say; the server generates the path from this list (domain/services/sessionShape.ts).
 *
 * Since decisions/0316 each session is a card that holds its own settings: what the list says here (name, duration,
 * repeat, window, open actions, starting values) and what the treatment's page hands in through `extra` (conditions
 * before it, advice after it, its lab work, its booking). The order changes by dragging a card or by its arrows
 * (owner 2026-11-12: «drag and drop در کنار دکمه‌ها»; the arrows stay for keyboards). The grip (⋮⋮) drags with a
 * finger too since 2026-11-15 (lib/pointerDrag.ts).
 *
 * A row is not always a visit (decisions/0317, owner 2026-11-12): «درمان همراه» starts another treatment, «کار
 * لابراتوار» places one of the treatment's lab works after the visit above it, «کار مطب» is staff work. Each says
 * whether the next step waits for it («منتظر بمان»); visits always wait.
 *
 * Rules: every treatment edits one ordered list (name, duration, repeat «×n» or «تا پایان درمان», the window after
 * the previous visit); a lone session seen once goes round until the doctor or the desk ends it (decisions/0313,
 * 0315; there is no single/multi shape any more). Every action is open in
 * every session by default (`open: null`); a card records only the exceptions. A new session
 * carries a temporary `new_…` visit the server swaps for a visit of the treatment's own on save: this file never
 * makes a code a person types. A general visit's duration belongs to «نوبت‌های عمومی», so it is shown, not edited.
 * Lives in the `setup` build file with the rest of Components/services (client/src/lib/chunks.ts).
 */
import { useState, type ReactNode } from 'react';
import type { ActionDef, DetailValue } from '@/Components/clinical/types';
import type { TypeRow } from '@/Components/services/TypeEditor';
import { Badge, ChoiceCards, Field, NumberInput, Toggle } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { usePointerDrag } from '@/lib/pointerDrag';
import { STAGE_ROLE_LABELS } from '../../../../shared/processWords';
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, Plus, Trash2, X } from '@/lib/icons';

/** «تا پایان درمان»: repeated until the doctor moves on (the server's UNTIL_END). */
export const UNTIL_END = 'until_end';

/** A visit the page added; the server gives it a visit of the treatment's own (the server's NEW_VISIT_PREFIX). */
const NEW_VISIT = 'new_';

/** One session as the server keeps it (sessionShape.ts `sessionSchema`). */
export interface Session {
    visit: string;
    name: string;
    repeat: number | typeof UNTIL_END;
    gap: { min_days: number; max_days: number } | null;
    /** The open action codes; null = every action (the default). */
    open: string[] | null;
    /** Starting values of some actions, by action code then field: a visit form's presets (decisions/0296). */
    defaults: Record<string, Record<string, DetailValue>>;
    /** What a hand-made stage said beyond the list; kept as it came. */
    stage?: { description?: string; checklist?: string[]; patient_label?: string; patient_text?: string };
    /** Set only when the page changes the visit's duration; written to the visit on save. */
    duration_min?: number;
    /** «جلسه از درمان دیگر» (decisions/0312): starts another treatment instead of booking a visit of this one. */
    /** `maybe`: «اگر پزشک گفت» (decisions/0319): the doctor decides at that step; plan and contract show it «احتمالی». */
    link?: { service: string; wait: boolean; included: boolean; maybe?: true };
    /** «کار لابراتوار» (decisions/0317): one of the treatment's lab works, ordered after the visit above it. */
    lab?: { work: string; wait: boolean };
    /** «کار مطب» (decisions/0317): staff work for a role, due some days after it is made. */
    task?: { role: StaffRole; due_days: number; wait: boolean };
}

/** Who does a «کار مطب» (the server's STAGE_ROLES). */
export type StaffRole = keyof typeof STAGE_ROLE_LABELS;

/** The code prefixes of rows that book no visit (the server's LINK_PREFIX, LAB_PREFIX, TASK_PREFIX). */
const LINK = 'link_';
const LAB = 'lab_';
const TASK = 'task_';

/** Whether a row books a visit of the treatment (the server's `isVisit`). */
export const isVisit = (s: Session) => !s.link && !s.lab && !s.task;

/**
 * The works placed by the list (the server's `labPlacedBySteps`, decisions/0317): each work ordered after the visit
 * above each of its rows, so removing or moving a row moves its order with it.
 */
export function placeLabWorks<W extends { key: string; order_after: string[] }>(sessions: Session[], works: W[]): W[] {
    const after = new Map<string, string[]>();
    sessions.forEach((s, i) => {
        const v = s.lab ? sessions.slice(0, i).reverse().find(isVisit)?.visit : undefined;
        if (s.lab && v) after.set(s.lab.work, [...new Set([...(after.get(s.lab.work) ?? []), v])]);
    });
    return works.map((w) => ({ ...w, order_after: after.get(w.key) ?? [] }));
}

/** Whether a session's visit exists yet (a new one gets its visit when the draft is saved). */
export const isSaved = (s: Pick<Session, 'visit'>) => !s.visit.startsWith(NEW_VISIT);

/** «×۱۸» or «تا پایان درمان»; empty for once. */
export function repeatText(s: Pick<Session, 'repeat'>): string {
    if (s.repeat === UNTIL_END) return 'تا پایان درمان';
    return s.repeat > 1 ? `×${faNum(s.repeat)}` : '';
}

/** The session's duration: the page's change, else its visit's, else the server's default for a new visit. */
const durationOf = (s: Session, types: TypeRow[]) => s.duration_min ?? types.find((t) => t.code === s.visit)?.duration_min ?? 30;

/** A visit that belongs to no treatment («نوبت‌های عمومی»): its duration is edited there. */
const isGeneral = (s: Session, types: TypeRow[]) => types.find((t) => t.code === s.visit)?.service_id === null;

/** A free code with this prefix for a session the page adds. */
function freshCode(sessions: Session[], prefix: string): string {
    let n = 1;
    while (sessions.some((s) => s.visit === `${prefix}${n}`)) n++;
    return `${prefix}${n}`;
}

/** The list moved: the item at `from` now at `to`, the rest in their order. Pure. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
}

/**
 * «مسیر درمان»: the treatment's sessions as cards. Inputs: the sessions, the clinic's visit types (for durations),
 * the treatment's actions (open actions and starting values), `error(path)` for `sessions.*`, and from the page
 * `extra` (more of one session's settings, shown in its open card) and `marks` (badges on its closed card);
 * `onChange` hands back the whole list.
 */
export default function SessionList({ sessions, companions, works, types, actions, error, onChange, extra, marks }: {
    sessions: Session[];
    /** The treatments a linked session may start: the clinic's active ones but this one. */
    companions: Array<{ code: string; name: string }>;
    /** The treatment's lab works a «کار لابراتوار» row may place. */
    works: Array<{ key: string; name: string }>;
    types: TypeRow[];
    actions: ActionDef[];
    error: (path: string) => string | undefined;
    onChange: (sessions: Session[]) => void;
    extra?: (s: Session, i: number) => ReactNode;
    marks?: (s: Session, i: number) => ReactNode;
}) {
    const [open, setOpen] = useState<number | null>(null);
    const setAt = (i: number, patch: Partial<Session>) => onChange(sessions.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    // The open card follows its session wherever it lands.
    const moveTo = (from: number, to: number) => {
        const openVisit = open === null ? null : sessions[open]?.visit;
        const next = moveItem(sessions, from, to);
        if (next === sessions) return;
        onChange(next);
        setOpen(openVisit === null ? null : next.findIndex((s) => s.visit === openVisit));
    };
    const move = (i: number, by: -1 | 1) => moveTo(i, i + by);
    // By the grip with a finger or a mouse (lib/pointerDrag.ts); the arrows stay for keyboards and screen readers.
    const { handle, dragging, over } = usePointerDrag<number>((from, key) => moveTo(from, Number(key)));
    const add = () => {
        onChange([...sessions, { visit: freshCode(sessions, NEW_VISIT), name: 'جلسهٔ تازه', repeat: 1, gap: null, open: null, defaults: {}, duration_min: 30 }]);
        setOpen(sessions.length);
    };
    const addLinked = () => {
        const first = companions[0];
        onChange([...sessions, { visit: freshCode(sessions, LINK), name: first?.name ?? 'درمان همراه', repeat: 1, gap: null, open: null, defaults: {}, link: { service: first?.code ?? '', wait: true, included: false } }]);
        setOpen(sessions.length);
    };
    const addLab = () => {
        const first = works[0];
        if (!first) return;
        onChange([...sessions, { visit: freshCode(sessions, LAB), name: first.name, repeat: 1, gap: null, open: null, defaults: {}, lab: { work: first.key, wait: true } }]);
        setOpen(sessions.length);
    };
    const addTask = () => {
        onChange([...sessions, { visit: freshCode(sessions, TASK), name: 'کار تازه', repeat: 1, gap: null, open: null, defaults: {}, task: { role: 'reception', due_days: 0, wait: true } }]);
        setOpen(sessions.length);
    };
    const remove = (i: number) => {
        onChange(sessions.filter((_, j) => j !== i));
        setOpen(null);
    };
    return (
        <div className="grid gap-3">
            <p className="text-[13px] text-muted">مرحله‌های این درمان به ترتیب. هر جلسه یک نوبت است؛ جلسهٔ تکراری مثل «ویزیت ماهانه» یک بار نوشته می‌شود. با کشیدن کارت یا فلش‌ها ترتیب را عوض کنید؛ با زدن هر کارت تنظیمات همان جلسه باز می‌شود.</p>
            {error('sessions') && <p className="text-[13px] text-bad">{error('sessions')}</p>}
            <ol className="grid gap-2">
                {sessions.map((s, i) => {
                    const problem = ['visit', 'name', 'repeat', 'gap', 'gap.max_days'].map((k) => error(`sessions.${i}.${k}`)).find(Boolean);
                    const summary = s.link ? linkText(s.link) : s.lab ? labText(s.lab) : s.task ? taskText(s.task) : [`${faNum(durationOf(s, types))} دقیقه`, repeatText(s), s.gap && i > 0 ? `${faNum(s.gap.min_days)} تا ${faNum(s.gap.max_days)} روز بعد از قبلی` : ''].filter(Boolean).join(' · ');
                    return (
                        <li key={s.visit} data-drag-item data-drop={i}
                            className={`rounded-xl border bg-surface ${over === String(i) && dragging !== null && dragging !== i ? 'border-brand-500 ring-2 ring-brand-100' : 'border-line'} ${dragging === i ? 'shadow-float' : ''}`}>
                            <div className="flex items-center gap-2 px-3 py-2">
                                <span className="-my-2 -ms-2 inline-flex min-h-11 min-w-9 cursor-grab select-none items-center justify-center text-faint active:cursor-grabbing" title="برای جابه‌جایی بکشید" aria-hidden {...handle(i)}><GripVertical size={18} /></span>
                                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-50 text-[12px] font-semibold text-brand-700">{faNum(i + 1)}</span>
                                <button type="button" className="min-h-11 min-w-0 flex-1 text-right" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                                    <span className="flex flex-wrap items-center gap-2 font-medium">{s.name}{!isVisit(s) && <Badge tone="brand">{KIND_LABELS[s.link ? 'link' : s.lab ? 'lab' : 'task']}</Badge>}{s.link?.maybe && <Badge tone="warn">احتمالی</Badge>}{problem && <Badge tone="warn">ایراد</Badge>}{s.open && <Badge>{faNum(s.open.length)} کار باز</Badge>}{marks?.(s, i)}</span>
                                    <span className="block text-[12px] text-muted">{summary}</span>
                                </button>
                                <button type="button" className="btn-ghost min-h-11 min-w-11 px-2" aria-label={`بالا بردن ${s.name}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                                <button type="button" className="btn-ghost min-h-11 min-w-11 px-2" aria-label={`پایین بردن ${s.name}`} disabled={i === sessions.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                                <ChevronDown size={16} className={`shrink-0 text-faint transition-transform ${open === i ? 'rotate-180' : ''}`} aria-hidden />
                            </div>
                            {open === i && (
                                <div className="grid gap-4 border-t border-line bg-canvas px-3 py-4">
                                    {s.link ? <LinkedFields session={s} link={s.link} companions={companions} error={(k) => error(`sessions.${i}.${k}`)} onChange={(patch) => setAt(i, patch)} />
                                        : s.lab ? <LabFields lab={s.lab} works={works} error={(k) => error(`sessions.${i}.${k}`)} onChange={(patch) => setAt(i, patch)} />
                                        : s.task ? <TaskFields session={s} task={s.task} error={(k) => error(`sessions.${i}.${k}`)} onChange={(patch) => setAt(i, patch)} />
                                        : <SessionFields session={s} first={i === 0} types={types} actions={actions} error={(k) => error(`sessions.${i}.${k}`)} onChange={(patch) => setAt(i, patch)} />}
                                    {extra?.(s, i)}
                                    {(!isVisit(s) || sessions.filter(isVisit).length > 1) && (
                                        <button type="button" className="btn-ghost justify-self-start text-bad" onClick={() => remove(i)}><Trash2 size={16} />حذف این مرحله</button>
                                    )}
                                </div>
                            )}
                        </li>
                    );
                })}
            </ol>
            {/* The one-visit loop of decisions/0313, said where the list is (decisions/0315). */}
            {sessions.filter((x) => isVisit(x) || x.link || x.task?.wait).length === 1 && isVisit(sessions[0]) && sessions[0].repeat === 1 && <p className="text-[12px] text-muted">با یک جلسه، در پایان هر جلسه پزشک «پایان درمان» یا «جلسهٔ دیگر» را می‌زند؛ اگر پایان نزند، نوبت جلسهٔ بعد برای پذیرش کار می‌شود.</p>}
            <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary min-h-11" onClick={add}><Plus size={16} />جلسهٔ تازه</button>
                <button type="button" className="btn-ghost min-h-11" onClick={addTask}><Plus size={16} />کار مطب</button>
                <button type="button" className="btn-ghost min-h-11" onClick={addLab} disabled={!works.length} title={works.length ? undefined : 'اول در «کارهای لابراتواری» پایین همین صفحه کاری بسازید.'}><Plus size={16} />کار لابراتوار</button>
                {companions.length > 0 && <button type="button" className="btn-ghost min-h-11" onClick={addLinked}><Plus size={16} />جلسه از درمان دیگر</button>}
            </div>
        </div>
    );
}

/** The badge of a row that is no visit. */
const KIND_LABELS = { link: 'درمان همراه', lab: 'کار لابراتوار', task: 'کار مطب' } as const;

/** A lab row's one line: whether the next visit waits for the work. */
const labText = (l: NonNullable<Session['lab']>) => (l.wait ? 'جلسهٔ بعد منتظر برگشت کار می‌ماند' : 'جلسهٔ بعد منتظر نمی‌ماند');

/** A staff row's one line: who, when, and whether the path waits. */
const taskText = (t: NonNullable<Session['task']>) => [STAGE_ROLE_LABELS[t.role], t.due_days ? `تا ${faNum(t.due_days)} روز` : 'همان روز', t.wait ? 'مسیر منتظرش می‌ماند' : 'موازی با مرحلهٔ بعد'].join(' · ');

/**
 * A «کار لابراتوار» row (decisions/0317): which of the treatment's lab works it orders after the visit above it, and
 * whether the next visit waits for the work to come back (booking warns staff and stops online booking meanwhile).
 */
function LabFields({ lab, works, error, onChange }: { lab: NonNullable<Session['lab']>; works: Array<{ key: string; name: string }>; error: (k: string) => string | undefined; onChange: (patch: Partial<Session>) => void }) {
    return (
        <>
            <Field label="کدام کار" hint="کار با امضای جلسهٔ بالای این ردیف در «آماده ارسال» ساخته می‌شود. لابراتوار و مرحله‌های امتحانش در «کارهای لابراتواری» است." error={error('lab.work') ?? error('lab')}>
                <select className="input" value={lab.work} onChange={(ev) => onChange({ lab: { ...lab, work: ev.target.value }, name: works.find((w) => w.key === ev.target.value)?.name ?? 'کار لابراتوار' })}>
                    {!works.some((w) => w.key === lab.work) && <option value={lab.work}>کار حذف‌شده</option>}
                    {works.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
                </select>
            </Field>
            <Toggle checked={lab.wait} onChange={(wait) => onChange({ lab: { ...lab, wait } })} label="منتظر بمان: جلسهٔ بعد تا برگشت کار نوبت آنلاین نمی‌گیرد" />
        </>
    );
}

/** A «کار مطب» row (decisions/0317): its words, who does it, in how many days, and whether the path waits for it. */
function TaskFields({ session: s, task, error, onChange }: { session: Session; task: NonNullable<Session['task']>; error: (k: string) => string | undefined; onChange: (patch: Partial<Session>) => void }) {
    const setTask = (patch: Partial<typeof task>) => onChange({ task: { ...task, ...patch } });
    return (
        <>
            <Field label="کار" hint="مثل «سفارش قطعهٔ ایمپلنت» یا «تماس پیگیری فردا»؛ برای نقشش در «کارها» می‌آید." error={error('name')}><input className="input" value={s.name} maxLength={80} onChange={(ev) => onChange({ name: ev.target.value })} /></Field>
            <div className="flex flex-wrap items-end gap-3">
                <Field label="چه کسی">
                    <select className="input" value={task.role} onChange={(ev) => setTask({ role: ev.target.value as StaffRole })}>
                        {Object.entries(STAGE_ROLE_LABELS).filter(([k]) => k !== 'any').map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                </Field>
                <Field label="مهلت (روز)"><NumberInput className="input w-24" value={task.due_days} onChange={(ev) => setTask({ due_days: Math.min(365, Math.max(0, Number(ev.target.value) || 0)) })} /></Field>
            </div>
            <Toggle checked={task.wait} onChange={(wait) => setTask({ wait })} label="منتظر بمان: مرحلهٔ بعد تا انجام این کار باز نمی‌شود" />
            {!task.wait && <p className="text-[12px] text-muted">کنار مرحلهٔ بعد انجام می‌شود؛ با پایان مرحلهٔ بالای این ردیف ساخته می‌شود.</p>}
            {error('task.wait') && <p className="text-[13px] text-bad">{error('task.wait')}</p>}
        </>
    );
}

/** A linked session's one line: whether the path waits for it and who pays. */
const linkText = (l: NonNullable<Session['link']>) => [...(l.maybe ? ['اگر پزشک گفت'] : []), l.wait ? 'ادامهٔ درمان منتظرش می‌ماند' : 'کنار درمان، بدون انتظار', l.included ? 'رایگان، جزو همین درمان' : 'با قیمت خودش'].join(' · ');

/**
 * A «جلسه از درمان دیگر» (decisions/0312, owner's go 2026-11-11): which treatment it starts, whether this treatment's
 * next visit waits for it, and whether it is free. It has its own visits, provider and account, so no duration here.
 */
function LinkedFields({ session: s, link, companions, error, onChange }: {
    session: Session; link: NonNullable<Session['link']>; companions: Array<{ code: string; name: string }>; error: (k: string) => string | undefined; onChange: (patch: Partial<Session>) => void;
}) {
    const setLink = (patch: Partial<typeof link>) => onChange({ link: { ...link, ...patch } });
    return (
        <>
            <Field label="کدام درمان" hint="درمان همراه حساب، درمانگر و نوبت‌های خودش را دارد." error={error('link.service') ?? error('link')}>
                <select className="input" value={link.service} onChange={(ev) => {
                    const name = companions.find((c) => c.code === ev.target.value)?.name;
                    onChange({ link: { ...link, service: ev.target.value }, ...(name ? { name } : {}) });
                }}>
                    <option value="">انتخاب کنید…</option>
                    {companions.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
            </Field>
            <Field label="نام جلسه" error={error('name')}><input className="input" value={s.name} maxLength={80} onChange={(ev) => onChange({ name: ev.target.value })} /></Field>
            <div className="grid gap-2">
                <Toggle checked={link.wait} onChange={(wait) => setLink({ wait })} label="نوبت بعدی این درمان منتظر بماند تا درمان همراه تمام شود" />
                <Toggle checked={link.included} onChange={(included) => setLink({ included })} label="رایگان، جزو همین درمان" />
                <Toggle checked={!!link.maybe} onChange={(on) => setLink({ maybe: on ? true : undefined })} label="اگر پزشک گفت (احتمالی)" />
                {link.maybe && <p className="text-[12px] text-muted">در این مرحله از پزشک پرسیده می‌شود «لازم است؟»؛ تا او «شروع شود» نزند، چیزی شروع و حساب نمی‌شود. در طرح درمان و قرارداد با برچسب «احتمالی» و قیمتش می‌آید.</p>}
                <p className="text-[12px] text-muted">{link.included ? 'قیمت و الحاقیهٔ قرارداد ندارد.' : 'با قیمت خودش در پروندهٔ بیمار می‌آید و الحاقیهٔ قرارداد می‌گیرد.'}</p>
            </div>
        </>
    );
}

/** One session's own settings: name, duration, repeat, window and starting values. */
function SessionFields({ session: s, first, types, actions, error, onChange }: {
    session: Session; first: boolean; types: TypeRow[]; actions: ActionDef[]; error: (k: string) => string | undefined; onChange: (patch: Partial<Session>) => void;
}) {
    const general = isGeneral(s, types);
    const count = typeof s.repeat === 'number' ? s.repeat : 2;
    const mode = s.repeat === UNTIL_END ? 'until_end' : s.repeat > 1 ? 'count' : 'once';
    const setMode = (m: string) => onChange({ repeat: m === 'until_end' ? UNTIL_END : m === 'count' ? Math.max(2, count) : 1 });
    return (
        <>
            <Field label="نام جلسه" error={error('name') ?? error('visit')}><input className="input" value={s.name} maxLength={80} onChange={(ev) => onChange({ name: ev.target.value })} /></Field>
            <Field label="مدت نوبت (دقیقه)" hint={general ? 'ویزیت عمومی است؛ مدتش در «نوبت‌های عمومی» تنظیم می‌شود.' : undefined}>
                <NumberInput className="input w-32" disabled={general} value={durationOf(s, types)} onChange={(ev) => onChange({ duration_min: Math.min(600, Math.max(5, Number(ev.target.value) || 5)) })} />
            </Field>
            <RepeatField mode={mode} count={count} error={error('repeat')} onMode={setMode} onCount={(n) => onChange({ repeat: Math.min(60, Math.max(2, n)) })} />
            <div className="grid gap-2">
                <Toggle checked={!!s.gap} onChange={(on) => onChange({ gap: on ? { min_days: 28, max_days: 35 } : null })} label={first ? 'فاصلهٔ هر بار تکرار' : 'فاصله از جلسهٔ قبل'} />
                {s.gap && (
                    <div className="flex flex-wrap items-end gap-3">
                        <Field label="کمترین (روز)"><NumberInput className="input w-24" value={s.gap.min_days} onChange={(ev) => onChange({ gap: { ...s.gap!, min_days: Math.min(730, Number(ev.target.value) || 0) } })} /></Field>
                        <Field label="بیشترین (روز)" error={error('gap.max_days')}><NumberInput className="input w-24" value={s.gap.max_days} onChange={(ev) => onChange({ gap: { ...s.gap!, max_days: Math.min(730, Number(ev.target.value) || 0) } })} /></Field>
                    </div>
                )}
                <p className="text-[12px] text-muted">پذیرش نوبت این جلسه را در همین بازه پیشنهاد می‌کند.</p>
            </div>
            <SessionActions session={s} actions={actions} onChange={(open) => onChange({ open })} />
            <StartingValues defaults={s.defaults} actions={actions} onChange={(defaults) => onChange({ defaults })} />
        </>
    );
}

/** «یک بار» / «چند بار» with its count / «تا پایان درمان». */
function RepeatField({ mode, count, error, onMode, onCount }: { mode: string; count: number; error?: string; onMode: (m: string) => void; onCount: (n: number) => void }) {
    return (
        <Field label="تکرار" error={error}>
            <div className="grid gap-2">
                <ChoiceCards size="sm" value={mode} onChange={onMode} options={[{ value: 'once', label: 'یک بار' }, { value: 'count', label: 'چند بار' }, { value: 'until_end', label: 'تا پایان درمان' }]} />
                {mode === 'count' && <label className="flex items-center gap-2 text-[13px]"><NumberInput className="input w-24" aria-label="چند بار" value={count} onChange={(ev) => onCount(Number(ev.target.value) || 2)} />بار</label>}
            </div>
        </Field>
    );
}

/**
 * The starting values a visit form left to its session (decisions/0296): named by action, each removable. New
 * values come from the doctor's own and the clinic's defaults; this list only keeps what a form had preset.
 */
function StartingValues({ defaults, actions, onChange }: { defaults: Session['defaults']; actions: ActionDef[]; onChange: (d: Session['defaults']) => void }) {
    const codes = Object.keys(defaults);
    if (!codes.length) return null;
    const drop = (code: string) => onChange(Object.fromEntries(Object.entries(defaults).filter(([c]) => c !== code)));
    return (
        <div className="grid gap-1">
            <p className="text-[13px] font-semibold">مقدار آغازین در این جلسه</p>
            <ul className="flex flex-wrap gap-2">
                {codes.map((code) => {
                    const a = actions.find((x) => x.code === code);
                    const fields = Object.keys(defaults[code]).map((k) => a?.fields.find((f) => f.key === k)?.label ?? k).join('، ');
                    return (
                        <li key={code} className="flex min-h-10 items-center gap-1 rounded-xl border border-line bg-surface px-3 text-[12px]">
                            <span>{a?.label ?? code}: <span className="text-muted">{fields}</span></span>
                            <button type="button" className="btn-ghost min-h-10 min-w-10 px-2" aria-label={`برداشتن مقدار آغازین ${a?.label ?? code}`} onClick={() => drop(code)}><X size={14} /></button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

/**
 * «کارهای این جلسه»: which of the treatment's actions open at the top of this session (owner 2026-11-09: every action
 * is open in every session by default, so only the exceptions are unticked). A closed action stays recordable under
 * «کارهای دیگر» on the session page. «یادداشت» is always open and not listed. Hands back `null` once every action is
 * open again, so the session follows actions added later.
 */
function SessionActions({ session: s, actions, onChange }: { session: Session; actions: ActionDef[]; onChange: (open: string[] | null) => void }) {
    const listed = actions.filter((a) => a.code !== 'note');
    if (!listed.length) return null;
    const isOpen = (code: string) => !s.open || s.open.includes(code);
    const flip = (code: string) => {
        const next = listed.map((a) => a.code).filter((c) => (c === code ? !isOpen(c) : isOpen(c)));
        onChange(next.length === listed.length ? null : next);
    };
    return (
        <fieldset className="grid gap-1">
            <legend className="mb-1 text-[13px] font-semibold">کارهای این جلسه</legend>
            <p className="text-[12px] text-muted">کار بسته در این جلسه زیر «کارهای دیگر» می‌رود و باز هم ثبت می‌شود.</p>
            <div className="flex flex-wrap gap-2">
                {listed.map((a) => (
                    <label key={a.code} className="flex min-h-10 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-[13px]">
                        <input type="checkbox" className="size-4" checked={isOpen(a.code)} onChange={() => flip(a.code)} />{a.label}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}
