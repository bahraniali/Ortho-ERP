/**
 * Projected stock and shortages at booking (phase 7.6, decisions/0098): what the booked visits will
 * take, by the kits of their appointment types, against what is on the shelves.
 *
 * Rules:
 * - a booked visit reserves its appointment type's kit (decisions/0096) from the day it is booked
 *   until its session is signed, when the real use is written to the ledger instead; action rules
 *   are not reserved, since what the doctor will do is not known before the visit;
 * - projected stock = on hand − what visits up to a day reserve (owner's design 2026-10-27);
 * - at booking, a shortage of a kind the manager marked «حیاتی» stops the booking (staff may pass
 *   it with a reason when the clinic lets their role, `override.roles.stock`); every other shortage
 *   only warns, and goes on the shopping list (7.7);
 * - a kit names a «نوع ماده» (decisions/0216, 0217): a visit reserves the brand its doctor and
 *   treatment would take, and a shortage is the kind's, all its active brands together;
 * - a clinic with no kit rules is never stopped or warned, so inventory stays optional.
 * Never: write stock; reserve another clinic's visits.
 */
import { db, type Conn } from '../../db/index.js';
import { localDate, type IsoDate } from '../../lib/time.js';
import { UPCOMING } from '../scheduling/types.js';
import { chooseBrands, kindsOfItems, type BrandChoice } from './brands.js';
import { balances } from './ledger.js';

/** One «نوع ماده» a booking would leave short. `short` is how much is missing, in usage units. */
export interface Shortage { kind_id: number; name: string; usage_unit: string; critical: boolean; projected: number; short: number }

/** One item's projected stock. */
export interface Projection { item_id: number; on_hand: number; reserved: number; projected: number }

/**
 * What booked, not yet signed visits from today up to `until` (inclusive; no limit when omitted)
 * reserve per item, by their types' active kits. `excludeAppointmentId` leaves out a visit being
 * moved. Reads in the caller's connection.
 */
export async function reservations(clinicId: number, opts: { until?: IsoDate; excludeAppointmentId?: number | null } = {}, conn: Conn = db()): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    for (const [itemId, days] of await reservationsByDay(clinicId, opts, conn)) out.set(itemId, round3(days.reduce((s, d) => s + d.qty, 0)));
    return out;
}

/**
 * The same reservations per item and day, earliest day first, for when stock will run low (decisions/0099).
 * A kit names a «نوع ماده»: each visit reserves the brand its doctor and treatment would take today
 * (brands.ts, decisions/0216), so the shopping list asks for the brands the doctors actually use.
 */
export async function reservationsByDay(clinicId: number, opts: { until?: IsoDate; excludeAppointmentId?: number | null } = {}, conn: Conn = db()): Promise<Map<number, Array<{ day: IsoDate; qty: number }>>> {
    let q = conn
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as ty', 'ty.id', 'a.appointment_type_id')
        .leftJoin('visits as v', 'v.appointment_id', 'a.id')
        .leftJoin('clinical_sessions as s', (j) => j.onRef('s.visit_id', '=', 'v.id').on('s.status', '=', 'signed'))
        .select(['a.appointment_type_id as type_id', 'a.day', 'a.clinician_id', 'ty.service_id', (eb) => eb.fn.countAll<number>().as('n')])
        .where('a.clinic_id', '=', clinicId)
        .where('a.status', 'in', [...UPCOMING, 'checked_in'])
        .where('a.day', '>=', localDate())
        .where('s.id', 'is', null)
        .groupBy(['a.appointment_type_id', 'a.day', 'a.clinician_id', 'ty.service_id'])
        .orderBy('a.day');
    if (opts.until) q = q.where('a.day', '<=', opts.until);
    if (opts.excludeAppointmentId) q = q.where('a.id', '<>', opts.excludeAppointmentId);
    const visits = await q.execute();
    const out = new Map<number, Array<{ day: IsoDate; qty: number }>>();
    if (!visits.length) return out;
    const kits = await kitRules(conn, clinicId, [...new Set(visits.map((v) => v.type_id))]);
    const kindOf = await kindsOfItems(conn, clinicId, [...new Set(kits.map((k) => k.item_id))]);
    const brandFor = brandCache(conn, clinicId, [...new Set(kindOf.values())]);
    for (const v of visits) {
        for (const k of kits.filter((r) => r.type_id === v.type_id)) {
            const item = (await brandFor(v.clinician_id, v.service_id)).get(kindOf.get(k.item_id) ?? -1)?.item_id ?? k.item_id;
            const days = out.get(item) ?? [];
            const same = days.find((d) => d.day === v.day);
            if (same) same.qty = round3(same.qty + Number(v.n) * k.qty);
            else days.push({ day: v.day as IsoDate, qty: round3(Number(v.n) * k.qty) });
            out.set(item, days);
        }
    }
    return out;
}

