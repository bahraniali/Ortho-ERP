/**
 * What «پیشنهاد درمان» brought into a row of «پروندهٔ درمان» (decisions/0307): the other levels of the row's treatment
 * offered to the patient («گزینهٔ الف / ب», e.g. «ایمپلنت کره‌ای / اروپایی») and the extras planned with it («خدمات
 * جانبی»), with each option priced by the server like the row (treatments/fileOptions.ts). The patient may pick one of
 * the offered levels in the app; the desk sees that choice here. Nothing is priced on the client.
 */
import { Badge, NumberInput } from '@/Components/ui';
import { faDate, money } from '@/lib/format';

/** One offered level of a row, priced like the row (fileOptions.ts `RowOption`). */
export interface RowOption { level: string; label: string; amount: number; chosen: boolean }

/** The row's choices as the plan page edits them. */
export interface OptionsDraft { level: string | null; levels: string[]; extras: Array<{ key: string; qty: number }> }

export default function RowOptions({ levels, extras, draft, options, chosenInApp, readOnly, errors, onChange }: {
    /** The row's treatment's levels and extras (plans.ts `PlanService`). */
    levels: Array<{ key: string; label: string }>;
    extras: Array<{ key: string; label: string; amount: number }>;
    draft: OptionsDraft;
    /** The server's prices of the offered levels; empty while one is offered or the row is not priced yet. */
    options: RowOption[];
    chosenInApp: string | null;
    readOnly: boolean;
    errors: { levels?: string; extras?: string };
    onChange: (patch: Partial<OptionsDraft>) => void;
}) {
    const others = levels.filter((l) => l.key !== draft.level);
    const toggle = (key: string) => onChange({ levels: draft.levels.includes(key) ? draft.levels.filter((k) => k !== key) : [...draft.levels, key] });
    const qty = (key: string) => draft.extras.find((x) => x.key === key)?.qty ?? 0;
    const setQty = (key: string, n: number) => onChange({ extras: [...draft.extras.filter((x) => x.key !== key), ...(n > 0 ? [{ key, qty: Math.min(99, n) }] : [])] });
    if (!others.length && !extras.length) return null;
    return (
        <div className="grid gap-2 text-[13px]">
            {others.length > 0 && !readOnly && (
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="گزینه‌های دیگر برای بیمار">
                    <span className="text-muted">گزینهٔ دیگر برای بیمار:</span>
                    {others.map((l) => (
                        <button key={l.key} type="button" aria-pressed={draft.levels.includes(l.key)} className={`btn-ghost min-h-9 px-2 text-[13px] ${draft.levels.includes(l.key) ? 'bg-brand-50 text-brand-700' : ''}`} onClick={() => toggle(l.key)}>{l.label}</button>
                    ))}
                </div>
            )}
            {errors.levels && <p className="text-[12px] text-bad" role="alert">{errors.levels}</p>}
            {options.length > 0 && (
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
                    {options.map((o) => <span key={o.level} className={o.chosen ? 'font-medium text-ink' : ''}>{o.label}: {money(o.amount)}{o.chosen && ' (انتخاب)'}</span>)}
                    {chosenInApp && <Badge tone="brand">انتخاب بیمار در اپ · {faDate(chosenInApp)}</Badge>}
                </p>
            )}
            {extras.length > 0 && (
                <div className="flex flex-wrap gap-3" role="group" aria-label="خدمات جانبی">
                    {extras.map((x) => (
                        <label key={x.key} className="flex items-center gap-2">
                            <span>{x.label} ({money(x.amount)})</span>
                            <NumberInput className="input min-h-9 w-16" disabled={readOnly} aria-label={`تعداد ${x.label}`} value={qty(x.key)} onChange={(e) => setQty(x.key, Math.max(0, Number(e.target.value) || 0))} />
                        </label>
                    ))}
                </div>
            )}
            {errors.extras && <p className="text-[12px] text-bad" role="alert">{errors.extras}</p>}
        </div>
    );
}
