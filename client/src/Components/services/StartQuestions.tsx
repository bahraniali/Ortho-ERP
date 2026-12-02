/**
 * «پرسش‌های شروع درمان» on «انتخاب‌ها و قیمت» (decisions/0287, owner's question 2026-11-09 «هنوز نمی‌دونم فرم
 * شروع درمان رو قراره چه استفاده‌ای کنیم»): what is chosen once when a treatment starts, like the bracket kind,
 * the jaw or the teeth. It used to be a tab of its own («فرم‌ها و الگوها») apart from the price levels that read
 * its answers; now the questions sit above the levels and a choice's option names the level it sets, so the
 * one rule «this answer = this price» is edited in one place.
 *
 * Rules: an option's level is stored where the server reads it, the level's `answers` (pricing.ts
 * `levelFor`): giving an option a level takes that answer off every other level. The form and the levels are
 * the treatment's draft, published with it. The same way, an option names the lab work it picks (decisions/0290,
 * owner's decision 2026-11-09), stored as the work's `answers` (services/labWorks.ts `worksFor`).
 * A question's key is made here (`question_<n>`) and never shown or typed (decisions/0301); keys of questions made
 * before stay as they are, since answers, conditions and lab links hold them.
 */
import { useState } from 'react';
import ServiceForm, { type ServiceField } from '@/Components/ServiceForm';
import type { Level } from '@/Components/services/PriceItems';
import type { LabWork } from '@/Components/services/LabWorks';
import { Badge, Card, ChoiceCards, Field, Toggle } from '@/Components/ui';
import { ChevronDown, Plus, Trash2 } from '@/lib/icons';

/** What the answers are used for, said once at the top so nobody has to guess (owner 2026-11-09). */
const USES = ['هنگام «درمان جدید» پذیرش این پرسش‌ها را پر می‌کند (با مقدار پیش‌فرض).', 'جوابِ پرسش انتخابی سطح قیمت و کار لابراتوار را خودش انتخاب می‌کند.', 'جواب‌ها در طرح درمان، قرارداد و پروندهٔ بیمار چاپ و دیده می‌شوند.', 'فرم ویزیت‌ها با همین جواب‌ها شروع می‌شود (مثلاً نوع دستگاه).'];

/**
 * Inputs: the form's fields, the price levels, the treatment's lab works (empty when it has none), the field
 * kinds, `error(path)` for `fields.*` errors; `onFields`, `onLevels` and `onWorks` hand back the whole lists.
 */
