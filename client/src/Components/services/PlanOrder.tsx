/**
 * «ترتیب در طرح درمان» on the treatment page (decisions/0298, owner's decision 2 of 2026-11-09): «بعد از <درمان> روی
 * همان دندان، دست‌کم N روز». A patient's plan puts its rows in this order even when built by hand, and the row's
 * first visit cannot be booked until the treatment before it is done and its days have passed (planGates.ts).
 * Saved with the treatment's next version, as the rest of its definition.
 */
import { NumberInput } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Plus, Trash2 } from '@/lib/icons';

/** One rule as definition.ts `orderRuleSchema` keeps it. */
export interface OrderRule { after: string; same_tooth: boolean; min_days: number }

/** The rules' editor. `choices` are the other treatments a plan row can be, by code. */
export default function PlanOrder({ value, onChange, choices, error }: { value: OrderRule[]; onChange: (v: OrderRule[]) => void; choices: Array<{ code: string; name: string }>; error?: string }) {
    const set = (n: number, patch: Partial<OrderRule>) => onChange(value.map((r, i) => (i === n ? { ...r, ...patch } : r)));
    const free = choices.filter((c) => !value.some((r) => r.after === c.code));
    return (
        <div className="grid gap-3">
            <p className="text-[13px] text-muted">در طرح درمان بیمار، این درمان بعد از درمان‌های زیر می‌آید و نوبت جلسهٔ اولش تا انجام آن‌ها داده نمی‌شود. پزشک می‌تواند با ذکر دلیل از آن بگذرد.</p>
            <ul className="grid gap-2">
                {value.map((r, n) => (
                    <li key={r.after} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2 text-[13px]">
                        <span>بعد از</span>
                        <select className="input w-auto min-w-36" aria-label={`درمان قبلی ${faNum(n + 1)}`} value={r.after} onChange={(e) => set(n, { after: e.target.value })}>
                            {choices.filter((c) => c.code === r.after || free.includes(c)).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                        </select>
                        <select className="input w-auto" aria-label="کدام دندان" value={r.same_tooth ? 1 : 0} onChange={(e) => set(n, { same_tooth: e.target.value === '1' })}>
                            <option value={1}>روی همان دندان</option>
                            <option value={0}>در همان طرح</option>
                        </select>
                        <span>دست‌کم</span>
                        <NumberInput className="input w-20" aria-label="روز" value={r.min_days} onChange={(e) => set(n, { min_days: Math.max(0, Math.min(730, Number(e.target.value) || 0)) })} />
                        <span>روز</span>
                        <button type="button" className="btn-ghost ms-auto min-h-9 px-2" aria-label="برداشتن" onClick={() => onChange(value.filter((_, i) => i !== n))}><Trash2 size={16} /></button>
                    </li>
                ))}
            </ul>
            {free.length > 0 && value.length < 8 && <button type="button" className="btn-secondary justify-self-start" onClick={() => onChange([...value, { after: free[0].code, same_tooth: true, min_days: 0 }])}><Plus size={16} />درمان قبلی</button>}
            {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
        </div>
    );
}
