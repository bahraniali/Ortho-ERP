/**
 * «تعداد × فی» on the client (decisions/0304, owner's decision 2026-11-10): the words of each price unit and how many
 * units a treatment's teeth make, to show «۳ دندان × ۲۰ میلیون» while the desk types. The server prices again with
 * the same rule (server/src/domain/services/unitPrice.ts); nothing here is charged.
 */
import { faNum, money, toLatinDigits } from '@/lib/format';

/** What a price is per; a definition saved before units has none: «کل درمان». */
export type PriceUnit = 'treatment' | 'tooth' | 'arch';

export const UNIT_LABELS: Record<PriceUnit, string> = { treatment: 'کل درمان', tooth: 'هر دندان', arch: 'هر فک' };

/** «۱۴، 15 ۳۶» → [14, 15, 36]: Persian or Latin digits, any separator. */
export const parseTeeth = (text: string): number[] => [...new Set((toLatinDigits(text).match(/\d+/g) ?? []).map(Number))].sort((a, b) => a - b);

/** Units of a price for these teeth: one «کل درمان»; the teeth for «هر دندان»; the arches (upper, lower) for «هر فک». */
export function quantityOf(unit: PriceUnit | undefined, teeth: number[]): number {
    if (unit === 'tooth') return Math.max(1, teeth.length);
    if (unit === 'arch') {
        const quadrant = (t: number) => Math.floor(t / 10);
        return Math.max(1, Number(teeth.some((t) => [1, 2, 5, 6].includes(quadrant(t)))) + Number(teeth.some((t) => [3, 4, 7, 8].includes(quadrant(t)))));
    }
    return 1;
}

/** «۳ دندان × ۲۰٬۰۰۰٬۰۰۰ تومان»; empty for «کل درمان». */
export function quantityText(unit: PriceUnit | undefined, quantity: number, unitPrice: number): string {
    if (!unit || unit === 'treatment') return '';
    return `${faNum(quantity)} ${unit === 'tooth' ? 'دندان' : 'فک'} × ${money(unitPrice)}`;
}
