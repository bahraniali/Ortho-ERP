/**
 * Using stock (phase 7.4, decisions/0096): what a signed clinical session takes out of stock, and
 * what is used by hand.
 *
 * Rules (owner's design 2026-10-27, adapted: stock goes out at the doctor's signature, not at
 * «ویزیت انجام شد», because only the signature says what was really done):
 * - four sources, most precise first: an action rule (an action, optionally only with some field
 *   values, takes an item fixed, per tooth or per jaw), then the treatment's price items (an extra's
 *   materials for each of its actions, the level's once at the treatment's first session with the
 *   level's action, decisions/0185), then the kit of the visit's appointment type, then what the chair
 *   adds by hand («مصرف امروز»);
 * - an item a more precise source took is not taken again by a later one (action rule, then price,
 *   then kit), so nothing is counted twice; what is added by hand is always on top;
 * - a session's stock is reconciled, never appended blindly: each time it is signed (the first time or
 *   after an amendment) or its hand entries change once signed, the moves already written for it are
 *   compared with what it should have taken and only the difference is written (`use` or `use_return`);
 * - stock leaves the item's own place, else the clinic's first active place, first to expire first;
 * - an item a rule or price item names stands for its «نوع ماده»: the session takes the brand its
 *   defaults choose (brands.ts, decisions/0216), frozen at the first signature or the chair's pick.
 * Never: write stock for a draft session; read or write another clinic's rules or sessions.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { readDetails } from '../clinical/sessions.js';
import type { AuthUser } from '../identity/users.js';
import { pricedTreatment } from '../services/treatmentPrice.js';
import { clinicLocations, findByBarcode, listItems, type StockItem } from './items.js';
import { chooseBrands, freezePicks, kindsOfItems, sessionPicks, type BrandContext } from './brands.js';
import { balances, planIssue, recordMoves, type Move } from './ledger.js';

export const RULE_SOURCES = { action: 'کار درمانی جلسه', kit: 'کیت نوع نوبت' } as const;
export type RuleSource = keyof typeof RULE_SOURCES;

export const QTY_MODES = { fixed: 'تعداد ثابت', per_tooth: 'به ازای هر دندان', per_jaw: 'به ازای هر فک' } as const;
export type QtyMode = keyof typeof QTY_MODES;

/** Where one planned line comes from, as the session page says it. */
export const LINE_SOURCES = { action: 'از کار درمانی', price: 'از قیمت درمان', kit: 'کیت نوبت', manual: 'دستی' } as const;

const condition = z.object({ field: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), value: z.string().regex(/^[a-z0-9_]{1,40}$/) });

export const ruleSchema = z
    .object({
        source: z.enum(Object.keys(RULE_SOURCES) as [RuleSource, ...RuleSource[]]),
        action_code: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).nullable().default(null),
        conditions: z.array(condition).max(3, 'حداکثر سه شرط.').default([]),
        appointment_type_id: z.coerce.number().int().positive().nullable().default(null),
        item_id: z.coerce.number().int().positive(),
        qty: z.coerce.number().positive('مقدار باید بیشتر از صفر باشد.').max(10_000),
        qty_mode: z.enum(Object.keys(QTY_MODES) as [QtyMode, ...QtyMode[]]).default('fixed'),
        is_active: z.boolean().default(true),
    })
    .refine((r) => r.source !== 'action' || !!r.action_code, { message: 'کار درمانی را انتخاب کنید.', path: ['action_code'] })
    .refine((r) => r.source !== 'kit' || !!r.appointment_type_id, { message: 'نوع نوبت را انتخاب کنید.', path: ['appointment_type_id'] })
    .refine((r) => r.source !== 'kit' || r.qty_mode === 'fixed', { message: 'کیت نوبت فقط تعداد ثابت دارد.', path: ['qty_mode'] });
export type RuleInput = z.infer<typeof ruleSchema>;

/** A rule as the rules page shows it. */
export interface UsageRule extends RuleInput { id: number; item: { name: string; usage_unit: string } }

/** One line of what a session takes: an item, how much (usage units) and why. */
export interface PlannedUse {
    item_id: number;
    name: string;
    usage_unit: string;
    qty: number;
    source: keyof typeof LINE_SOURCES;
    /** The «نوع ماده» a rule or price item named, whose brand this is (decisions/0216); null for hand entries. */
    kind_id?: number | null;
    /** For a kind with several brands: the others the chair may pick, and the default that had no stock. */
    brand?: BrandLine | null;
}

