/**
 * A doctor's clinical preferences: the default values of each catalogue action, the wire sequence and the starting
 * values of each treatment's session templates (decisions/0228).
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import ActionFields from '@/Components/clinical/ActionFields';
import type { ActionDef, DetailValue } from '@/Components/clinical/types';
import { Card, ChoiceCards, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { useBranch } from '@/lib/branches';
import { faNum } from '@/lib/format';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Save, Trash2 } from '@/lib/icons';

interface WireStep { material: string; size: string }
type Values = Record<string, DetailValue>;
interface Preferences { defaults: Record<string, Values>; wire_sequence: WireStep[]; template_defaults: Record<string, Record<string, Values>> }
/** A treatment with the forms of its session templates (decisions/0228). */
interface TreatmentTemplates { code: string; name: string; templates: ActionDef[] }

/**
 * «ترجیحات بالینی من» and «تنظیم‌های پیش‌فرض بالینی مطب» (phase 2.3, decisions/0059): the values new actions
 * start with. The clinic's defaults sit under every doctor's; a doctor's sit under the patient's state.
 * Only the doctor's page has the wire sequence, which «تعویض وایر» follows one step at a time. Session
 * templates moved to each treatment's visit cards on «ویزیت‌ها» (decisions/0227, 0287); a doctor sets their own
 * starting values for those templates here, values only, over the treatment's defaults (decisions/0228).
 */
