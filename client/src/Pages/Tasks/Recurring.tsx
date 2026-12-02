/**
 * «کارهای تکراری» (decisions/0151): the clinic's repeated work, written once. Each occurrence
 * becomes a task in «کارها» with its own copy of the checklist; a late one is told to its person,
 * then to the manager (the hours are in «تنظیمات ← اعلان‌ها»). Below them, the checks that make tasks
 * from the clinic's records (decisions/0152). Above them, «کارهای آماده»: an orthodontic clinic's usual
 * repeated work, added with one tap (decisions/0155).
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import TimeInput from '@/Components/TimeInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import RemindersLink from '@/Components/rare/RemindersLink';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum } from '@/lib/format';
import { JALALI_MONTHS } from '@/lib/jalali';
import { Pencil, Plus, Trash2 } from '@/lib/icons';

interface Series {
    id: number; title: string; body: string | null; kind: string; category: string | null; subject_type: string | null; subject_label: string | null; assignee_role: string | null;
    checklist: string[]; done_when: string | null; frequency: string; every: number; weekday: number | null; month_day: number | null; anchor_month: number | null; workdays_only: number; due_min: number; lead_days: number; next_on: string; is_active: number;
}
interface DataCheck { key: string; label: string; hint: string; bounds: { label: string; min: number; max: number } | null; enabled: boolean; role: string | null; days: number | null }
interface Recipe { key: string; group: string; title: string; suggested: boolean; added: boolean }
interface Props {
    series: Series[];
    checks: DataCheck[];
    recipes: Recipe[];
    recipeGroups: Record<string, string>;
    frequencies: Record<string, string>;
    roles: Record<string, string>;
    kinds: Record<string, string>;
    categories: Record<string, { kind: string; label: string }>;
    subjects: Record<string, string>;
    actions: Record<string, { label: string; patient: boolean }>;
}

/** Weekdays as the server counts them (Sunday = 0), in the Iranian week's order. */
const WEEKDAYS: Array<[number, string]> = [[6, 'شنبه'], [0, 'یکشنبه'], [1, 'دوشنبه'], [2, 'سه‌شنبه'], [3, 'چهارشنبه'], [4, 'پنجشنبه'], [5, 'جمعه']];
/** Subjects a series names by label (a series outlives a supplier or a person). */
const LABELLED = ['device', 'account', 'lease', 'other'];

