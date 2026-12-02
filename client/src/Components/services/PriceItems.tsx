/**
 * The price levels and extra services of a treatment, edited on the service page (decisions/0131).
 * Each one is a «قلم قیمت»: price and the patient's wording; a level also says how many of each extra its
 * price covers and may have its own installment plan. One place per setting (decisions/0301): the doctor's
 * default share is edited in «دستمزد پزشکان» (`DefaultShares`), the stock an item takes in «مواد مصرفی»
 * (`ItemMaterials`), a visit's type and length in «جلسه‌ها»; here they are only read, with a link there. A level's
 * own visit type and length (before decisions/0296, never read by the server) are shown only to be removed.
 *
 * Keys are made here and never shown: they tie a level's «شامل» to an extra and later the patient's
 * offer to the item, so renaming an item never breaks them.
 * Never: compute charges or shares; it only edits the definition the server checks.
 */
import { type ReactNode, useState } from 'react';
import { Badge, Field, NumberInput, Toggle } from '@/Components/ui';
import MoneyInput from '@/Components/MoneyInput';
import { faNum, money, moneyUnitLabel } from '@/lib/format';
import { ChevronDown, Plus, Trash2 } from '@/lib/icons';
import { UNIT_LABELS, type PriceUnit } from '@/lib/priceUnits';

export interface Installments { prepay_percent: number; count: number; spacing_days: number }
interface ItemBase {
    key: string;
    label: string;
    amount: number;
    patient_label: string;
    patient_note: string;
    doctor_share: { percent: number; fixed: number };
    materials: Array<{ item_id: number; qty: number }>;
    appointment_type: string | null;
    minutes: number | null;
}
export interface Level extends ItemBase { unit?: PriceUnit; included: Record<string, number>; installments: Installments | null; action: string | null; answers: Record<string, string> }
export interface Extra extends ItemBase { action: string | null }
export interface Pricing { base: number; unit?: PriceUnit; levels: Level[]; default_level: string | null; extras: Extra[] }

/** What an item may point to, from the server. */
export interface PriceRefs {
    stock_items: Array<{ id: number; name: string; usage_unit: string }>;
    actions: Array<{ code: string; label: string }>;
    appointment_types: Array<{ code: string; name: string }>;
}

const blank = (key: string, label: string): ItemBase => ({ key, label, amount: 0, patient_label: '', patient_note: '', doctor_share: { percent: 0, fixed: 0 }, materials: [], appointment_type: null, minutes: null });

/** A key not used yet in the list, e.g. `level_3`. */
function freshKey(prefix: string, used: string[]): string {
    let n = used.length + 1;
    while (used.includes(`${prefix}_${n}`)) n++;
    return `${prefix}_${n}`;
}

/**
 * Inputs: the definition's `pricing` and `onChange` with the new one, `refs` for the pickers,
 * `error(path)` for the server's messages, `plan` the service's installment plan (a level
 * without its own uses it) and `questions`, the form's select fields a level can answer
 * (e.g. «نوع براکت», decisions/0186). No side effects.
 */
