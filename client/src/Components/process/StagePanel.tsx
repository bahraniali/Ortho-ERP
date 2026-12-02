import { Link } from '@inertiajs/react';
import { useState, type ReactNode } from 'react';
import { STAGE_KIND_HINTS } from '../../../../shared/processWords';
import { Badge, Card, ChoiceCards, Field, NumberInput, Toggle } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { AlertTriangle, Blocks, ChevronDown, Plus, Trash2 } from '@/lib/icons';
import type { BlockSpec } from './blocks';
import BlockPicker from './BlockPicker';
import { KindIcon } from './FlowView';
import { ActionsEditor, ListEditor } from './Editors';
import type { PhraseWords } from './phrases';
import { SentenceEditor } from './Sentences';
import type { Graph, Outcome, Stage, Vocab } from './types';

/**
 * One stage of the process builder in three parts (decisions/0166): «چه کسی و کی» (title, kind,
 * who does it, its visit or wait, its deadline), «شرط‌ها» (what must be true before it) and «بعدش چه
 * می‌شود» (its outcomes, where each leads and what it does on the way). Everything a clinic rarely
 * changes (staff notes, checklist, the patient app's words, the window's starting stage, who may
 * pass a block) sits under «پیشرفته», closed by default. Each answer is one line («label ← where it
 * leads») until opened, so a stage with five answers fits on a phone (owner's review 2026-11-08).
 */

function Part({ n, title, hint, children }: { n: number; title: string; hint: string; children: ReactNode }) {
    return (
        <section className="mt-5 border-t border-line pt-4 first:mt-0 first:border-0 first:pt-0">
            <h3 className="flex items-center gap-2 font-semibold"><span className="grid size-6 place-items-center rounded-full bg-brand-50 text-[12px] text-brand-700">{n}</span>{title}</h3>
            <p className="mb-3 mt-0.5 text-[12px] text-muted">{hint}</p>
            {children}
        </section>
    );
}

export interface StagePanelProps {
    graph: Graph;
    stage: Stage;
    errors: string[];
    vocab: Vocab;
    words: PhraseWords;
    /** The visits this path may book, grouped (decisions/0287): the treatment's own, the general ones, others of its branch. */
    appointmentTypes: PathType[];
    /** The treatment whose path this is: «ویزیت تازه» is made on its page. */
    owner: { id: number; name: string } | null;
    processes: Array<{ code: string; name: string }>;
    /** The treatments a «درمان همراه» stage may start (decisions/0312). */
    companions: Array<{ code: string; name: string }>;
    onChange: (patch: Partial<Stage>) => void;
    /** Adds an answer and returns its key, so the new one opens. */
    onAddOutcome: () => string;
    /** Put a ready-made block on one of this stage's outcomes (decisions/0167). */
    onInsertBlock: (outcome: string, spec: BlockSpec) => void;
    onMakeStart: () => void;
    onRemove: () => void;
}