export default function ClinicalPreferencesEdit({ scope, actions, prefs, jaws, treatments }: { scope: 'mine' | 'clinic'; actions: ActionDef[]; prefs: Preferences; jaws: Record<string, string>; treatments: TreatmentTemplates[] }) {
    // The wire sequence is orthodontic (decisions/0280): offered only where the practice works in it.
    const ortho = useBranch('ortho');
    const form = useForm<Preferences>({ defaults: prefs.defaults, wire_sequence: prefs.wire_sequence, template_defaults: prefs.template_defaults ?? {} });
    const errs = form.errors as Record<string, string>;
    const [open, setOpen] = useState<string | null>(null);
    const mine = scope === 'mine';
    // Every field is optional here: a preference names only what it wants to prefill.
    const optional = (a: ActionDef): ActionDef => ({ ...a, fields: a.fields.map((f) => ({ ...f, required: false })) });
    const errorsOf = (code: string) => Object.fromEntries(Object.entries(errs).filter(([k]) => k.startsWith(`defaults.${code}.`)).map(([k, v]) => [`details.${k.slice(`defaults.${code}.`.length)}`, v]));
    const setValue = (code: string, key: string, v: DetailValue) => {
        const next = { ...form.data.defaults[code], [key]: v };
        if (v === undefined) delete next[key];
        form.setData('defaults', { ...form.data.defaults, [code]: next });
    };
    const save = () => form.put(route(mine ? 'clinical_preferences.mine.update' : 'clinical_preferences.clinic.update'), { preserveScroll: true });
    const filled = (code: string) => Object.values(form.data.defaults[code] ?? {}).filter((v) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)).length;

    return (
        <AppLayout title={mine ? 'ترجیحات بالینی من' : 'تنظیم‌های پیش‌فرض بالینی مطب'}>
            <PageHeader
                title={mine ? 'ترجیحات بالینی من' : 'تنظیم‌های پیش‌فرض بالینی مطب'}
                subtitle={mine ? 'هر کار درمانی‌ای که برای بیماران شما ثبت می‌شود با همین مقدارها شروع می‌شود؛ قابل تغییر در همان لحظه.' : 'مقدارهای آغازین کارهای درمانی برای همهٔ پزشکان؛ ترجیح هر پزشک روی این‌ها می‌نشیند.'}
                actions={<button type="button" className="btn-primary" disabled={form.processing} onClick={save}><Save size={16} />ذخیره</button>}
            />
            <div className="grid gap-5">
                {mine && ortho && <WireSequence actions={actions} steps={form.data.wire_sequence} errors={errs} onChange={(v) => form.setData('wire_sequence', v)} />}
                {mine && treatments.length > 0 ? (
                    <TemplateValues treatments={treatments} values={form.data.template_defaults} errors={errs} jaws={jaws} optional={optional} onChange={(v) => form.setData('template_defaults', v)} />
                ) : (
                    <p className="text-[13px] text-muted">فرم جلسهٔ هر ویزیت در صفحهٔ همان درمان، زبانهٔ «ویزیت‌ها»، در کارت همان ویزیت است.</p>
                )}
                <Card title="مقدارهای آغازین هر کار درمانی" padded={false}>
                    <ul className="divide-y divide-line">
                        {actions.map((a) => (
                            <li key={a.code}>
                                <button type="button" className="flex min-h-14 w-full items-center gap-3 px-5 text-right" aria-expanded={open === a.code} onClick={() => setOpen(open === a.code ? null : a.code)}>
                                    <span className="flex-1 font-medium">{a.label}</span>
                                    {filled(a.code) > 0 && <span className="text-[12px] text-brand-700">{faNum(filled(a.code))} مقدار</span>}
                                    <ChevronDown size={16} className={`text-faint transition-transform ${open === a.code ? 'rotate-180' : ''}`} />
                                </button>
                                {open === a.code && (
                                    <div className="border-t border-line bg-canvas px-5 py-4">
                                        <ActionFields action={optional(a)} values={form.data.defaults[a.code] ?? {}} errors={errorsOf(a.code)} jaws={jaws} onChange={(k, v) => setValue(a.code, k, v)} />
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                </Card>
            </div>
        </AppLayout>
    );
}

/** The doctor's usual order of wires, e.g. 014 NiTi → 016 NiTi → 16×22 NiTi → 19×25 steel. */
function WireSequence({ actions, steps, errors, onChange }: { actions: ActionDef[]; steps: WireStep[]; errors: Record<string, string>; onChange: (v: WireStep[]) => void }) {
    const wire = actions.find((a) => a.code === 'wire');
    if (!wire) return null;
    const materials = wire.fields.find((f) => f.key === 'material')?.options ?? [];
    const sizes = wire.fields.find((f) => f.key === 'size')?.options ?? [];
    const label = (s: WireStep) => `${sizes.find((o) => o.value === s.size)?.label ?? s.size} ${materials.find((o) => o.value === s.material)?.label ?? s.material}`;
    const set = (i: number, patch: Partial<WireStep>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    const move = (i: number, by: number) => {
        const next = [...steps];
        const [s] = next.splice(i, 1);
        next.splice(i + by, 0, s);
        onChange(next);
    };
    const add = () => onChange([...steps, steps.at(-1) ?? { material: materials[0]?.value ?? '', size: sizes[0]?.value ?? '' }]);
    return (
        <Card title="ترتیب سیم‌ها" actions={<button type="button" className="btn-ghost text-[13px]" onClick={add}><Plus size={16} />سیم</button>}>
            <p className="mb-3 text-[13px] text-muted">
                «تعویض وایر» سیم بعدیِ همین ترتیب را پیشنهاد می‌کند.
                {steps.length > 0 && <> ترتیب شما: {steps.map(label).join(' ← ')}</>}
            </p>
            {steps.length === 0 && <p className="text-center text-muted">هنوز ترتیبی ننوشته‌اید.</p>}
            <ol className="grid gap-3">
                {steps.map((s, i) => (
                    <li key={i} className="grid gap-2 rounded-xl border border-line p-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{faNum(i + 1)}. {label(s)}</span>
                            <div className="flex gap-1">
                                <button type="button" className="btn-ghost min-h-10 px-2" aria-label="بالاتر" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                                <button type="button" className="btn-ghost min-h-10 px-2" aria-label="پایین‌تر" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                                <button type="button" className="btn-ghost min-h-10 px-2 text-bad" aria-label="حذف سیم" onClick={() => onChange(steps.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                            </div>
                        </div>
                        <ChoiceCards size="sm" columns={4} label="جنس" value={s.material} onChange={(v) => set(i, { material: v })} options={materials} />
                        <ChoiceCards size="sm" columns={4} label="اندازه" value={s.size} onChange={(v) => set(i, { size: v })} options={sizes} />
                        {errors[`wire_sequence.${i}`] && <p className="text-[13px] text-bad">{errors[`wire_sequence.${i}`]}</p>}
                    </li>
                ))}
            </ol>
        </Card>
    );
}

/** A field's own default in words, e.g. «۱۴ ساعت» or «هر ۳ روز», so the doctor sees what their value replaces. */
function defaultWords(f: ActionDef['fields'][number], jaws: Record<string, string>): string {
    const v = f.default;
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '';
    const label = (x: unknown) => f.options.find((o) => o.value === String(x))?.label ?? jaws[String(x)] ?? String(x);
    if (f.type === 'number') return `${faNum(Number(v))}${f.unit ? ` ${f.unit}` : ''}`;
    return Array.isArray(v) ? v.map(label).join('، ') : label(v);
}

/** The template's fields labelled with the treatment's default, all optional. */
const withTreatmentDefaults = (t: ActionDef, jaws: Record<string, string>, optional: (a: ActionDef) => ActionDef): ActionDef => {
    const a = optional(t);
    return { ...a, fields: a.fields.map((f) => (defaultWords(f, jaws) ? { ...f, label: `${f.label} (پیش‌فرض درمان: ${defaultWords(f, jaws)})` } : f)) };
};

/**
 * «پیش‌فرض‌های من در الگوهای جلسه» (decisions/0228): for each treatment's template, the values this doctor's
 * sessions start with, over the treatment's own (named beside each field); an empty field keeps the
 * treatment's. A value from the patient's last session («از جلسهٔ قبل») still wins over these.
 */
function TemplateValues({ treatments, values, errors, jaws, optional, onChange }: {
    treatments: TreatmentTemplates[];
    values: Preferences['template_defaults'];
    errors: Record<string, string>;
    jaws: Record<string, string>;
    optional: (a: ActionDef) => ActionDef;
    onChange: (v: Preferences['template_defaults']) => void;
}) {
    const [open, setOpen] = useState<string | null>(null);
    const keyOf = (t: ActionDef) => t.code.replace(/^tpl_/, '');
    const set = (code: string, key: string, field: string, v: DetailValue) => {
        const next = { ...values[code]?.[key], [field]: v };
        if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete next[field];
        onChange({ ...values, [code]: { ...values[code], [key]: next } });
    };
    const errorsOf = (code: string, key: string) => {
        const at = `template_defaults.${code}.${key}.`;
        return Object.fromEntries(Object.entries(errors).filter(([k]) => k.startsWith(at)).map(([k, v]) => [`details.${k.slice(at.length)}`, v]));
    };
    const count = (code: string, key: string) => Object.keys(values[code]?.[key] ?? {}).length;
    return (
        <Card title="پیش‌فرض‌های من در الگوهای جلسه" padded={false}>
            <p className="px-5 pt-3 text-[13px] text-muted">مقدارهایی که جلسه‌های شما با آن شروع می‌شود؛ فیلد خالی همان پیش‌فرض درمان را می‌گیرد که کنار هر فیلد آمده است. فیلدها را مدیر در صفحهٔ هر درمان می‌سازد.</p>
            {treatments.map((tr) => (
                <section key={tr.code} aria-label={tr.name}>
                    <h3 className="px-5 pb-1 pt-4 text-[13px] font-semibold text-muted">{tr.name}</h3>
                    <ul className="divide-y divide-line border-y border-line">
                        {tr.templates.map((t) => {
                            const id = `${tr.code}.${keyOf(t)}`;
                            return (
                                <li key={id}>
                                    <button type="button" className="flex min-h-14 w-full items-center gap-3 px-5 text-right" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
                                        <span className="flex-1 font-medium">{t.label}</span>
                                        {count(tr.code, keyOf(t)) > 0 && <span className="text-[12px] text-brand-700">{faNum(count(tr.code, keyOf(t)))} مقدار</span>}
                                        <ChevronDown size={16} className={`text-faint transition-transform ${open === id ? 'rotate-180' : ''}`} />
                                    </button>
                                    {open === id && (
                                        <div className="border-t border-line bg-canvas px-5 py-4">
                                            <ActionFields action={withTreatmentDefaults(t, jaws, optional)} values={values[tr.code]?.[keyOf(t)] ?? {}} errors={errorsOf(tr.code, keyOf(t))} jaws={jaws} onChange={(k, v) => set(tr.code, keyOf(t), k, v)} />
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
        </Card>
    );
}