/** How a line's brand was chosen, for «برند دیگر» on the session page. */
export interface BrandLine { kind: string; picked: boolean; missing_default: string | null; options: Array<{ id: number; name: string }> }

/** An action as the planner reads it: its code and its (opened) details. */
interface SessionAction { code: string; details: Record<string, unknown> }

// ---- Rules ----

/** The clinic's rules, newest first. No side effects. */
export async function clinicRules(clinicId: number): Promise<UsageRule[]> {
    const rows = await db()
        .selectFrom('usage_rules as r')
        .innerJoin('inventory_items as i', 'i.id', 'r.item_id')
        .select(['r.id', 'r.source', 'r.action_code', 'r.conditions', 'r.appointment_type_id', 'r.item_id', 'r.qty', 'r.qty_mode', 'r.is_active', 'i.name', 'i.usage_unit'])
        .where('r.clinic_id', '=', clinicId)
        .orderBy('r.id', 'desc')
        .execute();
    return rows.map((r) => ({
        id: r.id,
        source: r.source as RuleSource,
        action_code: r.action_code,
        conditions: readJson<Array<{ field: string; value: string }>>(r.conditions, []),
        appointment_type_id: r.appointment_type_id,
        item_id: r.item_id,
        qty: Number(r.qty),
        qty_mode: r.qty_mode as QtyMode,
        is_active: !!r.is_active,
        item: { name: r.name, usage_unit: r.usage_unit },
    }));
}

/**
 * Add a rule (`id` null) or change one. Result: its id. Throws HttpError 404 (not this clinic's rule),
 * ValidationError 'item_id' / 'appointment_type_id' (not this clinic's), and the schema's fields.
 * Side effect: audit `inventory.rule_saved`.
 */