/** The selected stage's editor card. Changes go up as patches of the stage. */
export default function StagePanel({ graph: g, stage, errors, vocab, words, appointmentTypes, owner, processes, companions, onChange: setStage, onAddOutcome, onInsertBlock, onMakeStart, onRemove }: StagePanelProps) {
    const [advanced, setAdvanced] = useState(false);
    const [blockOn, setBlockOn] = useState<string | null>(null);
    const [openOutcome, setOpenOutcome] = useState<string | null>(null);
    const setOutcome = (i: number, patch: Partial<Outcome>) => setStage({ outcomes: stage.outcomes.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
    const setPrereq = (i: number, patch: Partial<Stage['prerequisites'][number]>) => setStage({ prerequisites: stage.prerequisites.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    return (
        <Card title={<span className="flex items-center gap-2"><KindIcon kind={stage.kind} size={20} />{stage.label}{g.start === stage.key && <Badge tone="ok">شروع</Badge>}</span>}
            actions={<span className="flex gap-1">{g.start !== stage.key && <button type="button" className="btn-ghost text-[13px]" onClick={onMakeStart}>شروع از این مرحله</button>}<button type="button" className="btn-ghost text-bad" aria-label="حذف مرحله" onClick={onRemove}><Trash2 size={16} /></button></span>}>
            {errors.length > 0 && (
                <ul className="mb-4 grid gap-1 rounded-xl bg-peach p-3 text-[13px] text-peach-ink" role="alert">
                    {errors.map((e, i) => <li key={i} className="flex gap-2"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{e}</li>)}
                </ul>
            )}

            <Part n={1} title="چه کسی و کی" hint="این مرحله چیست، کار چه کسی است و چقدر وقت دارد.">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="عنوان" className="sm:col-span-2"><input className="input" value={stage.label} onChange={(e) => setStage({ label: e.target.value })} /></Field>
                    <Field label="نوع مرحله" className="sm:col-span-2"><ChoiceCards size="sm" value={stage.kind} onChange={(v) => setStage({ kind: v })} options={Object.entries(vocab.stage_kinds).map(([value, label]) => ({ value, label: <span className="flex items-center gap-1.5"><KindIcon kind={value} size={16} />{label}</span>, hint: STAGE_KIND_HINTS[value as keyof typeof STAGE_KIND_HINTS] }))} /></Field>
                    <Field label="مسئول" className="sm:col-span-2"><ChoiceCards size="sm" value={stage.role} onChange={(v) => setStage({ role: v })} options={Object.entries(vocab.roles).map(([value, label]) => ({ value, label }))} /></Field>
                    {stage.kind === 'appointment' && (
                        <>
                            <VisitPicker value={stage.appointment_type ?? null} types={appointmentTypes} owner={owner} onChange={(v) => setStage({ appointment_type: v })} />
                            <Field label="چند روز بعد از ویزیت قبلی" hint="خالی یعنی هر وقت (مثل مشاورهٔ اول)." className="sm:col-span-2">
                                <div className="flex items-center gap-2">
                                    <NumberInput className="input" placeholder="از" value={stage.interval?.min_days ?? ''} onChange={(e) => setStage({ interval: e.target.value === '' ? undefined : { min_days: Number(e.target.value), max_days: stage.interval?.max_days ?? Number(e.target.value) } })} />
                                    <span className="text-muted">تا</span>
                                    <NumberInput className="input" placeholder="تا" value={stage.interval?.max_days ?? ''} onChange={(e) => setStage({ interval: { min_days: stage.interval?.min_days ?? 0, max_days: Number(e.target.value || 0) } })} />
                                    <span className="text-muted">روز</span>
                                </div>
                            </Field>
                        </>
                    )}
                    {stage.kind === 'linked' && <LinkedEditor value={stage.linked} companions={companions} onChange={(linked) => setStage({ linked })} />}
                    {stage.kind === 'wait' && <Field label="چند روز صبر"><NumberInput className="input" value={stage.wait_days ?? ''} onChange={(e) => setStage({ wait_days: Number(e.target.value || 0) || undefined })} /></Field>}
                    <Field label="مهلت انجام (ساعت)" hint="اگر تا این زمان انجام نشد، به مدیر خبر داده می‌شود. خالی یعنی بدون مهلت."><NumberInput className="input" value={stage.sla_hours ?? ''} onChange={(e) => setStage({ sla_hours: Number(e.target.value || 0) || undefined })} /></Field>
                </div>
            </Part>

            <Part n={2} title="شرط‌ها" hint="پیش از این مرحله چه چیزی باید برقرار باشد. «مانع» جلوی ادامه را می‌گیرد، «هشدار» فقط یادآوری می‌کند.">
                <div className="grid gap-3">
                    {stage.prerequisites.map((p, i) => (
                        <div key={i} className="grid gap-2 rounded-xl border border-line p-3">
                            <div className="flex gap-2">
                                <input className="input" value={p.label} onChange={(e) => setPrereq(i, { label: e.target.value })} aria-label="نام شرط" />
                                <button type="button" className="btn-ghost text-bad" aria-label="حذف" onClick={() => setStage({ prerequisites: stage.prerequisites.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>
                            </div>
                            <SentenceEditor value={p.when} onChange={(c) => c && setPrereq(i, { when: c })} words={words} />
                            <ChoiceCards size="sm" columns={2} value={p.mode} onChange={(v) => setPrereq(i, { mode: v })} options={[{ value: 'block', label: 'مانع' }, { value: 'warn', label: 'فقط یادآوری کن' }]} />
                        </div>
                    ))}
                    {stage.prerequisites.length === 0 && <p className="text-[13px] text-faint">بدون شرط.</p>}
                    <button type="button" className="btn-ghost justify-start text-[13px]" onClick={() => setStage({ prerequisites: [...stage.prerequisites, { label: 'OPG بیمار', when: { fact: 'document:opg', op: 'exists' }, mode: 'block', override: 'clinical' }] })}><Plus size={15} />شرط تازه</button>
                </div>
            </Part>

            <Part n={3} title="بعدش چه می‌شود" hint="هر نتیجهٔ این مرحله بیمار را به کجا می‌برد و چه کاری خودکار انجام می‌شود.">
                <div className="grid gap-3">
                    <Field label="به محض رسیدن بیمار به این مرحله"><ActionsEditor actions={stage.on_enter} onChange={(a) => setStage({ on_enter: a })} vocab={vocab} processes={processes} /></Field>
                    {stage.outcomes.map((o, i) => {
                        const open = openOutcome === o.key;
                        const to = o.next === null ? 'پایان مسیر درمان' : o.next === stage.key ? 'تکرار همین مرحله' : g.stages.find((s) => s.key === o.next)?.label ?? o.next;
                        return (
                            <div key={o.key} className="rounded-xl border border-line">
                                {/* One line per answer until opened (owner's review 2026-11-08): the answer and where it leads. */}
                                <button type="button" aria-expanded={open} onClick={() => setOpenOutcome(open ? null : o.key)} className="flex w-full items-center gap-2 px-3 py-2.5 text-start text-[13px] hover:bg-canvas">
                                    <span className="font-semibold">{o.label}</span>
                                    <span className="text-faint">←</span>
                                    <span className="min-w-0 flex-1 truncate text-muted">{to}{o.when ? ' · با شرط' : ''}{o.actions.length ? ` · ${faNum(o.actions.length)} کار خودکار` : ''}</span>
                                    <ChevronDown size={16} className={`shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`} />
                                </button>
                                {open && (
                                    <div className="grid gap-2 border-t border-line p-3">
                                        <div className="flex gap-2">
                                            <input className="input" value={o.label} onChange={(e) => setOutcome(i, { label: e.target.value })} aria-label="نام نتیجه" />
                                            <button type="button" className="btn-ghost text-bad" disabled={stage.outcomes.length === 1} aria-label="حذف نتیجه" onClick={() => setStage({ outcomes: stage.outcomes.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>
                                        </div>
                                        <Field label="بعد از آن">
                                            <select className="input" value={o.next ?? ''} onChange={(e) => setOutcome(i, { next: e.target.value || null })}>
                                                <option value="">پایان مسیر درمان</option>
                                                {g.stages.map((s) => <option key={s.key} value={s.key}>{s.key === stage.key ? 'تکرار همین مرحله' : s.label}</option>)}
                                            </select>
                                        </Field>
                                        <Field label="فقط وقتی">
                                            <SentenceEditor allowEmpty value={o.when} onChange={(c) => setOutcome(i, { when: c })} words={words} />
                                        </Field>
                                        <Field label="یادآورها و پیگیری‌های خودکار این نتیجه"><ActionsEditor actions={o.actions} onChange={(a) => setOutcome(i, { actions: a })} vocab={vocab} processes={processes} /></Field>
                                        <button type="button" className="btn-ghost justify-start text-[13px] text-brand-700" onClick={() => setBlockOn(o.key)}><Blocks size={15} />بلوک آماده روی این مسیر</button>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    <button type="button" className="btn-ghost justify-start text-[13px]" onClick={() => setOpenOutcome(onAddOutcome())}><Plus size={15} />نتیجه</button>
                </div>
            </Part>

            <section className="mt-5 border-t border-line pt-3">
                <button type="button" className="btn-ghost w-full justify-between" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
                    <span>پیشرفته <span className="text-[12px] font-normal text-muted">توضیح همکاران مطب، چک‌لیست، متن اپلیکیشن بیمار</span></span>
                    <ChevronDown size={18} className={`transition-transform ${advanced ? 'rotate-180' : ''}`} />
                </button>
                {advanced && (
                    <div className="mt-3 grid gap-4">
                        <Field label="توضیح برای همکاران مطب"><textarea className="input min-h-16" value={stage.description} onChange={(e) => setStage({ description: e.target.value })} /></Field>
                        <Field label="چک‌لیست"><ListEditor items={stage.checklist} onChange={(v) => setStage({ checklist: v })} placeholder="افزودن بند" /></Field>
                        <Field label="نام برای بیمار" hint="در «مسیر درمان من» اپلیکیشن بیمار؛ خالی = نام مرحله."><input className="input" maxLength={80} value={stage.patient_label ?? ''} onChange={(e) => setStage({ patient_label: e.target.value })} /></Field>
                        {/* Patient instructions have one place, the treatment's «توصیه‌ها» (decisions/0289, made the only one by
                            0301): a stage's old text is still shown in the app's «مسیر درمان من» and can be removed, not written anew. */}
                        {stage.patient_text?.trim() && (
                            <Field label="آموزش این مرحله برای بیمار (قدیمی)" hint="آموزش بیمار از این پس در «بعد از جلسه»ی صفحهٔ درمان (توصیه‌ها) نوشته می‌شود؛ این متن تا برداشته نشود در اپلیکیشن دیده می‌شود.">
                                <p className="whitespace-pre-line rounded-xl bg-canvas px-3 py-2 text-[13px]">{stage.patient_text}</p>
                                <button type="button" className="btn-ghost mt-1 text-[13px] text-bad" onClick={() => setStage({ patient_text: undefined })}>برداشتن این متن</button>
                            </Field>
                        )}
                        {stage.kind === 'appointment' && (
                            <Field label="فاصلهٔ نوبت از کدام مرحله شمرده شود" hint="پیش‌فرض: مرحله‌ای که به اینجا رسید.">
                                <select className="input" value={stage.interval_from ?? ''} onChange={(e) => setStage({ interval_from: e.target.value || undefined })}>
                                    <option value="">مرحلهٔ قبلی</option>
                                    {g.stages.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                                </select>
                            </Field>
                        )}
                        {stage.prerequisites.some((p) => p.mode === 'block') && (
                            <Field label="عبور از شرط‌های مانع" hint="چه کسی می‌تواند با ثبت دلیل از شرط رد شود؛ از «سیاست‌ها»ی مطب خوانده می‌شود.">
                                <div className="grid gap-2">
                                    {stage.prerequisites.map((p, i) => p.mode === 'block' && (
                                        <label key={i} className="grid gap-1 text-[13px] sm:grid-cols-[1fr_14rem] sm:items-center">
                                            <span>{p.label}</span>
                                            <select className="input" value={p.override} onChange={(e) => setPrereq(i, { override: e.target.value })}>
                                                {Object.entries(vocab.override_kinds).map(([k, l]) => <option key={k} value={k}>طبق قانون {l}</option>)}
                                            </select>
                                        </label>
                                    ))}
                                </div>
                            </Field>
                        )}
                    </div>
                )}
            </section>
            {blockOn && <BlockPicker vocab={vocab} onClose={() => setBlockOn(null)} onPick={(spec) => onInsertBlock(blockOn, spec)} />}
        </Card>
    );
}

/** A visit a stage may book, as the server groups it (domain/services/ownPath.ts). */
export interface PathType { code: string; name: string; group: 'own' | 'general' | 'branch' }

const GROUPS: Array<{ group: PathType['group']; title: string }> = [
    { group: 'own', title: 'ویزیت‌های این درمان' },
    { group: 'general', title: 'ویزیت‌های عمومی' },
    { group: 'branch', title: 'ویزیت‌های درمان‌های هم‌شاخه' },
];

/**
 * «کدام ویزیت» of a visit stage (decisions/0287): only the visits of the path's treatment's branch, in
 * groups, so an implant path never offers orthodontic visits. A visit the treatment lacks is made on its
 * page under «ویزیت‌ها», which the hint links to.
 */
function VisitPicker({ value, types, owner, onChange }: { value: string | null; types: PathType[]; owner: { id: number; name: string } | null; onChange: (v: string) => void }) {
    const known = types.some((t) => t.code === value);
    return (
        <div className="grid gap-3 sm:col-span-2">
            <p className="text-[13px] font-medium">کدام ویزیت</p>
            {value && !known && <p className="text-[12px] text-bad">ویزیت فعلی این مرحله مال درمانی از شاخهٔ دیگر است؛ یکی از ویزیت‌های زیر را انتخاب کنید.</p>}
            {GROUPS.map(({ group, title }) => {
                const list = types.filter((t) => t.group === group);
                if (!list.length) return null;
                return (
                    <Field key={group} label={<span className="text-[12px] text-muted">{title}</span>}>
                        <ChoiceCards size="sm" value={value} onChange={onChange} options={list.map((t) => ({ value: t.code, label: t.name }))} />
                    </Field>
                );
            })}
            {owner && <p className="text-[12px] text-muted">ویزیت تازه‌ای لازم است؟ در صفحهٔ «{owner.name}»، بخش <Link className="text-brand-700 underline" href={`${route('services.edit', owner.id)}#sessions`}>جلسه‌ها</Link> جلسهٔ تازه بسازید.</p>}
        </div>
    );
}

/**
 * A «درمان همراه» stage's settings (decisions/0312): which treatment starts, whether this path waits for it before
 * its next visit, and whether it is free as part of this treatment (else it has its own price and contract annex).
 */
export function LinkedEditor({ value, companions, onChange }: { value: Stage['linked']; companions: Array<{ code: string; name: string }>; onChange: (v: NonNullable<Stage['linked']>) => void }) {
    const v = value ?? { service: '', wait: true, included: false };
    return (
        <>
            <Field label="کدام درمان شروع شود" hint="درمان همراه حساب و درمانگر خودش را دارد." className="sm:col-span-2">
                <select className="input" value={v.service} onChange={(e) => onChange({ ...v, service: e.target.value })}>
                    <option value="">انتخاب کنید…</option>
                    {companions.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
            </Field>
            <div className="grid gap-2 sm:col-span-2">
                <Toggle checked={v.wait} onChange={(wait) => onChange({ ...v, wait })} label="نوبت بعدی این درمان منتظر بماند تا درمان همراه تمام شود" />
                <Toggle checked={v.included} onChange={(included) => onChange({ ...v, included })} label="رایگان، جزو همین درمان (بدون قیمت و الحاقیهٔ قرارداد)" />
            </div>
        </>
    );
}
