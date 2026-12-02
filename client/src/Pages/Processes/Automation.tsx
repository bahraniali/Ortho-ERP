import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import { sayCondition, type PhraseWords } from '@/Components/process/phrases';
import type { Condition } from '@/Components/process/types';
import Recipes, { type Recipe } from '@/Components/process/Recipes';
import { SentenceEditor } from '@/Components/process/Sentences';
import RemindersLink from '@/Components/rare/RemindersLink';
import SettingsTabs from '@/Components/SettingsTabs';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faNum } from '@/lib/format';
import { JsonError, postJson } from '@/lib/http';
import { Pencil, Plus, Trash2, Wand } from '@/lib/icons';

/**
 * «قانون‌های پیگیری خودکار» (decisions/0134): each rule reads as one sentence, «وقتی … اگر … آن‌وقت …», with an
 * optional «پیگیری تا انجام». The sentence is edited in the same order it is read, from lists of the
 * clinic's own words; no keys and no JSON. «آن‌وقت» makes a task for a role or sends the enquirer (else the patient)
 * a message through the clinic's wallet, under its quiet hours and daily cap (decisions/0302).
 * Since decisions/0320 it is one tab of a settings pair (Components/SettingsTabs).
 */

type Trigger =
    | { kind: 'appointment_upcoming'; days_before: number; appointment_types: string[] }
    | { kind: 'stage_entered'; process: string; stage: string }
    | { kind: 'document_added'; document: string }
    | { kind: 'installment_overdue'; days: number }
    | { kind: 'turns_18' }
    | { kind: 'lead_created' }
    | { kind: 'lead_consulted' }
    | { kind: 'lead_returned' }
    | { kind: 'lead_lost'; reasons: string[] }
    | { kind: 'lead_stuck'; days: number }
    | { kind: 'appointment_missed'; appointment_types: string[] }
    | { kind: 'payment_received'; min_amount: number }
    | { kind: 'treatment_started'; services: string[] };
type Action = { type: 'create_task'; title: string; role: string; due_days: number } | { type: 'send_message'; text: string; channel: string };
interface Definition { trigger: Trigger; wait_days: number; when?: Condition; actions: Action[]; follow_up?: { until: Condition; every_days: number; max_times: number; finally: Action[] } }
interface Rule { id: number; name: string; definition: Definition; is_active: boolean; recipe: string | null }
interface Stats { open: number; done: number; reached: number; skipped: number; gave_up: number }
interface Vocab {
    triggers: Record<string, string>;
    medical_items: Record<string, string>;
    roles: Record<string, string>;
    /** How a rule's message travels and the words it may hold (decisions/0302). */
    channels: Record<string, string>;
    message_words: Record<string, string>;
    document_kinds: Record<string, string>;
    appointment_types: Array<{ code: string; name: string }>;
    /** The clinic's active services, for «درمانی شروع شد» (decisions/0269). */
    services: Array<{ code: string; name: string }>;
    /** Withdrawal reasons a `lead_lost` rule may narrow to (decisions/0236). */
    lost_reasons: Record<string, string>;
    processes: Array<{ code: string; name: string; stages: Array<{ key: string; label: string }> }>;
}

