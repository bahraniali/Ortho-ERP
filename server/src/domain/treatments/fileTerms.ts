/**
 * The instalment terms of a «پروندهٔ درمان» (decisions/0306; owner's decision 2 of 2026-11-10: «ONE instalment plan
 * for the non-orthodontic treatments activated together»): the clinic's policy `plan.instalments` says the least
 * advance, the most instalments for each amount band and the 2–3 ready options the patient is shown (cash, 3, 6
 * instalments…); the file's first row no longer decides them (review 2026-11-10, sales.md §3, pm-reply.md «یک سیاست
 * اقساط در سطح طرح»).
 *
 * Rules it guarantees:
 * - amounts are rials, rounded down to whole thousands of tomans like every instalment (payments/plans.ts);
 * - an option is offered only when the band of the amount allows its count, and «نقدی» (one payment) always is;
 * - an option's discount comes from the policy (or the proposal that froze it), never from the client;
 * - terms the desk typed are checked against the same rule: an advance below the least, or more instalments than the
 *   band allows, is refused unless the person may adjust payments (`payments.adjust`: the owner and finance; decided by
 *   the development team under the owner's go 2026-11-10; to review).
 * Pure: no database, no side effects. Never: decide orthodontics' periodic instalments (they keep their own).
 */
import { ValidationError } from '../../lib/errors.js';
import type { PolicyValue } from '../policies/registry.js';

/** The clinic's `plan.instalments` policy. */
export type InstalmentRule = PolicyValue<'plan.instalments'>;

/** One ready payment option as the proposal and the start sheet show it. */
export interface PaymentOption {
    /** Instalments after the advance; 1 with no advance is «نقدی». */
    count: number;
    label: string;
    /** The policy's discount percent for it, and the rials it takes off the payable. */
    percent: number;
    discount: number;
    /** What the patient pays with it. */
    total: number;
    down_payment: number;
    /** Each instalment but the last, rounded; the last takes the rest. */
    each: number;
    every_months: number;
}

const ROUND_TO = 10_000;
const roundDown = (rials: number) => Math.floor(rials / ROUND_TO) * ROUND_TO;
const fa = (n: number) => n.toLocaleString('fa-IR');

/** The least advance for this payable under the rule, never above the payable. Pure. */
export function minAdvance(payable: number, rule: InstalmentRule): number {
    const least = rule.advance_mode === 'amount' ? rule.advance_amount : roundDown((payable * rule.advance_percent) / 100);
    return Math.min(least, payable);
}

/** The most instalments the payable's band allows: the first band whose `up_to` holds it (none: no limit is the last). Pure. */
export function maxInstalments(payable: number, rule: InstalmentRule): number {
    const bands = [...rule.bands].sort((a, b) => (a.up_to ?? Infinity) - (b.up_to ?? Infinity));
    return (bands.find((b) => b.up_to === null || payable <= b.up_to) ?? bands[bands.length - 1]).max_count;
}

/** «نقدی با ۵٪ تخفیف» / «۳ قسط». Pure. */
function optionLabel(count: number, percent: number): string {
    const off = percent > 0 ? ` با ${fa(percent)}٪ تخفیف` : '';
    return count === 1 ? `نقدی${off}` : `${fa(count)} قسط${off}`;
}

/**
 * The ready options for a payable (decisions/0306): each policy option whose count the band allows, priced: its
 * discount, the advance, each instalment. «نقدی» is everything at once with no advance. Empty for nothing payable.
 * Pure.
 */
export function paymentOptions(payable: number, rule: InstalmentRule): PaymentOption[] {
    if (payable <= 0) return [];
    const most = maxInstalments(payable, rule);
    const out: PaymentOption[] = [];
    for (const o of rule.options) {
        if (o.count > 1 && o.count > most) continue;
        const discount = roundDown((payable * o.discount_percent) / 100);
        const total = payable - discount;
        if (o.count === 1) {
            out.push({ count: 1, label: optionLabel(1, o.discount_percent), percent: o.discount_percent, discount, total, down_payment: 0, each: total, every_months: rule.every_months });
            continue;
        }
        const down = minAdvance(total, rule);
        const each = roundDown((total - down) / o.count);
        // An instalment under a thousand tomans is no instalment (payments/plans.ts splitRest refuses it).
        if (each < ROUND_TO) continue;
        out.push({ count: o.count, label: optionLabel(o.count, o.discount_percent), percent: o.discount_percent, discount, total, down_payment: down, each, every_months: rule.every_months });
    }
    return out;
}

/** The discount of the option with this count among `options` (the proposal's or the policy's); 0 for custom terms. Pure. */
export function optionDiscount(options: PaymentOption[], count: number | null | undefined): number {
    if (!count) return 0;
    return options.find((o) => o.count === count)?.discount ?? 0;
}

/**
 * Check the desk's terms against the rule (decisions/0306). `down` is the advance in rials, `count` the instalments
 * after it, `total` what the plan is for. One payment of everything is always allowed. Throws ValidationError on
 * `down_payment` (below the least advance) or `count` (above the band's most). Pure.
 */
export function checkTerms(t: { total: number; down: number; count: number }, rule: InstalmentRule): void {
    if (t.count <= 1 && t.down === 0) return;
    const least = minAdvance(t.total, rule);
    if (t.down < least) throw ValidationError.of('down_payment', `پیش‌پرداخت دست‌کم ${fa(least)} ریال است (قانون اقساط مطب).`);
    const most = maxInstalments(t.total, rule);
    if (t.count > most) throw ValidationError.of('count', `برای این مبلغ حداکثر ${fa(most)} قسط (قانون اقساط مطب).`);
}
