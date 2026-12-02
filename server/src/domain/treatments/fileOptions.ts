/**
 * What «پیشنهاد درمان» brought into the treatment file (decisions/0307, owner's decision 2 of 2026-11-10: «پیشنهاد
 * درمان در پرونده ادغام شود: خدمات جانبی، گزینه‌های الف و ب»): a row's planned extras («خدمات جانبی») and the levels
 * of its treatment offered to the patient beside the one chosen («گزینه‌ها»), priced by the treatment's own catalogue.
 *
 * Rules it guarantees:
 * - a row's price is its level per unit (services/unitPrice.ts) plus its extras' uses beyond what the level includes,
 *   priced by services/quote.ts as an offer was (decisions/0131): the file adds no price rule of its own;
 * - the doctor's share is the level's plus each extra's default share, as in a quote;
 * - the offered levels always include the chosen one; every offered level is priced with the same teeth, units and
 *   extras, so the patient sees «گزینهٔ الف / ب» side by side;
 * - a row started with extras keeps its quote on the treatment (`patient_treatments.price`), so the extras the patient
 *   paid for are not charged again when the doctor records them (payments/extraCharges.ts, decisions/0185).
 * Never: write money, read another clinic's stock, or price an extra or level the treatment does not have.
 */
import type { Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { z } from '../../lib/validate.js';
import { balances } from '../inventory/ledger.js';
import type { Definition } from '../services/definition.js';
import { quote, type Choice } from '../services/quote.js';
import { unitPriced, type UnitPriced } from '../services/unitPrice.js';
import { levelDoctorShare } from './planRows.js';

/** One extra planned with a row: its key in the treatment's catalogue and how many uses. */
export interface RowExtra { key: string; qty: number }

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

/** The extras a row may plan (the offers' limits): each key once, 1–99 uses, at most 30. */
export const rowExtrasSchema = z
    .array(z.object({ key, qty: z.coerce.number().int().min(1, 'تعداد دست‌کم یک است.').max(99) }))
    .max(30)
    .refine((v) => new Set(v.map((x) => x.key)).size === v.length, 'هر خدمت جانبی یک بار.');

/** The levels a row may offer (offers' limit of ten). */
export const rowLevelsSchema = z.array(key).max(10);

/** A row's stored extras, an empty list when none. Pure. */
export const storedExtras = (json: unknown): RowExtra[] => readJson<RowExtra[] | null>(json, null)?.filter((x) => x && typeof x.key === 'string' && Number(x.qty) > 0) ?? [];

/** A row's stored offered levels, an empty list when only its own level is offered. Pure. */
export const storedLevels = (json: unknown): string[] => readJson<string[] | null>(json, null)?.filter((k) => typeof k === 'string') ?? [];

/** A row priced: the level per unit, the extras, their sum (`amount`) and the doctor's share of both. */
export interface FilePriced extends UnitPriced {
    /** The level's (or base's) unit price × units, before extras. */
    base_amount: number;
    /** What the extras add: their uses beyond what the level includes, priced. */
    extras_amount: number;
    doctor_share: number;
    /** «۲ × مینی‌اسکرو» lines for the page; empty without extras. */
    extras_lines: Array<{ key: string; label: string; qty: number; included: number; amount: number }>;
}

/**
 * A row's price at a level (unknown or none: the default level) for its teeth or units, with its extras. Throws
 * QuoteError (services/quote.ts) for an extra the treatment does not have; callers check extras first. Pure.
 */
export function filePriced(def: Pick<Definition, 'pricing'>, levelKey: string | null, teeth: number[], quantity: number | null | undefined, extras: RowExtra[]): FilePriced {
    const priced = unitPriced(def.pricing, levelKey, teeth, quantity);
    const base = { ...priced, base_amount: priced.amount, extras_amount: 0, doctor_share: levelDoctorShare(priced.level, priced.amount, priced.quantity), extras_lines: [] };
    if (!extras.length) return base;
    const q = quote(def.pricing, { level: priced.level?.key ?? null, quantity: priced.quantity, extras, discount: 0 }, () => 0);
    const lines = q.lines.filter((l) => l.kind === 'extra').map((l) => ({ key: l.key, label: l.label, qty: l.qty, included: l.included, amount: l.amount }));
    const extrasAmount = lines.reduce((s, l) => s + l.amount, 0);
    // quote's share counts the level's too, by the same rule as levelDoctorShare (decisions/0304).
    return { ...base, amount: priced.amount + extrasAmount, extras_amount: extrasAmount, doctor_share: q.doctor_share, extras_lines: lines };
}

/**
 * A row priced today, at the price a proposal held for it (proposalPrices.ts, decisions/0306): the held amount covers
 * the level and the extras together, so the extras keep today's lines and the level takes the rest; the doctor's
 * share of the level follows its held part, the extras' stays. Pure.
 */
export function withHeldPrice(today: FilePriced, held: { unit_price: number; amount: number }): FilePriced {
    const base = held.amount - today.extras_amount;
    const extrasShare = today.doctor_share - levelDoctorShare(today.level, today.base_amount, today.quantity);
    return { ...today, unit_price: held.unit_price, amount: held.amount, base_amount: base, doctor_share: levelDoctorShare(today.level, base, today.quantity) + extrasShare };
}

/** What is wrong with a row's extras and offered levels against its treatment, by field; empty when nothing. Pure. */
export function optionErrors(def: Pick<Definition, 'pricing'>, levels: string[], extras: RowExtra[]): Record<string, string> {
    const errors: Record<string, string> = {};
    const known = def.pricing.levels.map((l) => l.key);
    // The chosen level is added to those offered when it is saved (plans.ts), so it need not be listed.
    if (levels.some((k) => !known.includes(k))) errors.levels = 'این گزینه در این درمان نیست.';
    if (extras.some((x) => !def.pricing.extras.some((e) => e.key === x.key))) errors.extras = 'این خدمت جانبی در این درمان نیست.';
    return errors;
}

/** One offered level of a row, priced with the row's teeth, units and extras. */
export interface RowOption { level: string; label: string; patient_label: string; description: string; amount: number; chosen: boolean }

/**
 * The row's «گزینه‌ها»: each offered level (with the chosen one) priced like the row; empty when only one level is
 * offered, so a plain row stays plain. Pure.
 */
export function rowOptions(def: Pick<Definition, 'pricing'>, chosen: string | null, levels: string[], teeth: number[], quantity: number | null | undefined, extras: RowExtra[]): RowOption[] {
    const offered = [...new Set([...(chosen ? [chosen] : []), ...levels])].filter((k) => def.pricing.levels.some((l) => l.key === k));
    if (offered.length < 2) return [];
    const order = def.pricing.levels.map((l) => l.key);
    return offered
        .sort((a, b) => order.indexOf(a) - order.indexOf(b))
        .map((k) => {
            const level = def.pricing.levels.find((l) => l.key === k)!;
            return { level: k, label: level.label, patient_label: level.patient_label || level.label, description: level.patient_note ?? '', amount: filePriced(def, k, teeth, quantity, extras).amount, chosen: k === chosen };
        });
}

/**
 * Freeze the row's quote on its just-inserted treatment when it planned extras, in the start's transaction: the same
 * quote an offer froze (decisions/0132), with materials at today's average cost, so extraCharges.ts counts the paid
 * uses as covered. No-op without extras. No audit: the start audits itself.
 */
export async function freezeRowQuote(tx: Tx, t: { clinicId: number; treatmentId: number; def: Pick<Definition, 'pricing'>; level: string | null; quantity: number; extras: RowExtra[] }): Promise<void> {
    if (!t.extras.length) return;
    const p = t.def.pricing;
    const ids = [...new Set([...p.levels, ...p.extras].flatMap((i) => i.materials.map((m) => m.item_id)))];
    const stock = await balances(t.clinicId, ids);
    const choice: Choice = { level: t.level, quantity: t.quantity, extras: t.extras, discount: 0 };
    const q = quote(p, choice, (id) => stock.get(id)?.avg_cost ?? 0);
    await tx.updateTable('patient_treatments').set({ price: toJson({ ...q, level: t.level }) }).where('id', '=', t.treatmentId).execute();
}
