/**
 * The editor of the clinic's policy `plan.instalments` on «قوانین مطب» (decisions/0306): the least advance (a percent
 * or an amount), the most instalments per amount band, and the 2–3 ready options the patient is shown (a count and a
 * discount percent; one instalment is «نقدی»). The generic object editor cannot draw lists of rows, so this policy
 * has its own; the server's schema (policies/registry.ts) checks what is saved. In the `setup` build file.
 */
import MoneyInput from '@/Components/MoneyInput';
import { ChoiceCards, Field, NumberInput } from '@/Components/ui';
import { Plus, Trash2 } from '@/lib/icons';

/** policies/registry.ts `plan.instalments`. */
export interface InstalmentPolicy {
    advance_mode: 'percent' | 'amount';
    advance_percent: number;
    advance_amount: number;
    bands: Array<{ up_to: number | null; max_count: number }>;
    options: Array<{ count: number; discount_percent: number }>;
    every_months: number;
}

export default function InstalmentPolicyEditor({ value, onChange }: { value: InstalmentPolicy; onChange: (v: InstalmentPolicy) => void }) {
    const set = (patch: Partial<InstalmentPolicy>) => onChange({ ...value, ...patch });
    const setBand = (n: number, patch: Partial<InstalmentPolicy['bands'][number]>) => set({ bands: value.bands.map((b, i) => (i === n ? { ...b, ...patch } : b)) });
    const setOption = (n: number, patch: Partial<InstalmentPolicy['options'][number]>) => set({ options: value.options.map((o, i) => (i === n ? { ...o, ...patch } : o)) });
    return (
        <div className="grid gap-4">
            <Field label="کمترین پیش‌پرداخت">
                <div className="grid gap-2">
                    <ChoiceCards size="sm" columns={2} value={value.advance_mode} onChange={(v) => set({ advance_mode: v })} options={[{ value: 'percent', label: 'درصدی از مبلغ' }, { value: 'amount', label: 'مبلغ ثابت' }]} />
                    {value.advance_mode === 'percent'
                        ? <NumberInput className="input w-32" aria-label="درصد پیش‌پرداخت" value={value.advance_percent} onChange={(e) => set({ advance_percent: Number(e.target.value || 0) })} />
                        : <MoneyInput value={value.advance_amount} onChange={(v) => set({ advance_amount: v })} />}
                </div>
            </Field>
            <Field label="بیشترین تعداد قسط برای هر سطح مبلغ" hint="از کوچک به بزرگ؛ سطح آخر بدون سقف است.">
                <ul className="grid gap-2">
                    {value.bands.map((b, n) => (
                        <li key={n} className="flex flex-wrap items-center gap-2 text-[13px]">
                            <span>تا</span>
                            {b.up_to === null ? <span className="text-muted">بیشتر از سطح قبل</span> : <div className="w-44"><MoneyInput value={b.up_to} onChange={(v) => setBand(n, { up_to: v })} /></div>}
                            <span>حداکثر</span>
                            <NumberInput className="input w-20" aria-label="حداکثر قسط" value={b.max_count} onChange={(e) => setBand(n, { max_count: Number(e.target.value || 1) })} />
                            <span>قسط</span>
                            {value.bands.length > 1 && <button type="button" className="btn-ghost" aria-label="حذف سطح" onClick={() => set({ bands: value.bands.filter((_, i) => i !== n) })}><Trash2 size={16} /></button>}
                        </li>
                    ))}
                </ul>
                {value.bands.length < 6 && <button type="button" className="btn-ghost mt-2" onClick={() => set({ bands: [{ up_to: 0, max_count: 1 }, ...value.bands] })}><Plus size={16} />سطح تازه</button>}
            </Field>
            <Field label="گزینه‌های آماده برای بیمار (۱ تا ۳)" hint="تعداد قسط ۱ یعنی نقدی، یک‌جا و بدون پیش‌پرداخت.">
                <ul className="grid gap-2">
                    {value.options.map((o, n) => (
                        <li key={n} className="flex flex-wrap items-center gap-2 text-[13px]">
                            <NumberInput className="input w-20" aria-label="تعداد قسط" value={o.count} onChange={(e) => setOption(n, { count: Number(e.target.value || 1) })} />
                            <span>قسط، تخفیف</span>
                            <NumberInput className="input w-20" aria-label="درصد تخفیف" value={o.discount_percent} onChange={(e) => setOption(n, { discount_percent: Number(e.target.value || 0) })} />
                            <span>٪</span>
                            {value.options.length > 1 && <button type="button" className="btn-ghost" aria-label="حذف گزینه" onClick={() => set({ options: value.options.filter((_, i) => i !== n) })}><Trash2 size={16} /></button>}
                        </li>
                    ))}
                </ul>
                {value.options.length < 3 && <button type="button" className="btn-ghost mt-2" onClick={() => set({ options: [...value.options, { count: 6, discount_percent: 0 }] })}><Plus size={16} />گزینهٔ تازه</button>}
            </Field>
            <Field label="فاصلهٔ اقساط"><ChoiceCards size="sm" columns={3} value={value.every_months} onChange={(v) => set({ every_months: v })} options={[{ value: 1, label: 'ماهانه' }, { value: 2, label: 'دوماهه' }, { value: 3, label: 'سه‌ماهه' }]} /></Field>
        </div>
    );
}