export async function saveRule(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const r = parse(ruleSchema, input);
    if (id && !(await db().selectFrom('usage_rules').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    if (!(await listItems(clinicId, { ids: [r.item_id] })).length) throw ValidationError.of('item_id', 'کالا معتبر نیست.');
    if (r.source === 'kit' && !(await db().selectFrom('appointment_types').select('id').where('id', '=', r.appointment_type_id!).where('clinic_id', '=', clinicId).executeTakeFirst())) throw ValidationError.of('appointment_type_id', 'نوع نوبت معتبر نیست.');
    const values = {
        source: r.source,
        action_code: r.source === 'action' ? r.action_code : null,
        conditions: toJson(r.source === 'action' ? r.conditions : []),
        appointment_type_id: r.source === 'kit' ? r.appointment_type_id : null,
        item_id: r.item_id,
        qty: r.qty,
        qty_mode: r.qty_mode,
        is_active: r.is_active ? 1 : 0,
    };
    let saved = id;
    if (id) await db().updateTable('usage_rules').set(values).where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    else saved = Number((await db().insertInto('usage_rules').values({ clinic_id: clinicId, created_by: user.id, ...values }).executeTakeFirstOrThrow()).insertId);
    await audit('inventory.rule_saved', { type: 'clinic', id: clinicId }, { rule_id: saved, source: r.source, item_id: r.item_id, active: r.is_active });
    return saved!;
}

/**
 * Remove a rule for good (owner's ask 2026-11-07: a treatment's page edits its own kit lines, and a line taken
 * off a kit must not stay as a switched-off rule nobody sees). Signed sessions keep the stock they already
 * moved: a rule only plans future signatures. Throws HttpError 404 when it is not this clinic's rule.
 * Side effect: audit `usage_rule.deleted`.
 */
export async function deleteRule(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const rule = await db().selectFrom('usage_rules').select(['id', 'source', 'item_id', 'action_code', 'appointment_type_id']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!rule) throw new HttpError(404);
    await db().deleteFrom('usage_rules').where('id', '=', id).where('clinic_id', '=', clinicId).execute();
    await audit('usage_rule.deleted', { type: 'clinic', id: clinicId }, { rule_id: id, source: rule.source, item_id: rule.item_id, action_code: rule.action_code, appointment_type_id: rule.appointment_type_id });
}

// ---- Planning ----

/** How many of an item one action takes under one rule: fixed, per tooth it names, or per jaw. Pure. */
export function ruleQty(rule: Pick<RuleInput, 'qty' | 'qty_mode'>, details: Record<string, unknown>): number {
    if (rule.qty_mode === 'per_tooth') return rule.qty * teethIn(details);
    if (rule.qty_mode === 'per_jaw') return rule.qty * (details.jaw === 'both' ? 2 : details.jaw ? 1 : 0);
    return rule.qty;
}

/** Whether an action meets a rule: the same code and every condition's field holding its value. Pure. */
export function ruleMatches(rule: Pick<RuleInput, 'action_code' | 'conditions'>, action: SessionAction): boolean {
    if (rule.action_code !== action.code) return false;
    return rule.conditions.every((c) => {
        const v = action.details[c.field];
        return Array.isArray(v) ? v.map(String).includes(c.value) : String(v ?? '') === c.value;
    });
}

/**
 * What a session takes, from its actions, its treatment's price items (`priced`), its visit's kit and
 * its hand entries, with no item counted by two of the first three. Pure: the caller reads the inputs.
 */
export function planUse(actions: SessionAction[], rules: UsageRule[], appointmentTypeId: number | null, extras: Array<{ item_id: number; qty: number }>, items: Map<number, Pick<StockItem, 'name' | 'usage_unit'>>, priced: Array<{ item_id: number; qty: number }> = []): PlannedUse[] {
    const out: PlannedUse[] = [];
    const add = (item_id: number, qty: number, source: PlannedUse['source']) => {
        if (qty <= 0 || !items.has(item_id)) return;
        const same = out.find((l) => l.item_id === item_id && l.source === source);
        if (same) same.qty = round3(same.qty + qty);
        else out.push({ item_id, name: items.get(item_id)!.name, usage_unit: items.get(item_id)!.usage_unit, qty: round3(qty), source });
    };
    const active = rules.filter((r) => r.is_active);
    for (const a of actions) for (const r of active.filter((x) => x.source === 'action' && ruleMatches(x, a))) add(r.item_id, ruleQty(r, a.details), 'action');
    const byAction = new Set(out.map((l) => l.item_id));
    for (const p of priced.filter((x) => !byAction.has(x.item_id))) add(p.item_id, p.qty, 'price');
    const taken = new Set(out.map((l) => l.item_id));
    for (const r of active.filter((x) => x.source === 'kit' && x.appointment_type_id === appointmentTypeId && !taken.has(x.item_id))) add(r.item_id, r.qty, 'kit');
    for (const e of extras) add(e.item_id, e.qty, 'manual');
    return out;
}

/**
 * A session's plan as it stands now (draft or signed). What a rule or price item names stands for its
 * «نوع ماده»: the brand taken is the session's frozen one, else the first default that applies
 * (brands.ts, decisions/0216); hand entries are taken as written. Throws HttpError 404 when it is not
 * this clinic's.
 */
export async function sessionPlan(clinicId: number, sessionId: number, conn: Conn = db()): Promise<PlannedUse[]> {
    const s = await conn
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .leftJoin('appointments as a', 'a.id', 'v.appointment_id')
        .leftJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .select(['s.id', 's.treatment_id', 's.clinician_id', 't.service_id', 'a.appointment_type_id'])
        .where('s.id', '=', sessionId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!s) throw new HttpError(404);
    const [actions, rules, extras] = await Promise.all([actionsOf(conn, clinicId, sessionId), clinicRules(clinicId), extrasOf(conn, clinicId, sessionId)]);
    const priced = s.treatment_id ? await priceMaterials(conn, clinicId, s.id, s.treatment_id, actions) : [];
    const brands = await brandsFor(conn, clinicId, sessionId, { staffId: s.clinician_id, serviceId: s.service_id ?? null }, [...rules.map((r) => r.item_id), ...priced.map((p) => p.item_id)]);
    const branded = rules.map((r) => ({ ...r, item_id: brands.brandOf(r.item_id) }));
    const brandedPriced = priced.map((p) => ({ ...p, item_id: brands.brandOf(p.item_id) }));
    const ids = [...new Set([...branded.map((r) => r.item_id), ...extras.map((e) => e.item_id), ...brandedPriced.map((p) => p.item_id)])];
    const items = new Map((await listItems(clinicId, { ids })).map((i) => [i.id, i]));
    const plan = planUse(actions, branded, s.appointment_type_id ?? null, extras, items, brandedPriced);
    return plan.map((l) => (l.source === 'manual' ? { ...l, kind_id: null, brand: null } : { ...l, kind_id: brands.kindOf(l.item_id), brand: brands.line(l.item_id) }));
}

/**
 * The brand each named item stands for in a session: its kind's frozen pick, else the first default that
 * applies, else the item itself; and how each kind's brand was chosen, for the session page.
 */
async function brandsFor(conn: Conn, clinicId: number, sessionId: number, ctx: BrandContext, named: number[]) {
    const kindOfNamed = await kindsOfItems(conn, clinicId, [...new Set(named)]);
    const kindIds = [...new Set(kindOfNamed.values())];
    const picks = await sessionPicks(conn, clinicId, sessionId);
    const chosen = await chooseBrands(conn, clinicId, ctx, kindIds.filter((k) => !picks.has(k)));
    const brandOfKind = new Map(kindIds.map((k) => [k, picks.get(k)?.item_id ?? chosen.get(k)?.item_id]));
    const kindOfBrand = new Map([...brandOfKind].filter(([, item]) => item).map(([k, item]) => [item!, k]));
    const [kinds, options] = kindIds.length
        ? await Promise.all([
              conn.selectFrom('material_kinds').select(['id', 'name']).where('id', 'in', kindIds).execute(),
              conn.selectFrom('inventory_items').select(['id', 'kind_id', 'name']).where('clinic_id', '=', clinicId).where('kind_id', 'in', kindIds).where('is_active', '=', 1).orderBy('name').execute(),
          ])
        : [[], []];
    return {
        brandOf: (itemId: number) => brandOfKind.get(kindOfNamed.get(itemId) ?? -1) ?? itemId,
        kindOf: (itemId: number) => kindOfBrand.get(itemId) ?? kindOfNamed.get(itemId) ?? null,
        line: (itemId: number): BrandLine | null => {
            const kind = kindOfBrand.get(itemId);
            const others = options.filter((o) => o.kind_id === kind);
            if (!kind || others.length < 2) return null;
            return { kind: kinds.find((k) => k.id === kind)!.name, picked: !!picks.get(kind)?.manual, missing_default: picks.has(kind) ? null : chosen.get(kind)?.missing_default ?? null, options: others.map((o) => ({ id: o.id, name: o.name })) };
        },
    };
}

/**
 * What the treatment's price items take in this session (decisions/0185): each extra's materials for
 * every action of the session the extra names, and the level's materials when this is the treatment's
 * first signed session (by id) with the level's action, or its first signed session at all when the
 * level names none. A draft is planned as if it were signed next.
 */
async function priceMaterials(conn: Conn, clinicId: number, sessionId: number, treatmentId: number, actions: SessionAction[]): Promise<Array<{ item_id: number; qty: number }>> {
    const t = await pricedTreatment(conn, clinicId, treatmentId);
    if (!t) return [];
    const out: Array<{ item_id: number; qty: number }> = [];
    for (const x of t.pricing.extras) {
        const uses = x.action ? actions.filter((a) => a.code === x.action).length : 0;
        for (const m of x.materials) if (uses) out.push({ item_id: m.item_id, qty: m.qty * uses });
    }
    const level = t.level;
    if (level?.materials.length && (!level.action || actions.some((a) => a.code === level.action))) {
        let earlier = conn.selectFrom('clinical_sessions as s').select('s.id').where('s.treatment_id', '=', treatmentId).where('s.status', '=', 'signed').where('s.id', '<', sessionId);
        if (level.action) earlier = earlier.where(({ exists, selectFrom }) => exists(selectFrom('clinical_actions as a').select('a.id').whereRef('a.session_id', '=', 's.id').where('a.code', '=', level.action!).where('a.status', '=', 'performed').where('a.removed_at', 'is', null)));
        if (!(await earlier.executeTakeFirst())) for (const m of level.materials) out.push({ item_id: m.item_id, qty: m.qty });
    }
    return out;
}

/** A session's hand entries, oldest first. No side effects. */
export async function sessionExtras(clinicId: number, sessionId: number) {
    return db()
        .selectFrom('session_usage_extras as e')
        .innerJoin('inventory_items as i', 'i.id', 'e.item_id')
        .select(['e.id', 'e.item_id', 'e.qty', 'e.note', 'i.name', 'i.usage_unit'])
        .where('e.clinic_id', '=', clinicId)
        .where('e.session_id', '=', sessionId)
        .where('e.removed_at', 'is', null)
        .orderBy('e.id')
        .execute();
}

// ---- Writing stock ----

/**
 * Bring a signed session's stock moves to its plan: only the difference per item is written, `use`
 * out (first to expire first) or `use_return` back at the moving-average cost. Runs in the caller's
 * transaction (the signature's). Result: the number of moves written. Side effect: audit
 * `inventory.session_used` when anything moved.
 */
export async function reconcileSession(tx: Tx, user: AuthUser, sessionId: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const plan = await sessionPlan(clinicId, sessionId, tx);
    // The brands chosen now stay this session's, so a later correction never switches them (decisions/0216).
    await freezePicks(tx, clinicId, sessionId, plan.filter((l) => l.kind_id).map((l) => ({ kind_id: l.kind_id!, item_id: l.item_id })));
    const written = await tx.selectFrom('stock_moves').select(['item_id', 'qty']).where('clinic_id', '=', clinicId).where('ref_type', '=', 'session').where('ref_id', '=', sessionId).execute();
    const want = new Map<number, number>();
    for (const l of plan) want.set(l.item_id, round3((want.get(l.item_id) ?? 0) + l.qty));
    const taken = new Map<number, number>();
    for (const m of written) taken.set(m.item_id, round3((taken.get(m.item_id) ?? 0) - Number(m.qty)));
    const changed = [...new Set([...want.keys(), ...taken.keys()])].map((id) => ({ id, delta: round3((want.get(id) ?? 0) - (taken.get(id) ?? 0)) })).filter((d) => d.delta !== 0);
    if (!changed.length) return 0;
    const stock = await balances(clinicId, changed.map((d) => d.id), tx);
    const homes = await homePlaces(clinicId, changed.map((d) => d.id));
    const moves = changed.flatMap(({ id, delta }): Move[] => {
        const place = homes.get(id)!;
        if (delta > 0) return planIssue(stock.get(id), place, delta).map((m) => ({ ...m, item_id: id, kind: 'use' as const, ref_type: 'session', ref_id: sessionId }));
        return [{ item_id: id, location_id: place, qty: -delta, unit_cost: stock.get(id)?.avg_cost ?? 0, kind: 'use_return' as const, ref_type: 'session', ref_id: sessionId }];
    });
    await recordMoves(tx, clinicId, user.id, moves);
    await audit('inventory.session_used', { type: 'clinical_session', id: sessionId }, { items: changed.length, moves: moves.length }, tx);
    return moves.length;
}

const extraSchema = z.object({
    item_id: z.coerce.number().int().positive().optional(),
    // A code read by a scanner at the unit (decisions/0121), in place of picking the item.
    barcode: z.string().trim().min(1).max(64).optional(),
    qty: z.coerce.number().positive('مقدار باید بیشتر از صفر باشد.').max(10_000).optional(),
    note: z.string().trim().max(200).default(''),
});

/**
 * Add a hand entry to a session («مصرف امروز»): an item and a quantity, or a scanned `barcode`,
 * whose item and pack size (a box's barcode is the box's usage units) fill what is not given. Once
 * the session is signed its stock is reconciled at once. Throws HttpError 404 (session not this
 * clinic's), ValidationError 'item_id' / 'barcode' / 'qty'. Side effects: audit
 * `inventory.extra_added`; stock moves when signed.
 */
export async function addExtra(user: AuthUser, sessionId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(extraSchema, input);
    await sessionRow(db(), clinicId, sessionId);
    const scanned = v.barcode ? await findByBarcode(clinicId, v.barcode) : null;
    if (v.barcode && !scanned) throw ValidationError.of('barcode', 'این بارکد برای هیچ کالایی ثبت نشده است. اول آن را در «انبار» به کالایش بدهید.');
    const itemId = scanned?.item.id ?? v.item_id;
    const qty = v.qty ?? scanned?.qty ?? 1;
    if (!itemId || !(await listItems(clinicId, { ids: [itemId] })).length) throw ValidationError.of('item_id', 'کالا معتبر نیست.');
    await transaction(async (tx) => {
        const s = await sessionRow(tx, clinicId, sessionId);
        await tx.insertInto('session_usage_extras').values({ clinic_id: clinicId, session_id: sessionId, item_id: itemId, qty, note: v.note || null, created_by: user.id }).execute();
        await audit('inventory.extra_added', { type: 'clinical_session', id: sessionId }, { item_id: itemId, qty, ...(scanned ? { scanned: true } : {}) }, tx);
        if (s.status === 'signed') await reconcileSession(tx, user, sessionId);
    });
}

/** Take back a hand entry. Throws HttpError 404. Side effects: audit `inventory.extra_removed`; stock moves when signed. */
export async function removeExtra(user: AuthUser, extraId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const e = await tx.selectFrom('session_usage_extras').select(['id', 'session_id']).where('id', '=', extraId).where('clinic_id', '=', clinicId).where('removed_at', 'is', null).executeTakeFirst();
        if (!e) throw new HttpError(404);
        const s = await sessionRow(tx, clinicId, e.session_id);
        await tx.updateTable('session_usage_extras').set({ removed_at: new Date() }).where('id', '=', e.id).execute();
        await audit('inventory.extra_removed', { type: 'clinical_session', id: e.session_id }, { extra_id: e.id }, tx);
        if (s.status === 'signed') await reconcileSession(tx, user, e.session_id);
    });
}