function describeTrigger(t: Trigger, v: Vocab): string {
    switch (t.kind) {
        case 'appointment_upcoming': {
            const when = t.days_before === 0 ? 'روز نوبت' : `${faNum(t.days_before)} روز قبل از نوبت`;
            const types = t.appointment_types.length ? ` (${t.appointment_types.map((c) => v.appointment_types.find((x) => x.code === c)?.name ?? c).join('، ')})` : '';
            return `${when}${types}`;
        }
        case 'stage_entered': {
            const p = v.processes.find((x) => x.code === t.process);
            return `بیمار به مرحلهٔ «${p?.stages.find((s) => s.key === t.stage)?.label ?? t.stage}» از «${p?.name ?? t.process}» رسید`;
        }
        case 'document_added':
            return `مدرک «${v.document_kinds[t.document] ?? t.document}» به پرونده اضافه شد`;
        case 'installment_overdue':
            return t.days ? `${faNum(t.days)} روز از موعد قسطی گذشت و پرداخت نشد` : 'موعد قسطی گذشت و پرداخت نشد';
        case 'lead_lost':
            return t.reasons.length ? `متقاضی انصراف داد (${t.reasons.map((r) => v.lost_reasons[r] ?? r).join('، ')})` : v.triggers[t.kind];
        case 'lead_stuck':
            return `متقاضی ${faNum(t.days)} روز در یک مرحله ماند`;
        case 'appointment_missed':
            return t.appointment_types.length ? `بیمار به نوبت ${t.appointment_types.map((c) => v.appointment_types.find((x) => x.code === c)?.name ?? c).join('، ')} نیامد` : v.triggers[t.kind];
        case 'payment_received':
            return t.min_amount ? `پرداختی از ${faNum(t.min_amount)} ریال به بالا ثبت شد` : v.triggers[t.kind];
        case 'treatment_started':
            return t.services.length ? `درمان ${t.services.map((c) => v.services.find((x) => x.code === c)?.name ?? c).join('، ')} شروع شد` : v.triggers[t.kind];
        default:
            return v.triggers[t.kind];
    }
}

/** A rule sees the patient, not a process: conditions name documents and medical history only. */
const wordsOfRules = (v: Vocab): PhraseWords => ({ documents: v.document_kinds, medical: v.medical_items, stages: [] });

const taskWords = (a: Action, v: Vocab) =>
    a.type === 'send_message' ? `پیام «${a.text}» (${v.channels[a.channel] ?? a.channel}) به متقاضی، وگرنه بیمار` : `کار «${a.title}» برای ${v.roles[a.role] ?? a.role}${a.due_days ? ` با مهلت ${faNum(a.due_days)} روز` : ''}`;

/** The whole rule as the clinic reads it. */
function Sentence({ d, v }: { d: Definition; v: Vocab }) {
    const words = wordsOfRules(v);
    const cond = sayCondition(d.when, words);
    const f = d.follow_up;
    return (
        <p className="text-[14px] leading-7">
            <b>وقتی</b> {describeTrigger(d.trigger, v)}
            {d.wait_days > 0 && <>، {faNum(d.wait_days)} روز بعد</>}
            {cond && <>، <b>اگر</b> {cond}</>}
            ، <b>آن‌وقت</b> {d.actions.map((a) => taskWords(a, v)).join(' و ')}.
            {f && (
                <span className="block text-muted">
                    <b>پیگیری تا انجام:</b> هر {faNum(f.every_days)} روز، حداکثر {faNum(f.max_times)} بار{f.finally.length ? <>، بعد {f.finally.map((a) => taskWords(a, v)).join(' و ')}</> : null}. وقتی {sayCondition(f.until, words)}{d.trigger.kind.startsWith('lead_') ? ' یا متقاضی تصمیمش را گرفت' : ''}، کار خودش بسته می‌شود.
                </span>
            )}
        </p>
    );
}

const blankTask = (role = 'reception'): Action => ({ type: 'create_task', title: '', role, due_days: 0 });
const blank: { name: string; definition: Definition } = { name: '', definition: { trigger: { kind: 'appointment_upcoming', days_before: 1, appointment_types: [] }, wait_days: 0, actions: [blankTask()] } };

type Draft = { name: string; definition: Definition };

/**
 * «با زبان خودتان بنویسید» (decisions/0192): the sentence goes to the server's AI service and comes back
 * as a draft in the editor; nothing is saved until the person presses «ذخیره» there.
 */
