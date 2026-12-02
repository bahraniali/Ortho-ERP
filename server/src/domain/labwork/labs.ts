/**
 * The dental labs a clinic works with and their price lists (decisions/0203), separate from ORTHO Lab's
 * aligner cases (domain/lab). Set on «لابراتوارهای همکار» by whoever manages the clinic's settings.
 *
 * Rules: a lab or a price line is switched off, never deleted, because jobs and the lab's account keep
 * pointing at it; a price is what the clinic pays the lab, in rials, and becomes a new job's cost.
 * Every change is audited `dental_lab.saved` / `dental_lab_price.saved`.
 * Never: read or write another clinic's labs.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { optionalText, parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';

/** One price line of a lab. */
export interface LabPrice { id: number; name: string; price: number; turnaround_days: number | null; is_active: boolean }

/** A lab with its price list. */
export interface DentalLab { id: number; name: string; phone: string | null; contact: string | null; address: string | null; is_active: boolean; prices: LabPrice[] }

/** The clinic's labs, active first then by name, each with its price list. No side effects. */
export async function clinicLabs(clinicId: number): Promise<DentalLab[]> {
    const [labs, prices] = await Promise.all([
        db().selectFrom('dental_labs').selectAll().where('clinic_id', '=', clinicId).orderBy('is_active', 'desc').orderBy('name').execute(),
        db().selectFrom('dental_lab_prices').selectAll().where('clinic_id', '=', clinicId).orderBy('name').execute(),
    ]);
    return labs.map((l) => ({
        id: l.id,
        name: l.name,
        phone: l.phone,
        contact: l.contact,
        address: l.address,
        is_active: !!l.is_active,
        prices: prices.filter((p) => p.lab_id === l.id).map((p) => ({ id: p.id, name: p.name, price: Number(p.price), turnaround_days: p.turnaround_days, is_active: !!p.is_active })),
    }));
}

const labSchema = z.object({
    name: z.string().trim().min(2, 'نام لابراتوار را بنویسید.').max(120),
    phone: optionalText(20),
    contact: optionalText(120),
    address: optionalText(300),
    is_active: z.boolean().default(true),
});

/**
 * Add a lab (`id` null) or change one. Result: its id. Throws 404 for another clinic's lab, 422 for a
 * bad field. Side effect: audit `dental_lab.saved`.
 */
export async function saveLab(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    if (id && !(await db().selectFrom('dental_labs').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(labSchema, input);
    const values = { name: v.name, phone: v.phone || null, contact: v.contact || null, address: v.address || null, is_active: v.is_active ? 1 : 0 };
    const labId = id ?? Number((await db().insertInto('dental_labs').values({ clinic_id: clinicId, ...values }).executeTakeFirstOrThrow()).insertId);
    if (id) await db().updateTable('dental_labs').set(values).where('id', '=', id).execute();
    await audit('dental_lab.saved', { type: 'clinic', id: clinicId }, { lab: labId, active: v.is_active });
    return labId;
}

const priceSchema = z.object({
    name: z.string().trim().min(2, 'نام کار را بنویسید.').max(120),
    price: z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.'),
    turnaround_days: z.coerce.number().int().min(1).max(120).nullable().optional(),
    is_active: z.boolean().default(true),
});

/**
 * Add a price line to a lab (`priceId` null) or change one. Throws 404 for another clinic's lab or a
 * line of another lab, 422 for a bad field. Side effect: audit `dental_lab_price.saved`.
 */
export async function saveLabPrice(user: AuthUser, labId: number, priceId: number | null, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (!(await db().selectFrom('dental_labs').select('id').where('id', '=', labId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    if (priceId && !(await db().selectFrom('dental_lab_prices').select('id').where('id', '=', priceId).where('lab_id', '=', labId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(priceSchema, input);
    const values = { name: v.name, price: v.price, turnaround_days: v.turnaround_days ?? null, is_active: v.is_active ? 1 : 0 };
    if (priceId) await db().updateTable('dental_lab_prices').set(values).where('id', '=', priceId).execute();
    else await db().insertInto('dental_lab_prices').values({ clinic_id: clinicId, lab_id: labId, ...values }).execute();
    await audit('dental_lab_price.saved', { type: 'clinic', id: clinicId }, { lab: labId, price: v.price });
}
