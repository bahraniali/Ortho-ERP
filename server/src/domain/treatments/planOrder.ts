/**
 * The order of a treatment plan's rows («ترتیب در طرح درمان», decisions/0298, owner's decision 2 of 2026-11-09:
 * «روکش: بعد از عصب‌کشی همان دندان، دست‌کم ۷ روز»; «روکش ایمپلنت: ۳ ماه بعد از جراحی»). The order comes from rules on
 * each treatment, so a plan built by hand is ordered too; a template only prefills rows.
 *
 * Rules it guarantees:
 * - a rule «after <treatment> [on the same tooth], at least N days» makes a row wait for every earlier-or-later row of
 *   that treatment in the same plan (sharing a tooth when `same_tooth`, the default); rows without teeth share
 *   every tooth, so a «same tooth» rule still holds when the teeth are not written yet;
 * - rows are sorted so every predecessor comes first; otherwise the plan's own order (seq) is kept; a rule cycle
 *   (two treatments each «after» the other) is broken in seq order, never an endless wait;
 * - a row never waits for itself.
 * Pure: no database, no side effects.
 */
import { z } from '../../lib/validate.js';

/** One rule on a treatment: it comes after `after` (a treatment's code), on the same tooth or not, at least `min_days` later. */
export const orderRuleSchema = z
    .object({
        after: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
        same_tooth: z.boolean().default(true),
        min_days: z.coerce.number().int().min(0).max(730).default(0),
    })
    .strict();
export type OrderRule = z.infer<typeof orderRuleSchema>;

/** The rules of a treatment's definition (`definition.order`): at most a few, one per predecessor. */
export const orderRulesSchema = z
    .array(orderRuleSchema)
    .max(8)
    .refine((list) => new Set(list.map((r) => r.after)).size === list.length, { message: 'هر درمان یک بار در ترتیب می‌آید.' })
    .default([]);

/** What ordering needs of a row: its id, place, treatment's code, teeth and the treatment's rules. */
export interface OrderedRow {
    id: number;
    seq: number;
    code: string;
    teeth: number[];
    rules: OrderRule[];
}

/** One row a row waits for, and how many days after it ends. */
export interface Predecessor {
    rowId: number;
    minDays: number;
}

/** Two rows touch the same tooth, or one of them names none (the rule still applies until teeth are written). */
const shareTooth = (a: number[], b: number[]) => !a.length || !b.length || a.some((t) => b.includes(t));

/** The rows `row` waits for in this plan, by its treatment's rules. */
export function predecessorsOf<R extends OrderedRow>(row: R, rows: readonly R[]): Predecessor[] {
    const out: Predecessor[] = [];
    for (const rule of row.rules) {
        for (const other of rows) {
            if (other.id === row.id || other.code !== rule.after) continue;
            if (rule.same_tooth && !shareTooth(row.teeth, other.teeth)) continue;
            out.push({ rowId: other.id, minDays: rule.min_days });
        }
    }
    return out;
}

/**
 * The rows in the order they are done: by seq, except that a row comes only after the rows it waits for. A cycle
 * is broken by taking the earliest row left. Result: the same rows, reordered.
 */
export function orderRows<R extends OrderedRow>(rows: readonly R[]): R[] {
    const left = [...rows].sort((a, b) => a.seq - b.seq || a.id - b.id);
    const waits = new Map(left.map((r) => [r.id, new Set(predecessorsOf(r, rows).map((p) => p.rowId))]));
    const done: R[] = [];
    while (left.length) {
        const placed = new Set(done.map((r) => r.id));
        const i = left.findIndex((r) => [...waits.get(r.id)!].every((id) => placed.has(id)));
        done.push(...left.splice(i < 0 ? 0 : i, 1));
    }
    return done;
}

/**
 * What each row waits for once the plan is ordered: only predecessors placed before it, so a broken cycle never
 * leaves two rows waiting for each other. Result: by row id, its predecessors (empty when it waits for none).
 */
export function waitsFor<R extends OrderedRow>(rows: readonly R[]): Map<number, Predecessor[]> {
    const order = orderRows(rows).map((r) => r.id);
    const place = (id: number) => order.indexOf(id);
    return new Map(rows.map((r) => [r.id, predecessorsOf(r, rows).filter((p) => place(p.rowId) < place(r.id))]));
}