export default function StartQuestions({ fields, levels, works = [], fieldTypes, error, onFields, onLevels, onWorks = () => undefined }: {
    fields: ServiceField[];
    levels: Level[];
    works?: LabWork[];
    fieldTypes: Record<string, string>;
    error: (path: string) => string | undefined;
    onFields: (v: ServiceField[]) => void;
    onLevels: (v: Level[]) => void;
    onWorks?: (v: LabWork[]) => void;
}) {
    const [open, setOpen] = useState<number | null>(null);
    const setField = (i: number, patch: Partial<ServiceField>) => onFields(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
    const move = (i: number, by: number) => {
        const next = [...fields];
        const [f] = next.splice(i, 1);
        next.splice(i + by, 0, f);
        onFields(next);
    };
    const add = () => {
        let n = fields.length + 1;
        while (fields.some((f) => f.key === `question_${n}`)) n++;
        onFields([...fields, { key: `question_${n}`, label: 'پرسش تازه', type: 'select', required: false, hint: '', options: [{ value: 'o1', label: 'گزینهٔ ۱' }] }]);
        setOpen(fields.length);
    };
    return (
        <Card title="پرسش‌های شروع درمان" actions={<button type="button" className="btn-ghost text-[13px]" onClick={add}><Plus size={16} />پرسش</button>}>
            <ul className="mb-3 grid list-disc gap-0.5 ps-5 text-[13px] text-muted">{USES.map((u) => <li key={u}>{u}</li>)}</ul>
            {fields.length === 0 && <p className="text-[13px] text-muted">این درمان پرسشی ندارد؛ درمان بدون پرسش شروع می‌شود.</p>}
            <ul className="grid gap-2">
                {fields.map((f, i) => (
                    <li key={i} className="rounded-xl border border-line">
                        <button type="button" className="flex min-h-12 w-full items-center gap-2 px-3 text-right" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
                            <span className="flex-1 font-medium">{f.label}{f.required && <span className="text-bad"> *</span>}</span>
                            {f.type === 'select' && levels.some((l) => (l.answers ?? {})[f.key]) && <Badge tone="brand">قیمت را تعیین می‌کند</Badge>}
                            {f.type === 'select' && works.some((w) => w.answers[f.key]) && <Badge tone="brand">کار لابراتوار را تعیین می‌کند</Badge>}
                            <Badge>{fieldTypes[f.type]}</Badge>
                            <ChevronDown size={16} className={`text-faint transition-transform ${open === i ? 'rotate-180' : ''}`} />
                        </button>
                        {open === i && (
                            <div className="grid gap-3 border-t border-line p-3 sm:grid-cols-2">
                                <Field label="پرسش" error={error(`fields.${i}.label`)}><input className="input" value={f.label} onChange={(ev) => setField(i, { label: ev.target.value })} /></Field>
                                {error(`fields.${i}.key`) && <p className="text-[13px] text-bad sm:col-span-2">{error(`fields.${i}.key`)}</p>}
                                <Field label="نوع جواب" className="sm:col-span-2"><ChoiceCards size="sm" columns={4} value={f.type} onChange={(v) => setField(i, { type: v })} options={Object.entries(fieldTypes).map(([value, label]) => ({ value, label }))} /></Field>
                                {['select', 'multiselect'].includes(f.type) && (
                                    <div className="sm:col-span-2">
                                        <Options field={f} levels={f.type === 'select' ? levels : []} works={f.type === 'select' && works.length > 1 ? works : []} error={error(`fields.${i}.options`)} onOptions={(options) => setField(i, { options })} onLevels={onLevels} onWorks={onWorks} />
                                    </div>
                                )}
                                <Field label="راهنما" className="sm:col-span-2"><input className="input" value={f.hint} onChange={(ev) => setField(i, { hint: ev.target.value })} /></Field>
                                <div className="sm:col-span-2"><FieldDefault field={f} error={error(`fields.${i}.default`)} onChange={(v) => setField(i, { default: v })} /></div>
                                <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                                    <Toggle checked={f.required} onChange={(v) => setField(i, { required: v })} label="الزامی" />
                                    <div className="flex gap-1">
                                        <button type="button" className="btn-ghost" disabled={i === 0} onClick={() => move(i, -1)}>بالا</button>
                                        <button type="button" className="btn-ghost" disabled={i === fields.length - 1} onClick={() => move(i, 1)}>پایین</button>
                                        <button type="button" className="btn-ghost text-bad" aria-label="حذف پرسش" onClick={() => { onFields(fields.filter((_, j) => j !== i)); setOpen(null); }}><Trash2 size={16} /></button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
        </Card>
    );
}

/**
 * A level's (or lab work's) answers with this option set to it, and this option taken off every other one.
 * Pure.
 */
export function withOptionLevel<T extends { key: string; answers?: Record<string, string> }>(levels: T[], fieldKey: string, value: string, levelKey: string | null): T[] {
    return levels.map((l) => {
        const { [fieldKey]: current, ...rest } = l.answers ?? {};
        if (l.key === levelKey) return { ...l, answers: { ...rest, [fieldKey]: value } };
        return current === value ? { ...l, answers: rest } : l;
    });
}

/**
 * A choice question's options as rows: the words the desk sees and, for a single choice when the treatment
 * has price levels, the level that option sets. The stored code of a new option is made up (o1, o2…);
 * existing codes never change, since answers and conditions hold them.
 */
function Options({ field, levels, works, error, onOptions, onLevels, onWorks }: { field: ServiceField; levels: Level[]; works: LabWork[]; error?: string; onOptions: (v: ServiceField['options']) => void; onLevels: (v: Level[]) => void; onWorks: (v: LabWork[]) => void }) {
    const levelOf = (value: string) => levels.find((l) => (l.answers ?? {})[field.key] === value)?.key ?? '';
    const workOf = (value: string) => works.find((w) => w.answers[field.key] === value)?.key ?? '';
    const addOption = () => {
        let n = field.options.length + 1;
        while (field.options.some((o) => o.value === `o${n}`)) n++;
        onOptions([...field.options, { value: `o${n}`, label: `گزینهٔ ${n.toLocaleString('fa-IR')}` }]);
    };
    return (
        <Field label="گزینه‌ها" error={error} hint={levels.length || works.length ? `${[levels.length ? 'سطح قیمت' : '', works.length ? 'کار لابراتوار' : ''].filter(Boolean).join(' و ')} هر گزینه را اینجا بگذارید؛ با انتخاب آن گزینه، خودش انتخاب می‌شود.` : undefined}>
            <ul className="grid gap-2">
                {field.options.map((o, n) => (
                    <li key={o.value} className="flex flex-wrap items-center gap-2">
                        <input className="input min-w-0 flex-1" aria-label="عنوان گزینه" value={o.label} onChange={(ev) => onOptions(field.options.map((x, m) => (m === n ? { ...x, label: ev.target.value } : x)))} />
                        {levels.length > 0 && (
                            <select className="input w-40" aria-label="سطح قیمت این گزینه" value={levelOf(o.value)} onChange={(ev) => onLevels(withOptionLevel(levels, field.key, o.value, ev.target.value || null))}>
                                <option value="">بدون سطح قیمت</option>
                                {levels.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
                            </select>
                        )}
                        {works.length > 0 && (
                            <select className="input w-40" aria-label="کار لابراتوار این گزینه" value={workOf(o.value)} onChange={(ev) => onWorks(withOptionLevel(works, field.key, o.value, ev.target.value || null))}>
                                <option value="">بدون کار لابراتوار</option>
                                {works.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
                            </select>
                        )}
                        <button type="button" className="btn-ghost min-h-10 px-2 text-bad" aria-label="حذف گزینه" disabled={field.options.length <= 1} onClick={() => { onOptions(field.options.filter((_, m) => m !== n)); onLevels(withOptionLevel(levels, field.key, o.value, null)); if (works.length) onWorks(withOptionLevel(works, field.key, o.value, null)); }}><Trash2 size={16} /></button>
                    </li>
                ))}
            </ul>
            <button type="button" className="btn-ghost mt-1 text-[13px]" onClick={addOption}><Plus size={16} />گزینه</button>
        </Field>
    );
}

/**
 * «مقدار پیش‌فرض» of one question (decisions/0226): the same input the question shows in «درمان جدید», so the
 * default is always one the form accepts; emptied, the question starts empty.
 */
function FieldDefault({ field, error, onChange }: { field: ServiceField; error?: string; onChange: (v: ServiceField['default']) => void }) {
    const set = (v: Record<string, unknown>) => {
        const raw = v[field.key];
        const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length);
        onChange(empty ? undefined : field.type === 'number' ? Number(raw) : (raw as ServiceField['default']));
    };
    return (
        <div className="rounded-xl bg-canvas p-3">
            <ServiceForm fields={[{ ...field, label: 'مقدار پیش‌فرض', required: false, hint: 'در «درمان جدید» با این مقدار شروع می‌شود؛ برای هر بیمار قابل تغییر است.' }]} value={{ [field.key]: field.default }} onChange={set} errors={error ? { [`form.${field.key}`]: error } : {}} />
        </div>
    );
}
