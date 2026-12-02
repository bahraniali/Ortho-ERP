/**
 * «لابراتوار» on the treatment page (decisions/0290, owner's decision 2026-11-09): «این درمان کار لابراتواری
 * دارد» and the list of the treatment's lab works, each with its usual lab and price line, its approximate
 * cost to the clinic, its try-in rounds and the days each takes. Which patient gets which work is set beside
 * the start question's options («انتخاب‌ها و قیمت»), and after which visit it is ordered on each visit's card
 * (per session on «پیشرفته › لابراتوار», `VisitLab`, decisions/0296): each rule is edited in one place and only read here.
 *
 * Each work also holds the doctor's order form (decisions/0291): its fields, drawn with the catalogue's field
 * editor. Each field is linked to a start question or a field of one of the treatment's session actions by a pick
 * from a list (decisions/0301); a field made before links is still prefilled from the same key.
 *
 * Rules: the data is the definition's `lab` (server/src/domain/services/labWorks.ts), saved with the draft. A
 * work's key never changes once made, since jobs and answers hold it. A general visit's «منتظر کار لابراتوار» is
 * only shown here: it changes every treatment, so it is set in «نوبت‌های عمومی» (decisions/0301).
 */
import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import FieldListEditor from '@/Components/clinical/FieldListEditor';
import type { ActionDef, ActionField, FieldLink } from '@/Components/clinical/types';
import type { LabOption } from '@/Components/labwork/types';
import type { TypeRow } from '@/Components/services/TypeEditor';
import { Badge, Card, ChoiceCards, Field, NumberInput, Toggle } from '@/Components/ui';
import { faNum, money } from '@/lib/format';
import { ChevronDown, Plus, Trash2 } from '@/lib/icons';

export interface LabStep { name: string; days: number; optional: boolean }
export interface LabWork { key: string; name: string; lab_id: number | null; price_id: number | null; steps: LabStep[]; final_days: number | null; answers: Record<string, string>; order_after: string[]; order_fields?: ActionField[] }
export interface TreatmentLab { enabled: boolean; works: LabWork[] }

const choice = (key: string, label: string, pairs: Record<string, string>, required = false): ActionField => ({ key, label, type: 'choice', required, options: Object.entries(pairs).map(([value, l]) => ({ value, label: l })) });
const NOTE_FIELD: ActionField = { key: 'note', label: 'توضیح برای لابراتوار', type: 'textarea', required: false, options: [] };
const JAW_FIELD: ActionField = { key: 'jaw', label: 'فک', type: 'jaw', required: true, options: [] };
const TEETH_FIELD: ActionField = { key: 'teeth', label: 'دندان‌ها', type: 'teeth', required: true, options: [] };
/** A removable plate's order (owner's example 2026-11-09: jaw, design, clasps, screw, colour, note). */
const PLATE_FIELDS: ActionField[] = [
    JAW_FIELD,
    choice('design', 'طرح پلاک', { hawley: 'هاولی', expansion: 'اکسپنشن', twin_block: 'توین‌بلاک' }),
    choice('clasps', 'کلاسپ', { adams: 'آدامز', ball: 'بال', c_clasp: 'C' }),
    choice('screw', 'پیچ', { none: 'ندارد', midline: 'وسط', sectional: 'قطعه‌ای' }),
    choice('colour', 'رنگ آکریل', { clear: 'بی‌رنگ', pink: 'صورتی', blue: 'آبی', mixed: 'رنگی' }),
    NOTE_FIELD,
];
const CROWN_FIELDS: ActionField[] = [TEETH_FIELD, choice('material', 'جنس', { zirconia: 'زیرکونیا', pfm: 'متال‌سرامیک', emax: 'ای‌مکس' }, true), { key: 'shade', label: 'رنگ', type: 'text', required: false, options: [] }, NOTE_FIELD];
const DENTURE_FIELDS: ActionField[] = [JAW_FIELD, { key: 'shade', label: 'رنگ دندان', type: 'text', required: false, options: [] }, NOTE_FIELD];

/**
 * Common works to start from (owner's examples 2026-11-09); the days are a guess the clinic corrects, and each
 * comes with an order form the clinic changes as it likes. A field keyed like a start question (e.g. `jaw`) is
 * prefilled from the patient's answer.
 */