/**
 * Take stock out by hand, outside any session (disinfectant for the week, a dropped kit). Throws
 * ValidationError 'item_id' / 'location_id' / 'qty' / 'note'. Side effects: `use` moves; audit `inventory.used`.
 */
export async function useByHand(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(z.object({ item_id: z.coerce.number().int().positive(), location_id: z.coerce.number().int().positive(), qty: z.coerce.number().positive('مقدار باید بیشتر از صفر باشد.').max(100_000), note: z.string().trim().min(2, 'بنویسید برای چه مصرف شد.').max(200) }), input);
    if (!(await listItems(clinicId, { ids: [v.item_id] })).length) throw ValidationError.of('item_id', 'کالا معتبر نیست.');
    if (!(await clinicLocations(clinicId)).some((l) => l.id === v.location_id && l.is_active)) throw ValidationError.of('location_id', 'محل نگهداری معتبر نیست.');
    await transaction(async (tx) => {
        const stock = (await balances(clinicId, [v.item_id], tx)).get(v.item_id);
        await recordMoves(tx, clinicId, user.id, planIssue(stock, v.location_id, v.qty).map((m) => ({ ...m, item_id: v.item_id, kind: 'use' as const, ref_type: 'manual', ref_id: null, note: v.note })));
        await audit('inventory.used', { type: 'clinic', id: clinicId }, { item_id: v.item_id, qty: v.qty }, tx);
    });
}