function PlainWords({ onDraft }: { onDraft: (d: Draft) => void }) {
    const [text, setText] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const draft = async () => {
        setBusy(true);
        setError('');
        try {
            onDraft(await postJson<Draft>(route('automation.draft'), { text }));
        } catch (e) {
            setError(e instanceof JsonError ? e.errors.text ?? e.message : 'اتصال برقرار نشد؛ دوباره امتحان کنید');
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card title="با زبان خودتان بنویسید">
            <div className="grid gap-2">
                <Field label="قانون را همان‌طور که به همکارتان می‌گویید بنویسید" error={error} hint="پیش‌نویس در فرم باز می‌شود و تا شما ذخیره نکنید کار نمی‌کند. نام یا شمارهٔ بیمار ننویسید.">
                    <textarea className="input min-h-20 leading-7" value={text} maxLength={600} placeholder="مثلاً: اگر بیمار تا ۷ روز بعد از مشاوره OPG نیاورد، منشی هر ۳ روز تماس بگیرد، حداکثر ۳ بار" onChange={(e) => setText(e.target.value)} />
                </Field>
                <div className="flex justify-end">
                    <button type="button" className="btn-secondary" disabled={busy || text.trim().length < 10} onClick={draft}><Wand size={16} />{busy ? 'در حال نوشتن…' : 'پیش‌نویس بساز'}</button>
                </div>
            </div>
        </Card>
    );
}

export default function Automation({ rules, stats, vocab, recipes, ai }: { rules: Rule[]; stats: Record<number, Stats>; vocab: Vocab; recipes: Array<Recipe<Definition>>; ai: boolean }) {
    const [editing, setEditing] = useState<Rule | Draft | 'new' | null>(null);
    return (
        <AppLayout title="قانون‌های پیگیری خودکار">
            <SettingsTabs group="follow" />
            <PageHeader
                title="قانون‌های پیگیری خودکار"
                subtitle="هر قانون یک جمله است: وقتی اتفاقی افتاد، اگر شرطی برقرار بود، آن‌وقت کاری برای یک نقش ساخته شود. قانون فقط از لحظهٔ روشن شدن کار می‌کند و گذشته را دوباره انجام نمی‌کند."
                actions={<button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus size={18} />
            <RemindersLink />قانون تازه</button>}
            />
            {ai && <PlainWords onDraft={setEditing} />}
            <Recipes recipes={recipes} words={vocab} usedCodes={new Set(rules.flatMap((r) => (r.recipe ? [r.recipe] : [])))} />
            {rules.length ? (
                <div className="grid gap-3">
                    {rules.map((r) => {
                        const s = stats[r.id];
                        return (
                            <Card key={r.id} title={<span className="flex flex-wrap items-center gap-2">{r.name}{!r.is_active && <Badge>خاموش</Badge>}</span>}
                                actions={
                                    <span className="flex items-center gap-1">
                                        <Toggle checked={r.is_active} onChange={(v) => router.post(route('automation.toggle', r.id), { active: v }, { preserveScroll: true })} label={<span className="sr-only">روشن</span>} />
                                        <button type="button" className="btn-ghost" aria-label="ویرایش" onClick={() => setEditing(r)}><Pencil size={16} /></button>
                                        <button type="button" className="btn-ghost text-bad" aria-label="حذف" onClick={async () => (await ask(`قانون «${r.name}» حذف شود؟ کارهایی که ساخته سر جایشان می‌مانند.`)) && router.delete(route('automation.destroy', r.id), { preserveScroll: true })}><Trash2 size={16} /></button>
                                    </span>
                                }>
                                <Sentence d={r.definition} v={vocab} />
                                {s && (
                                    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
                                        {s.open > 0 && <span>{faNum(s.open)} در حال درمان</span>}
                                        {s.done > 0 && <span>{faNum(s.done)} کار ساخته شد</span>}
                                        {s.reached > 0 && <span>{faNum(s.reached)} بدون نیاز به کار انجام شد</span>}
                                        {s.skipped > 0 && <span>{faNum(s.skipped)} شرط نداشت</span>}
                                        {s.gave_up > 0 && <span>{faNum(s.gave_up)} به آخرین قدم رسید</span>}
                                    </p>
                                )}
                            </Card>
                        );
                    })}
                </div>
            ) : (
                <Card><EmptyState title="هنوز قانونی ندارید.">مثلاً: «وقتی یک روز به نوبت مانده، اگر OPG در پرونده نیست، آن‌وقت برای منشی کار تماس بساز».</EmptyState></Card>
            )}
            {editing && <RuleForm rule={editing !== 'new' && 'id' in editing ? editing : null} draft={editing !== 'new' && !('id' in editing) ? editing : null} vocab={vocab} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

function TaskFields({ value, onChange, vocab, prefix, errors }: { value: Action; onChange: (a: Action) => void; vocab: Vocab; prefix: string; errors: Record<string, string> }) {
    const kind = (
        <select className="input" aria-label="نوع کار" value={value.type} onChange={(e) => onChange(e.target.value === 'send_message' ? { type: 'send_message', text: '', channel: 'auto' } : blankTask())}>
            <option value="create_task">ساخت کار</option>
            <option value="send_message">فرستادن پیام</option>
        </select>
    );
    if (value.type === 'send_message') {
        return (
            <div className="grid gap-2">
                {kind}
                <Field label="متن پیام" error={errors[`${prefix}.text`]} hint={`کلمه‌ها: ${Object.entries(vocab.message_words).map(([k, l]) => `{${k}} ${l}`).join('، ')}. در ساعت سکوت و بیش از سقف روزانه فرستاده نمی‌شود.`}>
                    <textarea className="input min-h-20" value={value.text} maxLength={500} onChange={(e) => onChange({ ...value, text: e.target.value })} />
                </Field>
                <Field label="راه فرستادن">
                    <select className="input" value={value.channel} onChange={(e) => onChange({ ...value, channel: e.target.value })}>{Object.entries(vocab.channels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                </Field>
            </div>
        );
    }
    return (
        <div className="grid gap-2">
        {kind}
        <div className="grid gap-2 sm:grid-cols-[1fr_10rem_7rem]">
            <Field label="عنوان کار" error={errors[`${prefix}.title`]}><input className="input" value={value.title} placeholder="مثلاً تماس: OPG را بیاورد" onChange={(e) => onChange({ ...value, title: e.target.value })} /></Field>
            <Field label="برای">
                <select className="input" value={value.role} onChange={(e) => onChange({ ...value, role: e.target.value })}>{Object.entries(vocab.roles).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </Field>
            <Field label="مهلت (روز)"><NumberInput className="input" value={value.due_days} onChange={(e) => onChange({ ...value, due_days: Number(e.target.value || 0) })} /></Field>
        </div>
        </div>
    );
}

function RuleForm({ rule, draft, vocab, onClose }: { rule: Rule | null; draft: Draft | null; vocab: Vocab; onClose: () => void }) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the recursive Condition type is too deep for useForm's key paths
    const form = useForm<Record<string, any>>(rule ? { name: rule.name, definition: rule.definition } : draft ?? blank);
    const d = form.data.definition as Definition;
    const errors = form.errors as Record<string, string>;
    const set = (patch: Partial<Definition>) => form.setData('definition', { ...d, ...patch });
    const words = wordsOfRules(vocab);
    const t = d.trigger;
    const process = t.kind === 'stage_entered' ? vocab.processes.find((p) => p.code === t.process) : undefined;
    const save = () => {
        const done = { preserveScroll: true, onSuccess: onClose };
        if (rule) form.put(route('automation.update', rule.id), done);
        else form.post(route('automation.store'), done);
    };
    const setTrigger = (kind: Trigger['kind']) => {
        const first = vocab.processes[0];
        const next: Trigger =
            kind === 'appointment_upcoming' ? { kind, days_before: 1, appointment_types: [] }
            : kind === 'stage_entered' ? { kind, process: first?.code ?? '', stage: first?.stages[0]?.key ?? '' }
            : kind === 'document_added' ? { kind, document: 'opg' }
            : kind === 'installment_overdue' ? { kind, days: 3 }
            : kind === 'lead_lost' ? { kind, reasons: [] }
            : kind === 'lead_stuck' ? { kind, days: 7 }
            : kind === 'appointment_missed' ? { kind, appointment_types: [] }
            : kind === 'payment_received' ? { kind, min_amount: 0 }
            : kind === 'treatment_started' ? { kind, services: [] }
            : { kind };
        set({ trigger: next });
    };
    return (
        <Modal open onClose={onClose} title={rule ? 'ویرایش قانون' : 'قانون تازه'} wide>
            <div className="grid gap-5">
                {draft && <p className="rounded-xl bg-canvas p-3 text-[13px] text-muted">پیش‌نویس هوش مصنوعی از جملهٔ شما. همه را بخوانید و اگر درست است ذخیره کنید.</p>}
                <Field label="نام قانون" error={errors.name}><input className="input" autoFocus value={form.data.name} placeholder="مثلاً تماس روز قبل برای OPG" onChange={(e) => form.setData('name', e.target.value)} /></Field>

                <section className="grid gap-2 rounded-xl border border-line p-3">
                    <h3 className="font-semibold">وقتی</h3>
                    <select className="input" value={t.kind} onChange={(e) => setTrigger(e.target.value as Trigger['kind'])}>{Object.entries(vocab.triggers).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    {t.kind === 'appointment_upcoming' && (
                        <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                            <Field label="چند روز قبل" hint="۰ یعنی همان روز"><NumberInput className="input" value={t.days_before} onChange={(e) => set({ trigger: { ...t, days_before: Number(e.target.value || 0) } })} /></Field>
                            <Field label="فقط این نوع نوبت‌ها" hint="هیچ‌کدام یعنی همه">
                                <select className="input" multiple value={t.appointment_types} onChange={(e) => set({ trigger: { ...t, appointment_types: [...e.target.selectedOptions].map((o) => o.value) } })}>{vocab.appointment_types.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</select>
                            </Field>
                        </div>
                    )}
                    {t.kind === 'stage_entered' && (
                        <div className="grid gap-2 sm:grid-cols-2">
                            <Field label="مسیر درمان"><select className="input" value={t.process} onChange={(e) => { const p = vocab.processes.find((x) => x.code === e.target.value); set({ trigger: { ...t, process: e.target.value, stage: p?.stages[0]?.key ?? '' } }); }}>{vocab.processes.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>
                            <Field label="مرحله"><select className="input" value={t.stage} onChange={(e) => set({ trigger: { ...t, stage: e.target.value } })}>{process?.stages.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>
                        </div>
                    )}
                    {t.kind === 'document_added' && (
                        <Field label="مدرک"><select className="input" value={t.document} onChange={(e) => set({ trigger: { ...t, document: e.target.value } })}>{Object.entries(vocab.document_kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                    )}
                    {t.kind === 'installment_overdue' && (
                        <Field label="چند روز بعد از موعد"><NumberInput className="input" value={t.days} onChange={(e) => set({ trigger: { ...t, days: Number(e.target.value || 0) } })} /></Field>
                    )}
                    {t.kind === 'lead_lost' && (
                        <Field label="فقط این دلیل‌ها" hint="هیچ‌کدام یعنی همه">
                            <select className="input" multiple value={t.reasons} onChange={(e) => set({ trigger: { ...t, reasons: [...e.target.selectedOptions].map((o) => o.value) } })}>{Object.entries(vocab.lost_reasons).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                        </Field>
                    )}
                    {t.kind === 'lead_stuck' && (
                        <Field label="چند روز در یک مرحله"><NumberInput className="input" value={t.days} onChange={(e) => set({ trigger: { ...t, days: Number(e.target.value || 1) } })} /></Field>
                    )}
                    {t.kind === 'appointment_missed' && (
                        <Field label="فقط این نوع نوبت‌ها" hint="هیچ‌کدام یعنی همه. تسک اول همان تسک پیگیری عدم حضور است، پس برای یک نوبت دو تسک ساخته نمی‌شود.">
                            <select className="input" multiple value={t.appointment_types} onChange={(e) => set({ trigger: { ...t, appointment_types: [...e.target.selectedOptions].map((o) => o.value) } })}>{vocab.appointment_types.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</select>
                        </Field>
                    )}
                    {t.kind === 'payment_received' && (
                        <Field label="حداقل مبلغ (ریال)" hint="۰ یعنی هر پرداختی"><NumberInput className="input" value={t.min_amount} onChange={(e) => set({ trigger: { ...t, min_amount: Number(e.target.value || 0) } })} /></Field>
                    )}
                    {t.kind === 'treatment_started' && (
                        <Field label="فقط این درمان‌ها" hint="هیچ‌کدام یعنی همه">
                            <select className="input" multiple value={t.services} onChange={(e) => set({ trigger: { ...t, services: [...e.target.selectedOptions].map((o) => o.value) } })}>{vocab.services.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</select>
                        </Field>
                    )}
                    <Field label="صبر قبل از بررسی (روز)" hint="مثلاً ۷ یعنی «اگر تا ۷ روز…»؛ ۰ یعنی همان موقع"><NumberInput className="input" value={d.wait_days} onChange={(e) => set({ wait_days: Number(e.target.value || 0) })} /></Field>
                </section>

                <section className="grid gap-2 rounded-xl border border-line p-3">
                    <h3 className="font-semibold">اگر</h3>
                    <SentenceEditor allowEmpty value={d.when} words={words} onChange={(c) => set({ when: c })} />
                </section>

                <section className="grid gap-3 rounded-xl border border-line p-3">
                    <h3 className="font-semibold">آن‌وقت</h3>
                    {d.actions.map((a, i) => (
                        <div key={i} className="flex items-start gap-2">
                            <div className="flex-1"><TaskFields value={a} vocab={vocab} prefix={`definition.actions.${i}`} errors={errors} onChange={(x) => set({ actions: d.actions.map((y, j) => (j === i ? x : y)) })} /></div>
                            {d.actions.length > 1 && <button type="button" className="btn-ghost mt-6 text-bad" aria-label="حذف کار" onClick={() => set({ actions: d.actions.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>}
                        </div>
                    ))}
                    {errors['definition.actions'] && <p className="text-[13px] text-bad">{errors['definition.actions']}</p>}
                    {d.actions.length < 5 && <button type="button" className="btn-ghost justify-start text-[13px]" onClick={() => set({ actions: [...d.actions, blankTask()] })}><Plus size={15} />کار دیگر</button>}
                </section>

                <section className="grid gap-3 rounded-xl border border-line p-3">
                    <Toggle checked={!!d.follow_up} onChange={(on) => set({ follow_up: on ? { until: { fact: 'document:opg', op: 'exists' }, every_days: 21, max_times: 2, finally: [] } : undefined })} label={<span className="font-semibold">پیگیری تا انجام</span>} />
                    {d.follow_up && (
                        <>
                            <Field label="هدف: تا وقتی که"><SentenceEditor value={d.follow_up.until} words={words} onChange={(c) => c && set({ follow_up: { ...d.follow_up!, until: c } })} /></Field>
                            <div className="grid grid-cols-2 gap-2">
                                <Field label="هر چند روز"><NumberInput className="input" value={d.follow_up.every_days} onChange={(e) => set({ follow_up: { ...d.follow_up!, every_days: Number(e.target.value || 1) } })} /></Field>
                                <Field label="حداکثر چند بار"><NumberInput className="input" value={d.follow_up.max_times} onChange={(e) => set({ follow_up: { ...d.follow_up!, max_times: Number(e.target.value || 1) } })} /></Field>
                            </div>
                            <Toggle checked={d.follow_up.finally.length > 0} onChange={(on) => set({ follow_up: { ...d.follow_up!, finally: on ? [blankTask('owner')] : [] } })} label="بعد از آخرین بار، کاری برای تصمیم ساخته شود" />
                            {d.follow_up.finally[0] && <TaskFields value={d.follow_up.finally[0]} vocab={vocab} prefix="definition.follow_up.finally.0" errors={errors} onChange={(x) => set({ follow_up: { ...d.follow_up!, finally: [x] } })} />}
                        </>
                    )}
                </section>

                <div className="rounded-xl bg-canvas p-3"><Sentence d={d} v={vocab} /></div>
                {Object.entries(errors).filter(([k]) => k.startsWith('definition.trigger') || k === 'definition').map(([k, e]) => <p key={k} className="text-[13px] text-bad">{e}</p>)}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