function repeatLabel(s: Series): string {
    const every = s.every > 1 ? `هر ${faNum(s.every)} ` : 'هر ';
    if (s.frequency === 'daily') return `${every}روز${s.workdays_only ? '، روزهای کاری' : ''}`;
    if (s.frequency === 'weekly') return `${every}هفته، ${WEEKDAYS.find(([d]) => d === s.weekday)?.[1] ?? ''}`;
    const month = s.anchor_month ? ` ${JALALI_MONTHS[s.anchor_month - 1]}` : '';
    return `${s.every === 12 ? 'هر سال' : `${every}ماه`}، روز ${faNum(s.month_day)}${month}`;
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export default function Recurring(p: Props) {
    const [editing, setEditing] = useState<Series | 'new' | null>(null);
    return (
        <AppLayout title="کارهای تکراری">
            <PageHeader title="کارهای تکراری" subtitle="کارهایی که هر روز، هفته یا ماه تکرار می‌شوند؛ هر بار یک کار تازه در «کارها» ساخته می‌شود." actions={<button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus size={18} />کار تکراری</button>} />
            <RemindersLink />
            <Recipes recipes={p.recipes} groups={p.recipeGroups} />
            <Card padded={false}>
                {p.series.length ? (
                    <ul className="divide-y divide-line">
                        {p.series.map((s) => (
                            <li key={s.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                                <div className="min-w-0 flex-1">
                                    <p className={`font-medium ${s.is_active ? '' : 'text-muted'}`}>{s.title}</p>
                                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                                        <span>{repeatLabel(s)}، تا ساعت {hhmm(s.due_min)}</span>
                                        {s.category && <Badge>{p.categories[s.category]?.label}</Badge>}
                                        {s.assignee_role && <Badge>{p.roles[s.assignee_role]}</Badge>}
                                        {s.checklist.length > 0 && <span>{faNum(s.checklist.length)} مورد چک‌لیست</span>}
                                        {s.is_active ? <span>بعدی {faDate(s.next_on)}</span> : <span>خاموش</span>}
                                    </p>
                                </div>
                                <Toggle checked={!!s.is_active} onChange={(v) => router.post(route('tasks.recurring.active', s.id), { active: v }, { preserveScroll: true })} />
                                <button type="button" className="btn-ghost min-h-10 px-2" aria-label="ویرایش" onClick={() => setEditing(s)}><Pencil size={16} /></button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <EmptyState title="کار تکراری‌ای تعریف نشده است.">مثلاً بستن صندوق هر روز، شمارش انبار اول هر ماه یا سرویس اتوکلاو هر سه ماه.</EmptyState>
                )}
            </Card>
            <DataChecks checks={p.checks} roles={p.roles} />
            <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'کار تکراری تازه' : 'ویرایش کار تکراری'} wide>
                {editing !== null && <SeriesForm {...p} current={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
            </Modal>
        </AppLayout>
    );
}

/**
 * «کارهایی که از اطلاعات ساخته می‌شوند» (decisions/0152): each check on or off, the role it is for
 * and its number of days. Saved one check at a time, as soon as it changes.
 */
function DataChecks({ checks, roles }: { checks: DataCheck[]; roles: Record<string, string> }) {
    const save = (c: DataCheck, change: Partial<DataCheck>) => router.put(route('tasks.checks.update', c.key), { enabled: c.enabled, role: c.role, days: c.days, ...change }, { preserveScroll: true });
    return (
        <Card title="کارهایی که از اطلاعات ساخته می‌شوند" className="mt-4">
            <p className="mb-3 text-[13px] text-muted">این کارها را کسی نمی‌نویسد و کسی لازم نیست ببندد: با تغییر داده، خودشان ساخته و بسته می‌شوند.</p>
            <ul className="divide-y divide-line">
                {checks.map((c) => (
                    <li key={c.key} className="grid gap-2 py-3">
                        <div className="flex items-start gap-3">
                            <div className="min-w-0 flex-1">
                                <p className="font-medium">{c.label}</p>
                                <p className="text-[12px] text-muted">{c.hint}</p>
                            </div>
                            <Toggle checked={c.enabled} onChange={(v) => save(c, { enabled: v })} />
                        </div>
                        {c.enabled && (
                            <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
                                <ChoiceCards size="sm" columns={4} allowEmpty value={c.role} onChange={(v) => save(c, { role: v })} options={Object.entries(roles).map(([value, label]) => ({ value, label }))} />
                                {c.bounds && <Field label={c.bounds.label}><input className="input" type="number" min={c.bounds.min} max={c.bounds.max} defaultValue={c.days ?? ''} onBlur={(e) => Number(e.target.value) !== c.days && save(c, { days: Number(e.target.value) })} /></Field>}
                            </div>
                        )}
                    </li>
                ))}
            </ul>
        </Card>
    );
}

/**
 * «کارهای آماده» (decisions/0155): the ready-made list the clinic does not have yet, by group, the
 * usual ones ticked; one tap adds the ticked ones as ordinary series, changed later like any other.
 */
function Recipes({ recipes, groups }: { recipes: Recipe[]; groups: Record<string, string> }) {
    const left = recipes.filter((r) => !r.added);
    const [picked, setPicked] = useState(() => new Set(left.filter((r) => r.suggested).map((r) => r.key)));
    if (!left.length) return null;
    const toggle = (key: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n; });
    const add = () => router.post(route('tasks.recurring.recipes'), { recipes: [...picked] }, { preserveScroll: true });
    return (
        <Card title="کارهای آماده برای مطب ارتودنسی" className="mb-4">
            <p className="mb-3 text-[13px] text-muted">کارهایی که بیشتر مطب‌ها تکرار می‌کنند. بعد از افزودن، روز، ساعت و مسئول هر کدام را می‌توانید عوض کنید.</p>
            <div className="grid gap-3 sm:grid-cols-2">
                {Object.entries(groups).map(([g, label]) => {
                    const items = left.filter((r) => r.group === g);
                    return items.length ? (
                        <fieldset key={g} className="grid gap-1">
                            <legend className="mb-1 text-[12px] font-semibold text-muted">{label}</legend>
                            {items.map((r) => (
                                <label key={r.key} className="flex min-h-10 cursor-pointer items-center gap-2 text-[14px]">
                                    <input type="checkbox" className="size-4 accent-brand-600" checked={picked.has(r.key)} onChange={(e) => toggle(r.key, e.target.checked)} />
                                    {r.title}
                                </label>
                            ))}
                        </fieldset>
                    ) : null;
                })}
            </div>
            <div className="mt-3 flex justify-end">
                <button type="button" className="btn-primary" disabled={!picked.size} onClick={add}><Plus size={18} />افزودن {faNum(picked.size)} کار</button>
            </div>
        </Card>
    );
}

function SeriesForm({ current: s, frequencies, roles, kinds, categories, subjects, actions, onDone }: Omit<Props, 'series'> & { current: Series | null; onDone: () => void }) {
    const form = useForm({
        title: s?.title ?? '', body: s?.body ?? '', kind: s?.kind ?? 'back', category: s?.category ?? null, subject_type: s?.subject_type ?? null, subject_label: s?.subject_label ?? '',
        role: s?.assignee_role ?? null, checklist: (s?.checklist ?? []).join('\n'), done_when: s?.done_when ?? null, frequency: s?.frequency ?? 'daily', every: s?.every ?? 1, weekday: s?.weekday ?? 6, month_day: s?.month_day ?? 1, anchor_month: s?.anchor_month ?? null,
        workdays_only: s ? !!s.workdays_only : true, due_time: hhmm(s?.due_min ?? 1200), lead_days: s?.lead_days ?? 0,
    });
    const d = form.data;
    form.transform((v) => ({ ...v, checklist: v.checklist.split('\n'), due_min: Number(v.due_time.slice(0, 2)) * 60 + Number(v.due_time.slice(3, 5)) }));
    const save = () => (s ? form.put(route('tasks.recurring.update', s.id), { onSuccess: onDone }) : form.post(route('tasks.recurring.store'), { onSuccess: onDone }));
    return (
        <div className="grid gap-4">
            <Field label="عنوان" error={form.errors.title}><input className="input" autoFocus value={d.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
            <Field label="نوع کار"><ChoiceCards columns={2} value={d.kind} onChange={(v) => form.setData((f) => ({ ...f, kind: v, category: null, subject_type: null }))} options={Object.entries(kinds).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="دسته" error={form.errors.category}><ChoiceCards size="sm" allowEmpty value={d.category} onChange={(v) => form.setData('category', v)} options={Object.entries(categories).filter(([, c]) => c.kind === d.kind).map(([value, c]) => ({ value, label: c.label }))} /></Field>
            {d.kind === 'back' && (
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="دربارهٔ"><ChoiceCards size="sm" columns={2} allowEmpty value={d.subject_type} onChange={(v) => form.setData('subject_type', v)} options={LABELLED.map((value) => ({ value, label: subjects[value] }))} /></Field>
                    {d.subject_type && <Field label="نام" hint="مثلاً اتوکلاو یا اجارهٔ مطب" error={form.errors.subject_label}><input className="input" value={d.subject_label} onChange={(e) => form.setData('subject_label', e.target.value)} /></Field>}
                </div>
            )}
            <Field label="تکرار" error={form.errors.frequency}><ChoiceCards value={d.frequency} onChange={(v) => form.setData('frequency', v)} options={Object.entries(frequencies).map(([value, label]) => ({ value, label }))} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label={d.frequency === 'daily' ? 'هر چند روز' : d.frequency === 'weekly' ? 'هر چند هفته' : 'هر چند ماه'} hint={d.frequency === 'monthly' ? '۱۲ یعنی سالانه' : undefined} error={form.errors.every}><input className="input" type="number" min={1} max={24} value={d.every} onChange={(e) => form.setData('every', Number(e.target.value))} /></Field>
                {d.frequency === 'weekly' && <Field label="روز هفته" error={form.errors.weekday}><select className="input" value={d.weekday} onChange={(e) => form.setData('weekday', Number(e.target.value))}>{WEEKDAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
                {d.frequency === 'monthly' && <Field label="روز ماه (شمسی)" hint="۳۱ یعنی آخر ماه" error={form.errors.month_day}><input className="input" type="number" min={1} max={31} value={d.month_day} onChange={(e) => form.setData('month_day', Number(e.target.value))} /></Field>}
                {d.frequency === 'monthly' && d.every > 1 && (
                    <Field label="در کدام ماه" hint="مثلاً سالانه در خرداد؛ خالی یعنی از همین ماه" error={form.errors.anchor_month}>
                        <select className="input" value={d.anchor_month ?? ''} onChange={(e) => form.setData('anchor_month', e.target.value ? Number(e.target.value) : null)}>
                            <option value="">از همین ماه</option>
                            {JALALI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                        </select>
                    </Field>
                )}
                {d.frequency === 'daily' && <Field label="روزهای تعطیل مطب"><Toggle checked={d.workdays_only} onChange={(v) => form.setData('workdays_only', v)} label="فقط روزهای کاری" /></Field>}
                <Field label="مهلت تا ساعت" error={(form.errors as Record<string, string>).due_min}><TimeInput label="مهلت تا ساعت" value={d.due_time} onChange={(v) => form.setData('due_time', v)} /></Field>
                <Field label="چند روز زودتر نشان داده شود" error={form.errors.lead_days}><input className="input" type="number" min={0} max={30} value={d.lead_days} onChange={(e) => form.setData('lead_days', Number(e.target.value))} /></Field>
            </div>
            <Field label="برای نقش" error={form.errors.role}><ChoiceCards size="sm" allowEmpty value={d.role} onChange={(v) => form.setData('role', v)} options={Object.entries(roles).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="با کدام کار خودش بسته شود" hint="مثلاً «بستن صندوق»: با بستن صندوق آن روز، کار هم بسته می‌شود." error={form.errors.done_when}><ChoiceCards size="sm" allowEmpty value={d.done_when} onChange={(v) => form.setData('done_when', v)} options={Object.entries(actions).filter(([, a]) => !a.patient).map(([value, a]) => ({ value, label: a.label }))} /></Field>
            <Field label="چک‌لیست" hint="هر خط یک مورد؛ هر بار کپی تازه‌ای از آن ساخته می‌شود." error={form.errors.checklist}><textarea className="input min-h-24" value={d.checklist} onChange={(e) => form.setData('checklist', e.target.value)} /></Field>
            <Field label="توضیح"><textarea className="input min-h-16" value={d.body} onChange={(e) => form.setData('body', e.target.value)} /></Field>
            <div className="flex flex-wrap justify-between gap-2">
                {s ? <button type="button" className="btn-ghost text-bad" onClick={() => router.delete(route('tasks.recurring.destroy', s.id), { onSuccess: onDone })}><Trash2 size={16} />حذف (کارهای ساخته‌شده می‌مانند)</button> : <span />}
                <div className="flex gap-2">
                    <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                </div>
            </div>
        </div>
    );
}
