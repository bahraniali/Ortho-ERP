/**
 * The clinic's drugs for «نسخهٔ دارو» (decisions/0334): each with the dose and amount the clinic usually writes, so a
 * prescription is a few taps. The clinic keeps its own list; a short starter list of drugs dentists often prescribe can
 * be added once and edited.
 * Rules: a name is unique in the clinic; a drug is switched off, never deleted (prescriptions keep their own copy of
 * each line, so the list can change freely).
 * Never: read or change another clinic's list.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/** One drug of the clinic's list. */
export interface ClinicDrug { id: number; name: string; dose: string | null; amount: string | null; is_active: boolean }

/**
 * Drugs dentists often prescribe, with the usual adult dose, offered once as a start (decisions/0334). They are a
 * convenience the clinic reviews: every line is shown to the doctor and can be changed before a prescription prints.
 */
export const STARTER_DRUGS: Array<{ name: string; dose: string; amount: string }> = [
    { name: 'کپسول آموکسی‌سیلین ۵۰۰', dose: 'هر ۸ ساعت یک عدد', amount: '۲۰ عدد' },
    { name: 'قرص کوآموکسی‌کلاو ۶۲۵', dose: 'هر ۸ ساعت یک عدد', amount: '۱۵ عدد' },
    { name: 'قرص مترونیدازول ۲۵۰', dose: 'هر ۸ ساعت یک عدد', amount: '۲۱ عدد' },
    { name: 'کپسول کلیندامایسین ۳۰۰', dose: 'هر ۸ ساعت یک عدد', amount: '۲۰ عدد' },
    { name: 'کپسول ژلوفن ۴۰۰', dose: 'هر ۸ ساعت در صورت درد یک عدد', amount: '۱۰ عدد' },
    { name: 'قرص استامینوفن ۵۰۰', dose: 'هر ۶ ساعت در صورت درد یک عدد', amount: '۱۰ عدد' },
    { name: 'دهان‌شویهٔ کلرهگزیدین ۰٫۲٪', dose: 'روزی دو بار، ۳۰ ثانیه غرغره و بیرون ریختن', amount: '۱ شیشه' },
];

const drugSchema = z.object({
    name: z.string().trim().min(2, 'نام دارو را بنویسید.').max(120),
    dose: z.string().trim().max(200).nullish().transform((v) => v || null),
    amount: z.string().trim().max(60).nullish().transform((v) => v || null),
    is_active: z.preprocess((v) => v === undefined || v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
});

/** The clinic's drugs by name, active ones only when asked. */
export async function clinicDrugs(clinicId: number, activeOnly = false): Promise<ClinicDrug[]> {
    let q = db().selectFrom('clinic_drugs').select(['id', 'name', 'dose', 'amount', 'is_active']).where('clinic_id', '=', clinicId);
    if (activeOnly) q = q.where('is_active', '=', 1);
    return (await q.orderBy('name').execute()).map((d) => ({ ...d, is_active: d.is_active === 1 }));
}

/**
 * Add a drug (`id` null) or change one. Input: name, dose, amount, is_active. Result: its id. Errors: 404 another
 * clinic's drug; 422 bad input or a name already on the list. Side effect: audit `clinic_drug.saved`.
 */
export async function saveDrug(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    if (id && !(await db().selectFrom('clinic_drugs').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(drugSchema, input);
    const twin = await db().selectFrom('clinic_drugs').select('id').where('clinic_id', '=', clinicId).where('name', '=', v.name).executeTakeFirst();
    if (twin && twin.id !== id) throw ValidationError.of('name', 'این دارو در فهرست هست.');
    const values = { name: v.name, dose: v.dose, amount: v.amount, is_active: v.is_active ? 1 : 0 };
    let saved = id;
    if (saved) await db().updateTable('clinic_drugs').set({ ...values, updated_at: new Date() }).where('id', '=', saved).execute();
    else saved = Number((await db().insertInto('clinic_drugs').values({ ...values, clinic_id: clinicId }).executeTakeFirstOrThrow()).insertId);
    await audit('clinic_drug.saved', { type: 'clinic', id: clinicId }, { drug: saved, active: v.is_active });
    return saved;
}

/** Add the starter drugs the clinic does not have yet. Result: how many were added. Side effect: audit `clinic_drug.starter`. */
export async function addStarterDrugs(user: AuthUser): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const have = new Set((await db().selectFrom('clinic_drugs').select('name').where('clinic_id', '=', clinicId).execute()).map((d) => d.name));
    const missing = STARTER_DRUGS.filter((d) => !have.has(d.name));
    if (missing.length) await db().insertInto('clinic_drugs').values(missing.map((d) => ({ ...d, clinic_id: clinicId }))).execute();
    await audit('clinic_drug.starter', { type: 'clinic', id: clinicId }, { added: missing.length });
    return missing.length;
}