const PRESETS: Array<Pick<LabWork, 'name' | 'steps' | 'order_fields'>> = [
    { name: 'پلاک هاولی', steps: [], order_fields: PLATE_FIELDS },
    { name: 'پلاک اکسپنشن', steps: [], order_fields: PLATE_FIELDS },
    { name: 'توین‌بلاک', steps: [], order_fields: PLATE_FIELDS },
    { name: 'روکش', steps: [{ name: 'امتحان', days: 5, optional: true }], order_fields: CROWN_FIELDS },
    { name: 'پروتز کامل', steps: [{ name: 'رکورد بایت', days: 5, optional: false }, { name: 'امتحان مومی', days: 5, optional: false }], order_fields: DENTURE_FIELDS },
];

/** A new work's key: the first `work_<n>` the treatment has not used. */
function freeKey(works: LabWork[]): string {
    let n = works.length + 1;
    while (works.some((w) => w.key === `work_${n}`)) n++;
    return `work_${n}`;
}

/** The rounds of a work in words: «رکورد بایت ← امتحان مومی ← تحویل». */
export const roundsText = (w: Pick<LabWork, 'steps'>) => [...w.steps.map((s) => `${s.name}${s.optional ? ' (اختیاری)' : ''}`), 'تحویل'].join(' ← ');

/**
 * Inputs: the treatment's `lab`, the clinic's labs with their price lists, the start questions (to name a work's
 * answer), the treatment's visits (to name where it is ordered), `error(path)`; `onChange` hands back `lab`.
 */