/** The brands of these kinds per doctor and treatment, each context read once. */
function brandCache(conn: Conn, clinicId: number, kindIds: number[]) {
    const cache = new Map<string, Promise<Map<number, BrandChoice>>>();
    return (staffId: number | null, serviceId: number | null) => {
        const key = `${staffId}:${serviceId}`;
        if (!cache.has(key)) cache.set(key, chooseBrands(conn, clinicId, { staffId, serviceId }, kindIds));
        return cache.get(key)!;
    };
}

/** Every item with stock or a reservation: on hand, reserved by all booked visits, and what is left. */
export async function projectedStock(clinicId: number, conn: Conn = db()): Promise<Map<number, Projection>> {
    const reserved = await reservations(clinicId, {}, conn);
    const stock = await balances(clinicId, undefined, conn);
    const ids = new Set([...stock.keys(), ...reserved.keys()]);
    return new Map(
        [...ids].map((id) => {
            const onHand = stock.get(id)?.on_hand ?? 0;
            const r = reserved.get(id) ?? 0;
            return [id, { item_id: id, on_hand: onHand, reserved: r, projected: round3(onHand - r) }];
        }),
    );
}

/**
 * What a visit of `typeId` on `day` would leave short: the «نوع ماده» of its kit whose stock, all
 * active brands together, minus what visits up to that day already reserve cannot cover it
 * (decisions/0217: one brand running out stops nothing while another is on the shelf). Critical kinds
 * first. Reads in the caller's connection, so the booking transaction sees what it has locked.
 */
export async function bookingShortages(conn: Conn, clinicId: number, typeId: number, day: IsoDate, excludeAppointmentId: number | null = null): Promise<Shortage[]> {
    const kit = await kitRules(conn, clinicId, [typeId]);
    if (!kit.length) return [];
    const kindOf = await kindsOfItems(conn, clinicId, [...new Set(kit.map((k) => k.item_id))]);
    const kindIds = [...new Set(kindOf.values())];
    const [kinds, brands, reserved] = await Promise.all([
        conn.selectFrom('material_kinds').select(['id', 'name', 'usage_unit', 'is_critical']).where('id', 'in', kindIds).execute(),
        conn.selectFrom('inventory_items').select(['id', 'kind_id']).where('clinic_id', '=', clinicId).where('kind_id', 'in', kindIds).where('is_active', '=', 1).execute(),
        reservations(clinicId, { until: day, excludeAppointmentId }, conn),
    ]);
    const stock = await balances(clinicId, brands.map((b) => b.id), conn);
    const out: Shortage[] = [];
    for (const k of kinds) {
        const mine = brands.filter((b) => b.kind_id === k.id).map((b) => b.id);
        const onHand = mine.reduce((sum, id) => sum + (stock.get(id)?.on_hand ?? 0), 0);
        const held = mine.reduce((sum, id) => sum + (reserved.get(id) ?? 0), 0);
        const need = kit.filter((r) => kindOf.get(r.item_id) === k.id).reduce((sum, r) => sum + r.qty, 0);
        const projected = round3(onHand - held - need);
        if (projected < 0) out.push({ kind_id: k.id, name: k.name, usage_unit: k.usage_unit, critical: !!k.is_critical, projected, short: -projected });
    }
    return out.sort((a, b) => Number(b.critical) - Number(a.critical) || a.name.localeCompare(b.name, 'fa'));
}

/** A short sentence naming the shortages, for a booking's warning or refusal. Pure. */
export function shortageText(list: Shortage[]): string {
    return list.map((s) => `${s.name} (${faNumber(s.short)} ${s.usage_unit} کم)`).join('، ');
}

/** The active kit rules of these appointment types (never empty: callers pass at least one). */
async function kitRules(conn: Conn, clinicId: number, typeIds: number[]) {
    const rows = await conn
        .selectFrom('usage_rules as r')
        .innerJoin('inventory_items as i', 'i.id', 'r.item_id')
        .select(['r.appointment_type_id as type_id', 'r.item_id', 'r.qty'])
        .where('r.clinic_id', '=', clinicId)
        .where('r.source', '=', 'kit')
        .where('r.is_active', '=', 1)
        .where('i.is_active', '=', 1)
        .where('r.appointment_type_id', 'in', typeIds)
        .execute();
    return rows.map((r) => ({ type_id: r.type_id!, item_id: r.item_id, qty: Number(r.qty) }));
}

const faNumber = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 3 });
const round3 = (n: number) => Math.round(n * 1000) / 1000;
