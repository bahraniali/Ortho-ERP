/**
 * «تعداد × فی» (decisions/0304, owner's decision 2026-11-10): the price of a treatment is its level's unit price times
 * how many units it has: one for «کل درمان», its teeth for «هر دندان», its arches for «هر فک». Every place that prices a
 * treatment (the plan, «درمان جدید», an offer's quote, the contract, the doctors' earnings, the funnel) reads it here,
 * so a treatment of three implants is never charged, covered or shared as one.
 *
 * Rules it guarantees:
 * - a level without a unit (a version saved before 0304) is «کل درمان» with quantity one: nothing priced before changes;
 * - «هر دندان» with teeth named counts the teeth and cannot be typed over (the teeth are the record); without teeth
 *   (a treatment that names none) the asked number, else one;
 * - «هر فک» counts the arches the teeth are in, else the asked number, else one;
 * - the amount is a whole number of rials: unit price × quantity, never rounded.
 * Pure: no database, no side effects.
 */
import type { Level, PriceUnit, Pricing } from './pricing.js';
import { defaultLevel, PRICE_UNITS } from './pricing.js';

/** Most units one treatment can have: every permanent tooth. */
export const MAX_QUANTITY = 32;

/** The unit a level (or, without levels, the base price) is charged per; «کل درمان» when none was saved. */
export function unitOf(p: Pick<Pricing, 'unit'>, level?: Pick<Level, 'unit'>): PriceUnit {
    return (level ? level.unit : p.unit) ?? 'treatment';
}

/** How many arches FDI teeth are in: upper (quadrants 1, 2, 5, 6) and lower (3, 4, 7, 8). */
export function archesOf(teeth: number[]): number {
    const upper = teeth.some((t) => [1, 2, 5, 6].includes(Math.floor(t / 10)));
    const lower = teeth.some((t) => [3, 4, 7, 8].includes(Math.floor(t / 10)));
    return Number(upper) + Number(lower);
}

/**
 * The units a treatment has: one for «کل درمان»; its teeth for «هر دندان» (else `asked`, else one); its arches for
 * «هر فک» (else `asked`, else one). Always between 1 and MAX_QUANTITY.
 */
export function quantityFor(unit: PriceUnit, teeth: number[], asked?: number | null): number {
    const fallback = Math.max(1, Math.min(MAX_QUANTITY, Math.floor(asked ?? 1) || 1));
    if (unit === 'tooth') return teeth.length ? Math.min(MAX_QUANTITY, teeth.length) : fallback;
    if (unit === 'arch') return archesOf(teeth) || Math.min(2, fallback);
    return 1;
}

/** A treatment priced per unit: its level, the unit, the price of one unit, how many and the amount. */
export interface UnitPriced {
    level: Level | undefined;
    unit: PriceUnit;
    unit_price: number;
    quantity: number;
    amount: number;
}

/**
 * Price a treatment at a level of its catalogue (none or an unknown key: the default level, or the base without
 * levels) for its teeth, or the asked quantity where the unit allows one.
 */
export function unitPriced(p: Pricing, levelKey: string | null, teeth: number[], asked?: number | null): UnitPriced {
    const level = p.levels.find((l) => l.key === levelKey) ?? (p.levels.length ? defaultLevel(p) : undefined);
    return pricedAt(p, level, quantityFor(unitOf(p, level), teeth, asked));
}

/** The same at a level already chosen and a known quantity (a treatment that started with one). */
export function pricedAt(p: Pricing, level: Level | undefined, quantity: number): UnitPriced {
    const unit = unitOf(p, level);
    const unitPrice = level?.amount ?? p.base;
    const q = unit === 'treatment' ? 1 : Math.max(1, Math.floor(quantity) || 1);
    return { level, unit, unit_price: unitPrice, quantity: q, amount: unitPrice * q };
}

/** «۳ دندان × ۲۰٬۰۰۰٬۰۰۰ ریال» for the plan, the contract and the start form; empty for one «کل درمان». */
export function quantityLabel(unit: PriceUnit, quantity: number, unitPrice: number): string {
    if (unit === 'treatment') return '';
    const noun = unit === 'tooth' ? 'دندان' : 'فک';
    return `${quantity.toLocaleString('fa-IR')} ${noun} × ${unitPrice.toLocaleString('fa-IR')} ریال`;
}

/** The unit's words («هر دندان»), for screens that list a level's price. */
export const unitWords = (unit: PriceUnit): string => PRICE_UNITS[unit];
