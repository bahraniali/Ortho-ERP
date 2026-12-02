/**
 * The price of one choice from a treatment's catalogue (pricing stage 2, decisions/0132): the chosen
 * level, the extras planned with how many of each, a discount, and what the clinic keeps.
 *
 * Rules:
 * - An extra's uses up to what the level includes cost nothing; only the rest are priced (decisions/0131).
 * - The doctor's share is each item's default: its percent of the item's price plus its fixed amount
 *   per use (included uses too, since the doctor still does the work); a doctor's own rule may replace
 *   it when stage 3 pays it.
 * - The level (or the base) is priced per unit (decisions/0304): its amount, share and materials times the choice's
 *   quantity, which is one for «کل درمان».
 * - Materials are each item's stock at today's average cost; the level's once per unit, an extra's per use.
 * - «سود پیش از تخفیف» is the price before the discount minus share and materials; «سود» the same
 *   after it, so the manager sees what a discount costs before giving it (owner's ask 2026-11-01).
 * Pure: no database, no side effects; amounts in whole rials.
 */
import type { Extra, Level, Pricing } from './pricing.js';
import { pricedAt } from './unitPrice.js';

/** What the desk chose: a level (none when the service has no levels), planned extras and a discount. */
export interface Choice {
    level: string | null;
    /** Units of the level's price (teeth for «هر دندان», decisions/0304); one when absent. */
    quantity?: number;
    extras: Array<{ key: string; qty: number }>;
    discount: number;
}

/** One priced line: the level, or one extra with its included and charged uses. */
export interface QuoteLine {
    kind: 'level' | 'extra' | 'base';
    key: string;
    label: string;
    qty: number;
    included: number;
    unit: number;
    amount: number;
}

export interface Quote {
    lines: QuoteLine[];
    subtotal: number;
    discount: number;
    total: number;
    /** The discount as a percent of the subtotal, two decimals; 0 when nothing is priced. */
    discount_percent: number;
    doctor_share: number;
    materials: number;
    profit_before_discount: number;
    profit: number;
}

/** Average cost per usage unit of each stock item, in rials. */
export type CostOf = (itemId: number) => number;

const materialsOf = (item: Level | Extra, uses: number, costOf: CostOf) => Math.round(item.materials.reduce((sum, m) => sum + m.qty * costOf(m.item_id), 0) * uses);
const shareOf = (item: Level | Extra, priced: number, uses: number) => Math.round((priced * item.doctor_share.percent) / 100) + item.doctor_share.fixed * uses;

/**
 * Prices a choice. Throws an Error naming the field when the choice does not fit the catalogue
 * (unknown level or extra, a missing level when the service has levels, a discount above the
 * subtotal); callers turn it into a 422.
 */
export function quote(pricing: Pricing, choice: Choice, costOf: CostOf): Quote {
    const level = choice.level ? pricing.levels.find((l) => l.key === choice.level) : undefined;
    if (choice.level && !level) throw new QuoteError('level', 'این سطح در این خدمت نیست.');
    if (!level && pricing.levels.length) throw new QuoteError('level', 'سطح قیمت را انتخاب کنید.');
    const lines: QuoteLine[] = [];
    let share = 0;
    let materials = 0;
    const priced = pricedAt(pricing, level, choice.quantity ?? 1);
    if (level) {
        lines.push({ kind: 'level', key: level.key, label: level.label, qty: priced.quantity, included: 0, unit: priced.unit_price, amount: priced.amount });
        share += shareOf(level, priced.amount, priced.quantity);
        materials += materialsOf(level, priced.quantity, costOf);
    } else lines.push({ kind: 'base', key: 'base', label: 'قیمت درمان', qty: priced.quantity, included: 0, unit: priced.unit_price, amount: priced.amount });
    for (const want of choice.extras) {
        const extra = pricing.extras.find((x) => x.key === want.key);
        if (!extra) throw new QuoteError('extras', 'این خدمت جانبی در این خدمت نیست.');
        const included = Math.min(want.qty, level?.included[extra.key] ?? 0);
        const amount = (want.qty - included) * extra.amount;
        lines.push({ kind: 'extra', key: extra.key, label: extra.label, qty: want.qty, included, unit: extra.amount, amount });
        share += shareOf(extra, amount, want.qty);
        materials += materialsOf(extra, want.qty, costOf);
    }
    const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
    if (choice.discount > subtotal) throw new QuoteError('discount', 'تخفیف بیشتر از مبلغ درمان است.');
    const total = subtotal - choice.discount;
    return {
        lines,
        subtotal,
        discount: choice.discount,
        total,
        discount_percent: subtotal ? Math.round((choice.discount / subtotal) * 10_000) / 100 : 0,
        doctor_share: share,
        materials,
        profit_before_discount: subtotal - share - materials,
        profit: total - share - materials,
    };
}

/** A choice that does not fit the catalogue; `field` is the input field to mark. */
export class QuoteError extends Error {
    constructor(readonly field: string, message: string) {
        super(message);
    }
}