async function sessionRow(conn: Conn, clinicId: number, sessionId: number) {
    const s = await conn.selectFrom('clinical_sessions').select(['id', 'status']).where('id', '=', sessionId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return s;
}

/** A session's live actions by code, details opened: a rule matches the code whatever catalogue version wrote it. */
async function actionsOf(conn: Conn, clinicId: number, sessionId: number): Promise<SessionAction[]> {
    const rows = await conn.selectFrom('clinical_actions').select(['code', 'details']).where('clinic_id', '=', clinicId).where('session_id', '=', sessionId).where('removed_at', 'is', null).orderBy('sort').execute();
    return rows.map((r) => ({ code: r.code, details: readDetails(r.details) }));
}

async function extrasOf(conn: Conn, clinicId: number, sessionId: number) {
    const rows = await conn.selectFrom('session_usage_extras').select(['item_id', 'qty']).where('clinic_id', '=', clinicId).where('session_id', '=', sessionId).where('removed_at', 'is', null).execute();
    return rows.map((r) => ({ item_id: r.item_id, qty: Number(r.qty) }));
}

/** Where each item's stock leaves from: its own place when active, else the clinic's first active place. */
async function homePlaces(clinicId: number, itemIds: number[]): Promise<Map<number, number>> {
    const places = (await clinicLocations(clinicId)).filter((l) => l.is_active);
    const items = await listItems(clinicId, { ids: itemIds, inactive: true });
    return new Map(itemIds.map((id) => {
        const own = items.find((i) => i.id === id)?.location?.id;
        return [id, own && places.some((p) => p.id === own) ? own : places[0].id];
    }));
}

/** The number of teeth an action names in its teeth fields (FDI numbers). */
function teethIn(details: Record<string, unknown>): number {
    const teeth = new Set<number>();
    for (const v of Object.values(details)) if (Array.isArray(v)) for (const t of v) if (typeof t === 'number' && t >= 11 && t <= 85) teeth.add(t);
    return teeth.size;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