export default function LabWorks({ lab, labs, fields, actions, visits, fieldTypes, error, onChange }: {
    lab: TreatmentLab;
    labs: LabOption[];
    fields: Array<{ key: string; label: string; options: Array<{ value: string; label: string }> }>;
    /** The treatment's own session actions, whose fields an order field may read (decisions/0301). */
    actions: ActionDef[];
    visits: Array<{ code: string; name: string }>;
    /** The catalogue's field kinds by name, for the order form's editor. */
    fieldTypes: Record<string, string>;
    error: (path: string) => string | undefined;
    onChange: (lab: TreatmentLab) => void;
}) {
    const [open, setOpen] = useState<number | null>(null);
    const setWork = (i: number, patch: Partial<LabWork>) => onChange({ ...lab, works: lab.works.map((w, j) => (j === i ? { ...w, ...patch } : w)) });
    const add = (preset: Pick<LabWork, 'name' | 'steps' | 'order_fields'>) => {
        const only = labs.length === 1 ? labs[0] : null;
        const price = only?.prices.find((p) => p.name.trim() === preset.name);
        onChange({ ...lab, works: [...lab.works, { key: freeKey(lab.works), name: preset.name, lab_id: only?.id ?? null, price_id: price?.id ?? null, steps: preset.steps, final_days: null, answers: {}, order_after: [], order_fields: preset.order_fields ?? [NOTE_FIELD] }] });
        setOpen(lab.works.length);
    };
    const answerText = (w: LabWork) => Object.entries(w.answers).map(([k, v]) => {
        const f = fields.find((x) => x.key === k);
        return `${f?.label ?? k}: ${f?.options.find((o) => o.value === v)?.label ?? v}`;
    }).join('، ');
    return (
        <Card title="لابراتوار">
            <Toggle checked={lab.enabled} onChange={(enabled) => onChange({ ...lab, enabled })} label="این درمان کار لابراتواری دارد" />
            {!lab.enabled && <p className="mt-2 text-[13px] text-muted">روشن کنید تا کارهای لابراتواری این درمان را بچینید؛ بعد از جلسه‌ای که می‌گویید، کار لابراتوار خودش در «آماده ارسال» ساخته می‌شود.</p>}
            {lab.enabled && (
                <div className="mt-4 grid gap-3">
                    <h3 className="font-medium">کارهای لابراتواری این درمان</h3>
                    {!labs.length && <p className="text-[13px] text-muted">لابراتوار همکاری ثبت نشده؛ در «لابراتوارهای همکار» اضافه کنید.</p>}
                    {lab.works.length > 1 && <p className="text-[13px] text-muted">این درمان چند کار دارد: در «مشخصات و قیمت» کنار هر گزینهٔ پرسش شروع درمان، کار لابراتواری آن را بگذارید.</p>}
                    <ul className="grid gap-2">
                        {lab.works.map((w, i) => {
                            const labOf = labs.find((l) => l.id === w.lab_id);
                            const price = labOf?.prices.find((p) => p.id === w.price_id);
                            const at = `lab.works.${i}`;
                            const problem = ['name', 'lab_id', 'price_id', 'answers', 'order_after', 'order_fields'].map((k) => error(`${at}.${k}`)).find(Boolean);
                            return (
                                <li key={w.key} className="rounded-xl border border-line">
                                    <button type="button" className="flex min-h-12 w-full flex-wrap items-center gap-2 px-3 py-2 text-right" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                                        <span className="min-w-0 flex-1">
                                            <span className="block font-medium">{w.name}</span>
                                            <span className="block text-[12px] text-muted">{labOf?.name ?? 'بدون لابراتوار'} · {roundsText(w)}</span>
                                        </span>
                                        {price ? <Badge tone="brand">هزینهٔ تقریبی برای مطب {money(price.price)}</Badge> : <Badge>بدون قیمت</Badge>}
                                        {problem && <Badge tone="warn">ایراد</Badge>}
                                        <ChevronDown size={16} className={`text-faint transition-transform ${open === i ? 'rotate-180' : ''}`} />
                                    </button>
                                    {open === i && (
                                        <div className="grid gap-3 border-t border-line p-3">
                                            <Field label="نام کار" error={error(`${at}.name`)}><input className="input" value={w.name} onChange={(ev) => setWork(i, { name: ev.target.value })} /></Field>
                                            <Field label="لابراتوار" error={error(`${at}.lab_id`)} hint={w.lab_id ? undefined : 'بدون لابراتوار، کار خودکار ساخته نمی‌شود.'}>
                                                <ChoiceCards size="sm" columns={3} allowEmpty value={w.lab_id} onChange={(v) => setWork(i, { lab_id: v, price_id: null })} options={labs.map((l) => ({ value: l.id, label: l.name }))} />
                                            </Field>
                                            {labOf && labOf.prices.length > 0 && (
                                                <Field label="کار از فهرست قیمت این لابراتوار" error={error(`${at}.price_id`)}>
                                                    <ChoiceCards size="sm" columns={2} allowEmpty value={w.price_id} onChange={(v) => setWork(i, { price_id: v })} options={labOf.prices.map((p) => ({ value: p.id, label: p.name, hint: money(p.price) }))} />
                                                </Field>
                                            )}
                                            <Rounds work={w} turnaround={price?.turnaround_days ?? null} onChange={(patch) => setWork(i, patch)} />
                                            <OrderForm work={w} sources={linkSources(fields, actions)} fieldTypes={fieldTypes} error={(k) => error(`${at}.order_fields${k ? `.${k}` : ''}`)} onChange={(order_fields) => setWork(i, { order_fields })} />
                                            <dl className="grid gap-1 rounded-xl bg-canvas p-3 text-[13px]">
                                                <div><dt className="inline text-muted">برای کدام بیمار: </dt><dd className="inline">{Object.keys(w.answers).length ? answerText(w) : 'همهٔ بیماران این درمان'}</dd>{error(`${at}.answers`) && <p className="text-bad">{error(`${at}.answers`)}</p>}</div>
                                                <div><dt className="inline text-muted">سفارش بعد از جلسه: </dt><dd className="inline">{w.order_after.map((c) => visits.find((v) => v.code === c)?.name ?? c).join('، ') || 'هیچ‌کدام؛ در «مسیر درمان» یک «کار لابراتوار» زیر جلسهٔ قالب‌گیری بگذارید'}</dd>{error(`${at}.order_after`) && <p className="text-bad">{error(`${at}.order_after`)}</p>}</div>
                                            </dl>
                                            <div className="flex justify-end">
                                                <button type="button" className="btn-ghost text-bad" onClick={() => { onChange({ ...lab, works: lab.works.filter((_, j) => j !== i) }); setOpen(null); }}><Trash2 size={16} />حذف کار</button>
                                            </div>
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] text-muted">افزودن:</span>
                        {PRESETS.map((p) => <button key={p.name} type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => add(p)}><Plus size={14} />{p.name}</button>)}
                        <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => add({ name: 'کار لابراتوار', steps: [], order_fields: [NOTE_FIELD] })}><Plus size={14} />کار دیگر</button>
                    </div>
                </div>
            )}
        </Card>
    );
}

/** One thing an order field can read: a start question or a session action's field, named for the list. */
interface LinkSource { link: FieldLink; label: string }

/** Every start question and every field of the treatment's own actions, as the link list offers them. Pure. */
export function linkSources(fields: Array<{ key: string; label: string }>, actions: ActionDef[]): LinkSource[] {
    return [
        ...fields.map((f) => ({ link: { source: 'start' as const, key: f.key }, label: `پرسش شروع: ${f.label}` })),
        ...actions.flatMap((a) => a.fields.map((f) => ({ link: { source: 'action' as const, action: a.code, key: f.key }, label: `${a.label}: ${f.label}` }))),
    ];
}

const linkId = (l: FieldLink) => `${l.source}:${l.action ?? ''}:${l.key}`;

/**
 * «از کجا پر شود»: a pick from the questions and action fields; without one, a field made before links keeps the
 * old same-key match, which the hint names when it finds one.
 */
function LinkPicker({ field, sources, onChange }: { field: ActionField; sources: LinkSource[]; onChange: (from: FieldLink | undefined) => void }) {
    const byKey = !field.from ? sources.find((s) => s.link.key === field.key) : undefined;
    return (
        <Field label="از کجا پر شود" hint={byKey ? `بدون انتخاب، از «${byKey.label}» پر می‌شود (هم‌نام).` : 'پزشک هنگام امضای دستور می‌بیند و کامل می‌کند.'}>
            <select className="input" value={field.from ? linkId(field.from) : ''} onChange={(ev) => onChange(sources.find((s) => linkId(s.link) === ev.target.value)?.link)}>
                <option value="">— خالی، پزشک پر می‌کند —</option>
                {sources.map((s) => <option key={linkId(s.link)} value={linkId(s.link)}>{s.label}</option>)}
            </select>
        </Field>
    );
}

/**
 * The work's order form (decisions/0291), folded until opened: the fields the doctor's order asks, in the
 * catalogue's field editor, each with where its first value comes from (decisions/0301).
 */
function OrderForm({ work, sources, fieldTypes, error, onChange }: { work: LabWork; sources: LinkSource[]; fieldTypes: Record<string, string>; error: (path: string) => string | undefined; onChange: (fields: ActionField[]) => void }) {
    const [open, setOpen] = useState(false);
    const fields = work.order_fields ?? [];
    return (
        <div className="rounded-xl border border-line">
            <button type="button" className="flex min-h-11 w-full items-center gap-2 px-3 text-right" aria-expanded={open} onClick={() => setOpen(!open)}>
                <span className="flex-1">
                    <span className="block font-medium">فرم دستور لابراتوار</span>
                    <span className="block text-[12px] text-muted">{fields.length ? fields.map((f) => f.label).join('، ') : 'بدون فیلد؛ پزشک فقط امضا می‌کند'}</span>
                </span>
                {error('') && <Badge tone="warn">ایراد</Badge>}
                <ChevronDown size={16} className={`text-faint transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div className="grid gap-2 border-t border-line p-3">
                    <p className="text-[13px] text-muted">بعد از امضای جلسه، هر فیلد از جایی که برایش انتخاب شده پر می‌شود؛ پزشک می‌بیند، کامل می‌کند و امضا می‌کند.</p>
                    {error('') && <p className="text-[13px] text-bad">{error('')}</p>}
                    <FieldListEditor fields={fields} fieldTypes={fieldTypes} error={error} onChange={onChange} extra={(f, set) => <LinkPicker field={f} sources={sources} onChange={(from) => set({ from })} />} />
                </div>
            )}
        </div>
    );
}

/** A work's rounds: its try-ins (none, one or several, each with its days) and the delivery round's days. */
function Rounds({ work, turnaround, onChange }: { work: LabWork; turnaround: number | null; onChange: (patch: Partial<LabWork>) => void }) {
    const setStep = (i: number, patch: Partial<LabStep>) => onChange({ steps: work.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
    const total = work.steps.reduce((n, s) => n + s.days, 0) + (work.final_days ?? turnaround ?? 7);
    return (
        <Field label="مراحل امتحان و روزهای هر رفت‌وبرگشت" hint={`با این روزها تاریخ تحویل و «دیرکرد» خودش حساب می‌شود؛ جمعاً حدود ${faNum(total)} روز کار لابراتوار.`}>
            <ol className="grid gap-2">
                {work.steps.map((s, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2">
                        <input className="input min-w-0 flex-1" aria-label="نام مرحله" value={s.name} onChange={(ev) => setStep(i, { name: ev.target.value })} />
                        <NumberInput className="input w-20" aria-label="روز" value={s.days} onChange={(ev) => setStep(i, { days: Math.max(1, Number(ev.target.value || 1)) })} />
                        <span className="text-[13px] text-muted">روز</span>
                        <Toggle checked={s.optional} onChange={(optional) => setStep(i, { optional })} label="اختیاری" />
                        <button type="button" className="btn-ghost min-h-10 px-2 text-bad" aria-label="حذف مرحله" onClick={() => onChange({ steps: work.steps.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>
                    </li>
                ))}
                <li className="flex flex-wrap items-center gap-2">
                    <span className="flex-1 font-medium">تحویل</span>
                    <NumberInput className="input w-20" aria-label="روز تحویل" placeholder={turnaround ? faNum(turnaround) : '۷'} value={work.final_days ?? ''} onChange={(ev) => onChange({ final_days: ev.target.value ? Math.max(1, Number(ev.target.value)) : null })} />
                    <span className="text-[13px] text-muted">روز</span>
                </li>
            </ol>
            <button type="button" className="btn-ghost mt-1 text-[13px]" onClick={() => onChange({ steps: [...work.steps, { name: 'امتحان', days: 5, optional: false }] })}><Plus size={16} />مرحلهٔ امتحان</button>
        </Field>
    );
}

/**
 * «این جلسه منتظر کار لابراتوار است» in a session card (decisions/0111, 0317): the visit type's own switch, saved at
 * once because booking reads it from the type, for a wait no lab row says (an ORTHO Lab order, e.g. an aligner
 * delivery). Which work is ordered where, and the wait after it, are the list's lab rows («کار لابراتوار»). A
 * general visit's switch is shown, not changed: it belongs to every treatment that books it (decisions/0301).
 */
export function VisitLab({ type }: { type: TypeRow }) {
    const setWaits = (needs_lab: boolean) => router.put(route('settings.types.update', type.id), {
        name: type.name, duration_min: type.duration_min, buffer_min: type.buffer_min, needs_clinician: !!type.needs_clinician, resource_kind: type.resource_kind, self_bookable: !!type.self_bookable, fee: type.fee,
        is_heavy: !!type.is_heavy, color: type.color, is_active: !!type.is_active, sort: type.sort, needs: JSON.parse(JSON.stringify(type.needs)), needs_lab, service_id: type.service_id,
    }, { preserveScroll: true, preserveState: true, async: true });
    return (
        <div className="grid gap-2 text-[13px]">
            {type.service_id ? (<>
                <Toggle checked={!!type.needs_lab} onChange={setWaits} label="این جلسه منتظر کار لابراتوار است" />
                <p className="text-muted">نوبت این جلسه تا کار لابراتوار برنگشته با هشدار ثبت می‌شود. این گزینه همین حالا ذخیره می‌شود.</p>
            </>) : (
                <p className="text-muted">
                    ویزیت عمومی است و {type.needs_lab ? 'منتظر کار لابراتوار می‌ماند' : 'منتظر کار لابراتوار نمی‌ماند'}؛ برای همهٔ درمان‌هاست و در{' '}
                    <Link href={route('settings.types')} className="text-brand-700 hover:underline">نوبت‌های عمومی</Link> تغییر می‌کند.
                </p>
            )}
        </div>
    );
}
