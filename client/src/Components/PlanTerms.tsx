/**
 * The terms of an installment plan (decisions/0024, 0077): the down payment as an amount or a percent,
 * how the rest is split (a count, an amount each or a percent each), the spacing and the first due
 * date, with the split the server will make shown as they are typed. Used by «برنامهٔ اقساط تازه» in
 * «مالی» and by «شروع درمان», where the total is the treatment's price (decisions/0133). The server
 * builds the schedule (payments/plans.ts); this only previews it.
 */
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { ChoiceCards, Field, NumberInput } from '@/Components/ui';
import { faNum, money, moneyUnitLabel } from '@/lib/format';

export type Split = 'count' | 'amount' | 'percent';
export interface Terms { down_payment: number; down_percent: number | null; split: Split; count: number; installment_amount: number; percent: number; first_due_on: string; every_months: number }

const roundDown = (n: number) => Math.floor(n / 10_000) * 10_000;

/** The down payment in rials, as the server computes it from an amount or a percent. */
export const downOf = (total: number, t: Terms) => (t.down_percent !== null ? roundDown((total * t.down_percent) / 100) : t.down_payment);

/** The same split the server makes (plans.ts splitRest); null when it gives nothing. */
export function schedulePreview(rest: number, d: Pick<Terms, 'split' | 'count' | 'installment_amount' | 'percent'>): { count: number; each: number } | null {
    if (rest <= 0) return null;
    if (d.split === 'amount') return d.installment_amount > 0 ? { count: Math.ceil(rest / Math.min(d.installment_amount, rest)), each: Math.min(d.installment_amount, rest) } : null;
    if (d.split === 'percent') {
        const each = roundDown((rest * d.percent) / 100);
        return each > 0 ? { count: Math.ceil(rest / each), each } : null;
    }
    return d.count > 0 ? { count: d.count, each: roundDown(rest / d.count) } : null;
}

export default function PlanTerms({ total, value, onChange, errors }: { total: number; value: Terms; onChange: (next: Terms) => void; errors: Partial<Record<keyof Terms, string>> }) {
    const set = <K extends keyof Terms>(key: K, v: Terms[K]) => onChange({ ...value, [key]: v });
    const down = downOf(total, value);
    const preview = schedulePreview(Math.max(total - down, 0), value);
    return (
        <>
            <Field label="پیش‌پرداخت" error={errors.down_payment ?? errors.down_percent}>
                <div className="flex gap-2">
                    <select className="input w-24" aria-label="نوع پیش‌پرداخت" value={value.down_percent === null ? 'amount' : 'percent'} onChange={(e) => onChange({ ...value, down_percent: e.target.value === 'percent' ? 20 : null })}>
                        <option value="amount">مبلغ</option>
                        <option value="percent">درصد</option>
                    </select>
                    {value.down_percent === null
                        ? <MoneyInput value={value.down_payment} onChange={(v) => set('down_payment', v)} />
                        : <NumberInput className="input" aria-label="درصد پیش‌پرداخت" value={value.down_percent} onChange={(e) => set('down_percent', Number(e.target.value || 0))} />}
                </div>
            </Field>
            <Field label="تقسیم باقی‌مانده"><ChoiceCards size="sm" columns={3} value={value.split} onChange={(v) => set('split', v)} options={[{ value: 'count', label: 'تعداد قسط' }, { value: 'amount', label: 'مبلغ هر قسط' }, { value: 'percent', label: 'درصد هر قسط' }]} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
                {value.split === 'count' && <Field label="تعداد قسط" error={errors.count}><NumberInput className="input" value={value.count} onChange={(e) => set('count', Number(e.target.value || 0))} /></Field>}
                {value.split === 'amount' && <Field label={`مبلغ هر قسط (${moneyUnitLabel()})`} error={errors.installment_amount}><MoneyInput value={value.installment_amount} onChange={(v) => set('installment_amount', v)} /></Field>}
                {value.split === 'percent' && <Field label="درصد باقی‌مانده در هر قسط" error={errors.percent}><NumberInput className="input" value={value.percent} onChange={(e) => set('percent', Number(e.target.value || 0))} /></Field>}
                <Field label="فاصلهٔ اقساط"><ChoiceCards size="sm" columns={3} value={value.every_months} onChange={(v) => set('every_months', v)} options={[{ value: 1, label: 'ماهانه' }, { value: 2, label: 'دوماهه' }, { value: 3, label: 'سه‌ماهه' }]} /></Field>
            </div>
            <Field label={down ? 'سررسید پیش‌پرداخت' : 'سررسید قسط اول'} error={errors.first_due_on}><JalaliDateInput value={value.first_due_on} onChange={(v) => set('first_due_on', v)} maxYear={1410} /></Field>
            {preview && <p className="text-[13px] text-muted">{down > 0 && `پیش‌پرداخت ${money(down)}، سپس `}{faNum(preview.count)} قسط حدود {money(preview.each)}؛ مبلغ‌ها به هزار تومان گرد می‌شوند و باقی در قسط آخر می‌آید.</p>}
        </>
    );
}