export default function PriceItems({ pricing, onChange, refs, error, plan, questions, levelExtra, onOpen }: { pricing: Pricing; onChange: (p: Pricing) => void; refs: PriceRefs; error: (path: string) => string | undefined; plan: Installments; questions: Array<{ key: string; label: string; options: Array<{ value: string; label: string }> }>; /** Shown inside each level, e.g. its insurers' tariffs (decisions/0223). */ levelExtra?: (level: { key: string; amount: number; unit?: PriceUnit }) => ReactNode; /** Opens the place that owns a setting shown here read-only (`fees`, `materials`). */ onOpen: (at: string) => void }) {
    const [open, setOpen] = useState<string | null>(null);
    const set = (patch: Partial<Pricing>) => onChange({ ...pricing, ...patch });
    const setLevel = (i: number, patch: Partial<Level>) => set({ levels: pricing.levels.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
    const setExtra = (i: number, patch: Partial<Extra>) => set({ extras: pricing.extras.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    const defaultKey = pricing.default_level ?? pricing.levels[0]?.key ?? null;

    const addLevel = () => {
        const key = freshKey('level', pricing.levels.map((l) => l.key));
        // A new level is priced per the same unit as the last one: a treatment's levels are usually all per tooth or not.
        set({ levels: [...pricing.levels, { ...blank(key, `سطح ${faNum(pricing.levels.length + 1)}`), unit: pricing.levels.at(-1)?.unit ?? pricing.unit ?? 'treatment', included: {}, installments: null, action: null, answers: {} }] });
        setOpen(key);
    };
    const addExtra = () => {
        const key = freshKey('extra', pricing.extras.map((x) => x.key));
        set({ extras: [...pricing.extras, { ...blank(key, 'خدمت جانبی'), action: null }] });
        setOpen(key);
    };
    const removeLevel = (i: number) => {
        const gone = pricing.levels[i].key;
        set({ levels: pricing.levels.filter((_, j) => j !== i), default_level: pricing.default_level === gone ? null : pricing.default_level });
    };
    /** An extra leaves every level's «شامل» with it. */
    const removeExtra = (i: number) => {
        const gone = pricing.extras[i].key;
        set({
            extras: pricing.extras.filter((_, j) => j !== i),
            levels: pricing.levels.map((l) => ({ ...l, included: Object.fromEntries(Object.entries(l.included).filter(([k]) => k !== gone)) })),
        });
    };

    return (
        <div className="grid gap-5">
            <section className="grid gap-2" aria-label="سطح‌های قیمت">
                <header className="flex items-center justify-between gap-2">
                    <h3 className="font-medium">سطح‌های قیمت</h3>
                    <button type="button" className="btn-ghost text-[13px]" onClick={addLevel}><Plus size={16} />سطح</button>
                </header>
                {pricing.levels.length === 0 && <p className="text-[13px] text-muted">بدون سطح، قیمت پایه قیمت این درمان است. برای چند گزینه (مثلاً فلزی و سرامیکی) سطح بسازید.</p>}
                {error('pricing.default_level') && <p className="text-[12px] text-bad">{error('pricing.default_level')}</p>}
                <ul className="grid gap-2">
                    {pricing.levels.map((l, i) => (
                        <ItemRow key={l.key} item={l} per={l.unit} open={open === l.key} onToggle={() => setOpen(open === l.key ? null : l.key)} badge={l.key === defaultKey ? <Badge tone="brand">پیش‌فرض</Badge> : null}>
                            <ItemFields item={l} at={`pricing.levels.${i}`} onChange={(p) => setLevel(i, p)} refs={refs} error={error} onOpen={onOpen} />
                            <UnitPicker value={l.unit ?? 'treatment'} onChange={(unit) => setLevel(i, { unit })} error={error(`pricing.levels.${i}.unit`)} />
                            <Field label="شامل این سطح" error={error(`pricing.levels.${i}.included`)} hint="چند بار از هر خدمت جانبی در قیمت این سطح است؛ بیشتر از آن جدا حساب می‌شود و پذیرش تأیید می‌کند." className="sm:col-span-2">
                                {pricing.extras.length === 0 ? <p className="text-[13px] text-faint">هنوز خدمت جانبی تعریف نشده است.</p> : (
                                    <ul className="grid gap-2 sm:grid-cols-2">
                                        {pricing.extras.map((x) => (
                                            <li key={x.key} className="flex items-center justify-between gap-2">
                                                <span className="text-[13px]">{x.label}</span>
                                                <NumberInput className="input w-20" aria-label={`تعداد ${x.label} شامل`} value={l.included[x.key] ?? ''}
                                                    onChange={(ev) => {
                                                        const n = Math.min(99, Number(ev.target.value || 0));
                                                        const { [x.key]: _, ...rest } = l.included;
                                                        setLevel(i, { included: n > 0 ? { ...rest, [x.key]: n } : rest });
                                                    }} />
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </Field>
                            {/* Which answer picks this level is set on the question's options above (decisions/0287), one place for one rule. */}
                            {Object.keys(l.answers ?? {}).length > 0 && (
                                <p className="text-[13px] text-muted sm:col-span-2">
                                    با جواب {Object.entries(l.answers).map(([k, v]) => {
                                        const q = questions.find((x) => x.key === k);
                                        return `«${q?.options.find((o) => o.value === v)?.label ?? v}» در «${q?.label ?? k}»`;
                                    }).join(' و ')} انتخاب می‌شود؛ تغییرش در «پرسش‌های شروع درمان».
                                    {error(`pricing.levels.${i}.answers`) && <span className="block text-bad">{error(`pricing.levels.${i}.answers`)}</span>}
                                </p>
                            )}
                            {levelExtra?.(l)}
                            <div className="grid gap-2 sm:col-span-2">
                                <Toggle checked={l.installments !== null} onChange={(v) => setLevel(i, { installments: v ? { ...plan } : null })} label="طرح اقساط جدا برای این سطح" />
                                {l.installments && <PlanFields value={l.installments} onChange={(p) => setLevel(i, { installments: p })} />}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                                <Toggle checked={l.key === defaultKey} onChange={(v) => v && set({ default_level: l.key })} label="سطح پیش‌فرض" />
                                <button type="button" className="btn-ghost text-bad" aria-label={`حذف ${l.label}`} onClick={() => removeLevel(i)}><Trash2 size={16} /></button>
                            </div>
                        </ItemRow>
                    ))}
                </ul>
            </section>

            <section className="grid gap-2" aria-label="خدمات جانبی">
                <header className="flex items-center justify-between gap-2">
                    <h3 className="font-medium">خدمات جانبی</h3>
                    <button type="button" className="btn-ghost text-[13px]" onClick={addExtra}><Plus size={16} />خدمت جانبی</button>
                </header>
                {pricing.extras.length === 0 && <p className="text-[13px] text-muted">مثل چسباندن دوبارهٔ براکت، مینی‌اسکرو یا نگهدارندهٔ اضافه.</p>}
                <ul className="grid gap-2">
                    {pricing.extras.map((x, i) => (
                        <ItemRow key={x.key} item={x} open={open === x.key} onToggle={() => setOpen(open === x.key ? null : x.key)}>
                            <ItemFields item={x} at={`pricing.extras.${i}`} onChange={(p) => setExtra(i, p)} refs={refs} error={error} onOpen={onOpen} />
                            <Field label="کار درمانی" error={error(`pricing.extras.${i}.action`)} hint="وقتی پزشک این کار درمانی را در جلسه امضا کند، این خدمت انجام‌شده حساب می‌شود." className="sm:col-span-2">
                                <select className="input" value={x.action ?? ''} onChange={(ev) => setExtra(i, { action: ev.target.value || null })}>
                                    <option value="">بدون کار درمانی</option>
                                    {refs.actions.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
                                </select>
                            </Field>
                            <div className="flex justify-end sm:col-span-2">
                                <button type="button" className="btn-ghost text-bad" aria-label={`حذف ${x.label}`} onClick={() => removeExtra(i)}><Trash2 size={16} /></button>
                            </div>
                        </ItemRow>
                    ))}
                </ul>
            </section>
        </div>
    );
}

/** One item, folded to its name and price. */
function ItemRow({ item, per, open, onToggle, badge, children }: { item: ItemBase; per?: PriceUnit; open: boolean; onToggle: () => void; badge?: ReactNode; children: ReactNode }) {
    return (
        <li className="rounded-xl border border-line">
            <button type="button" className="flex min-h-12 w-full items-center gap-2 px-3 text-right" onClick={onToggle} aria-expanded={open}>
                <span className="flex-1 font-medium">{item.label}</span>
                {badge}
                <span className="text-[13px] tabular-nums text-muted">{money(item.amount)}{per && per !== 'treatment' && ` / ${UNIT_LABELS[per]}`}</span>
                <ChevronDown size={16} className={`text-faint transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && <div className="grid gap-3 border-t border-line p-3 sm:grid-cols-2">{children}</div>}
        </li>
    );
}

/** What every item has here: name, price and the patient's wording; its share and stock only read, with their place. */
function ItemFields({ item, at, onChange, refs, error, onOpen }: { item: ItemBase; at: string; onChange: (p: Partial<ItemBase>) => void; refs: PriceRefs; error: (path: string) => string | undefined; onOpen: (at: string) => void }) {
    const legacyType = item.appointment_type ? refs.appointment_types.find((t) => t.code === item.appointment_type)?.name ?? item.appointment_type : null;
    return (
        <>
            <Field label="نام" error={error(`${at}.label`)}><input className="input" value={item.label} onChange={(ev) => onChange({ label: ev.target.value })} /></Field>
            <Field label={`قیمت (${moneyUnitLabel()})`} error={error(`${at}.amount`)}><MoneyInput value={item.amount} onChange={(v) => onChange({ amount: v })} /></Field>
            <Field label="نام برای بیمار" hint="در اپلیکیشن بیمار نشان داده می‌شود؛ خالی یعنی همان نام." error={error(`${at}.patient_label`)}><input className="input" value={item.patient_label} onChange={(ev) => onChange({ patient_label: ev.target.value })} /></Field>
            <Field label="توضیح برای بیمار" error={error(`${at}.patient_note`)}><input className="input" value={item.patient_note} onChange={(ev) => onChange({ patient_note: ev.target.value })} /></Field>
            <dl className="grid gap-1 rounded-xl bg-canvas p-3 text-[13px] sm:col-span-2">
                <div className="flex flex-wrap items-center gap-x-2"><dt className="text-muted">سهم پزشک:</dt><dd>{shareText(item)}</dd><button type="button" className="text-brand-700 hover:underline" onClick={() => onOpen('fees')}>دستمزد پزشکان</button></div>
                <div className="flex flex-wrap items-center gap-x-2"><dt className="text-muted">مواد از انبار:</dt><dd>{item.materials.length ? `${faNum(item.materials.length)} قلم` : 'ندارد'}</dd><button type="button" className="text-brand-700 hover:underline" onClick={() => onOpen('materials')}>مواد مصرفی</button></div>
                {(legacyType || item.minutes) && (
                    <div className="flex flex-wrap items-center gap-x-2">
                        <dt className="text-muted">نوبت این قلم (قدیمی):</dt>
                        <dd>{[legacyType, item.minutes ? `${faNum(item.minutes)} دقیقه` : null].filter(Boolean).join('، ')}؛ نوع و مدت هر جلسه در «جلسه‌ها» است.</dd>
                        <button type="button" className="text-bad hover:underline" onClick={() => onChange({ appointment_type: null, minutes: null })}>برداشتن</button>
                    </div>
                )}
            </dl>
        </>
    );
}

/** «۳۰٪ + ۵۰۰٬۰۰۰ تومان», or «تعیین نشده». */
const shareText = (i: Pick<ItemBase, 'doctor_share'>) => [i.doctor_share.percent ? `${faNum(i.doctor_share.percent)}٪` : '', i.doctor_share.fixed ? money(i.doctor_share.fixed) : ''].filter(Boolean).join(' + ') || 'تعیین نشده';

/**
 * «سهم پیش‌فرض از قیمت» in «دستمزد پزشکان» (decisions/0301): each level's and extra's default share for the doctor,
 * the one place it is edited. A doctor's own rule (below it) replaces it, as decisions/0185 says. Part of the draft.
 */
export function DefaultShares({ pricing, onChange, error }: { pricing: Pricing; onChange: (p: Pricing) => void; error: (path: string) => string | undefined }) {
    const rows: Array<{ item: ItemBase; at: string; set: (share: ItemBase['doctor_share']) => void }> = [
        ...pricing.levels.map((l, i) => ({ item: l as ItemBase, at: `pricing.levels.${i}`, set: (doctor_share: ItemBase['doctor_share']) => onChange({ ...pricing, levels: pricing.levels.map((x, j) => (j === i ? { ...x, doctor_share } : x)) }) })),
        ...pricing.extras.map((x, i) => ({ item: x as ItemBase, at: `pricing.extras.${i}`, set: (doctor_share: ItemBase['doctor_share']) => onChange({ ...pricing, extras: pricing.extras.map((y, j) => (j === i ? { ...y, doctor_share } : y)) }) })),
    ];
    if (!rows.length) return <p className="text-[13px] text-muted">سهم پیش‌فرض برای سطح‌های قیمت و خدمات جانبی است؛ این درمان هنوز سطحی ندارد و دستمزد از جدول زیر یا قانون پایهٔ هر پزشک می‌آید.</p>;
    return (
        <ul className="grid gap-2">
            {rows.map(({ item, at, set }) => (
                <li key={at} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_8rem_12rem]">
                    <span className="col-span-2 text-[14px] font-medium sm:col-span-1 sm:self-center">{item.label}</span>
                    <Field label="درصد" error={error(`${at}.doctor_share.percent`)}>
                        <NumberInput className="input" step="0.01" aria-label={`سهم درصدی ${item.label}`} value={item.doctor_share.percent || ''} onChange={(ev) => set({ ...item.doctor_share, percent: Math.min(100, Number(ev.target.value || 0)) })} />
                    </Field>
                    <Field label={`مبلغ ثابت (${moneyUnitLabel()})`} error={error(`${at}.doctor_share.fixed`)}>
                        <MoneyInput value={item.doctor_share.fixed} onChange={(v) => set({ ...item.doctor_share, fixed: v })} />
                    </Field>
                </li>
            ))}
        </ul>
    );
}

/**
 * «مواد هر سطح قیمت» in «مواد مصرفی» (decisions/0301): the stock each level and extra takes when signed, and for a
 * level the action whose first signature takes it; the one place they are edited. Part of the draft.
 */
export function ItemMaterials({ pricing, onChange, refs, error }: { pricing: Pricing; onChange: (p: Pricing) => void; refs: PriceRefs; error: (path: string) => string | undefined }) {
    const unitOf = (id: number) => refs.stock_items.find((s) => s.id === id)?.usage_unit ?? '';
    const items: Array<{ item: Level | Extra; at: string; set: (patch: Partial<Level>) => void; level: boolean }> = [
        ...pricing.levels.map((l, i) => ({ item: l as Level | Extra, at: `pricing.levels.${i}`, level: true, set: (patch: Partial<Level>) => onChange({ ...pricing, levels: pricing.levels.map((x, j) => (j === i ? { ...x, ...patch } : x)) }) })),
        ...pricing.extras.map((x, i) => ({ item: x as Level | Extra, at: `pricing.extras.${i}`, level: false, set: (patch: Partial<Level>) => onChange({ ...pricing, extras: pricing.extras.map((y, j) => (j === i ? { ...y, materials: patch.materials ?? y.materials } : y)) }) })),
    ];
    if (!items.length) return <p className="text-[13px] text-muted">این درمان سطح قیمت یا خدمت جانبی ندارد؛ مواد آن از کیت جلسه‌ها و مواد هر کار (پایین) کم می‌شود.</p>;
    return (
        <ul className="grid gap-3">
            {items.map(({ item, at, set, level }) => (
                <li key={at} className="grid gap-2 rounded-xl border border-line p-3">
                    <p className="font-medium">{item.label}</p>
                    {item.materials.map((m, j) => (
                        <div key={j} className="grid gap-1">
                            <div className="flex items-center gap-2">
                                <select className="input min-w-0 flex-1" aria-label="کالا" value={m.item_id} onChange={(ev) => set({ materials: item.materials.map((x, k) => (k === j ? { ...x, item_id: Number(ev.target.value) } : x)) })}>
                                    {!refs.stock_items.some((s) => s.id === m.item_id) && <option value={m.item_id}>کالای حذف‌شده</option>}
                                    {refs.stock_items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                </select>
                                <NumberInput className="input w-20" step="0.01" aria-label="مقدار" value={m.qty} onChange={(ev) => set({ materials: item.materials.map((x, k) => (k === j ? { ...x, qty: Number(ev.target.value || 0) } : x)) })} />
                                <span className="w-12 text-[12px] text-muted">{unitOf(m.item_id)}</span>
                                <button type="button" className="btn-ghost text-bad" aria-label="حذف کالا" onClick={() => set({ materials: item.materials.filter((_, k) => k !== j) })}><Trash2 size={16} /></button>
                            </div>
                            {(error(`${at}.materials.${j}.item_id`) || error(`${at}.materials.${j}.qty`)) && <p className="text-[12px] text-bad">{error(`${at}.materials.${j}.item_id`) ?? error(`${at}.materials.${j}.qty`)}</p>}
                        </div>
                    ))}
                    {refs.stock_items.length ? (
                        <button type="button" className="btn-ghost justify-self-start text-[13px]" onClick={() => set({ materials: [...item.materials, { item_id: refs.stock_items[0].id, qty: 1 }] })}><Plus size={16} />کالا</button>
                    ) : <p className="text-[13px] text-faint">هنوز کالایی در انبار تعریف نشده است.</p>}
                    {level && item.materials.length > 0 && (
                        <Field label="با کدام کار درمانی کم شود" error={error(`${at}.action`)} hint="یک بار در کل درمان، در نخستین جلسهٔ امضاشده با این کار درمانی؛ بدون کار درمانی، در نخستین جلسهٔ امضاشدهٔ درمان.">
                            <select className="input" value={item.action ?? ''} onChange={(ev) => set({ action: ev.target.value || null })}>
                                <option value="">نخستین جلسهٔ درمان</option>
                                {refs.actions.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
                            </select>
                        </Field>
                    )}
                </li>
            ))}
        </ul>
    );
}

/** Prepayment percent, installment count and spacing. */
export function PlanFields({ value, onChange }: { value: Installments; onChange: (p: Installments) => void }) {
    return (
        <div className="grid grid-cols-3 gap-2">
            <Field label="پیش‌پرداخت ٪"><NumberInput className="input" value={value.prepay_percent} onChange={(ev) => onChange({ ...value, prepay_percent: Math.min(100, Number(ev.target.value || 0)) })} /></Field>
            <Field label="تعداد قسط"><NumberInput className="input" value={value.count} onChange={(ev) => onChange({ ...value, count: Math.min(36, Number(ev.target.value || 0)) })} /></Field>
            <Field label="فاصله (روز)"><NumberInput className="input" value={value.spacing_days} onChange={(ev) => onChange({ ...value, spacing_days: Number(ev.target.value || 0) })} /></Field>
        </div>
    );
}

/**
 * «قیمت به‌ازای» (decisions/0304, owner's decision 2026-11-10): what an amount is per. «هر دندان» multiplies it by the
 * treatment's teeth on the plan, at «درمان جدید», in the contract and in the insurer's share; treatments already started
 * keep the version they started with, so changing it never changes a price already agreed.
 */
export function UnitPicker({ value, onChange, error }: { value: PriceUnit; onChange: (u: PriceUnit) => void; error?: string }) {
    return (
        <Field label="قیمت به‌ازای" error={error} hint="«هر دندان»: قیمت × تعداد دندان‌ها؛ تعرفهٔ بیمه هم به‌ازای هر دندان حساب می‌شود.">
            <select className="input" value={value} onChange={(ev) => onChange(ev.target.value as PriceUnit)}>
                {(Object.keys(UNIT_LABELS) as PriceUnit[]).map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}
            </select>
        </Field>
    );
}
