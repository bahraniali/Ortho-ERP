/**
 * How the patient pays an activation of the treatment file (decisions/0306): the clinic's 2–3 ready options from its
 * policy `plan.instalments` (or the proposal's, while it holds) — «نقدی», «۳ قسط», «۶ قسط»… with what each instalment
 * comes to («ماهی چند تومان», sales-reply.md) — or terms typed at the desk within the policy's least advance and most
 * instalments. Replaces the fixed 20% / three instalments the start sheet used to begin with. The server checks the
 * terms again and alone decides an option's discount. In the `setup` build file with the file page.
 */
import PlanTerms, { type Terms } from '@/Components/PlanTerms';
import { ChoiceCards } from '@/Components/ui';
import { faNum, money } from '@/lib/format';
import { todayIso } from '@/lib/jalali';

/** treatments/fileTerms.ts `PaymentOption`. */
export interface PaymentOption { count: number; label: string; percent: number; discount: number; total: number; down_payment: number; each: number; every_months: number }
/** The policy's limits for this payable (treatments/proposals.ts `ProposalProps.payment_rule`). */
export interface PaymentRule { min_advance: number; max_count: number; every_months: number }
/** What the start sheet sends: the option's count (null when typed) and the terms. */
export interface PaymentValue { option: number | null; plan: Terms }

/** The terms an option stands for: everything at once, or its advance and count. Pure. */
export function termsOf(o: PaymentOption): Terms {
    return { down_payment: o.count === 1 ? 0 : o.down_payment, down_percent: null, split: 'count', count: o.count, installment_amount: 0, percent: 10, first_due_on: todayIso(), every_months: o.every_months };
}

/** The value the sheet starts with: the first instalment option (as the old 20% / 3 did), else the first option, else typed terms. Pure. */
export function initialPayment(options: PaymentOption[], rule: PaymentRule): PaymentValue {
    const first = options.find((o) => o.count > 1) ?? options[0];
    if (first) return { option: first.count, plan: termsOf(first) };
    return { option: null, plan: { down_payment: rule.min_advance, down_percent: null, split: 'count', count: Math.min(3, rule.max_count), installment_amount: 0, percent: 10, first_due_on: todayIso(), every_months: rule.every_months } };
}

const hintOf = (o: PaymentOption) => (o.count === 1 ? money(o.total) : `${o.down_payment ? `${money(o.down_payment)} پیش، ` : ''}هر قسط ${money(o.each)}`);

export default function PaymentChoice({ payable, options, rule, value, onChange, errors }: { payable: number; options: PaymentOption[]; rule: PaymentRule; value: PaymentValue; onChange: (v: PaymentValue) => void; errors: Partial<Record<keyof Terms, string>> }) {
    const choices = [...options.map((o) => ({ value: o.count, label: o.label, hint: hintOf(o) })), { value: 0, label: 'شرایط دیگر', hint: 'با قانون اقساط مطب' }];
    const pick = (count: number) => {
        const o = options.find((x) => x.count === count);
        onChange(o ? { option: o.count, plan: termsOf(o) } : { option: null, plan: { ...value.plan, down_percent: null, down_payment: Math.max(value.plan.down_payment, rule.min_advance) } });
    };
    const chosen = options.find((o) => o.count === value.option);
    return (
        <>
            <ChoiceCards size="sm" columns={options.length + 1 > 3 ? 2 : 3} label="گزینهٔ پرداخت" value={value.option ?? 0} onChange={pick} options={choices} />
            {chosen?.discount ? <p className="text-[13px]">تخفیف این گزینه {money(chosen.discount)}؛ قابل پرداخت {money(chosen.total)}.</p> : null}
            {value.option === null && (
                <>
                    <p className="text-[12px] text-muted">قانون اقساط مطب برای این مبلغ: پیش‌پرداخت دست‌کم {money(rule.min_advance)}، حداکثر {faNum(rule.max_count)} قسط.</p>
                    <PlanTerms total={payable} value={value.plan} onChange={(plan) => onChange({ option: null, plan })} errors={errors} />
                </>
            )}
            {value.option !== null && (errors.down_payment || errors.count) && <p className="text-[13px] text-bad" role="alert">{errors.down_payment ?? errors.count}</p>}
        </>
    );
}
