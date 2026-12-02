/**
 * «بیمه» (phase 11.2, decisions/0117, 0212): the insurers a clinic has a contract with, each patient's
 * policy, and the figures of an insurance invoice for a treatment (what was billed, what the patient paid,
 * the insurer's share under the contract's coverage of that treatment, coverage.ts).
 *
 * Rules it guarantees:
 * - an insurer's contract is its number, its dates and the documents it asks for; what it pays per
 *   treatment is its coverage rows (coverage.ts), never a single percent of its own;
 * - the invoice's insurer share is `splitPrice` of the billed amount; the patient's share is the rest;
 *   amounts are whole rials, computed from the ledger (treatmentProfit.ts rules);
 * - the policy number is sealed (it is personal, like the national code);
 * - a patient may hold several policies, one per insurer (decisions/0225); «درمان جدید» picks which covers
 *   a treatment;
 * - an insurer is switched off, never deleted, so issued invoices keep naming it.
 * Never: change what the patient owes here; claims and the insurer's receivable are claims.ts (phase 4.3).
 */
import { db } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from './money.js';
import { readJson, toJson } from '../../db/json.js';
import { coverageForService, splitPrice } from './coverage.js';
import type { OverTariff } from './levelTariffs.js';
import type { TreatmentCover } from './patientCover.js';
import { ledgerByTreatment } from './treatmentProfit.js';

const day = z.string().nullish().transform((v) => v || null).refine((v) => v === null || isIsoDate(v), 'تاریخ معتبر نیست.');
const insurerSchema = z
    .object({
        name: z.string().trim().min(2, 'نام بیمه را بنویسید.').max(120),
        contract_no: z.string().trim().max(60).nullish().transform((v) => v || null),
        contract_from: day,
        contract_until: day,
        required_documents: z.array(z.string().max(40)).max(20).default([]),
        // Defaults for a new level tariff (decisions/0223, owner's ask 2026-11-03); a saved row keeps its own.
        default_over_tariff: z.enum(['consent', 'without', 'patient_choice']).default('patient_choice'),
        default_share_percent: z.coerce.number().int().min(0).max(100, 'حداکثر ۱۰۰ درصد است.').default(0),
        // The insurer's own receivable account in the accounting export (decisions/0225).
        accounting_code: z.string().trim().max(30).regex(/^[\d\-/.]*$/, 'کد حساب فقط رقم است.').nullish().transform((v) => v || null),
        is_active: z.preprocess((v) => v === undefined ? true : v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
    })
    .refine((v) => !v.contract_from || !v.contract_until || v.contract_from <= v.contract_until, { path: ['contract_until'], message: 'پایان قرارداد پیش از شروع آن است.' });

/** One insurer with its contract. */
export interface Insurer { id: number; name: string; contract_no: string | null; contract_from: string | null; contract_until: string | null; required_documents: string[]; default_over_tariff: OverTariff; default_share_percent: number; accounting_code: string | null; is_active: boolean }

const dayOf = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/** The clinic's insurers with their contracts, active first, by name. No side effects. */
export async function clinicInsurers(clinicId: number): Promise<Insurer[]> {
    const rows = await db().selectFrom('insurers').select(['id', 'name', 'contract_no', 'contract_from', 'contract_until', 'required_documents', 'default_over_tariff', 'default_share_percent', 'accounting_code', 'is_active']).where('clinic_id', '=', clinicId).orderBy('is_active', 'desc').orderBy('name').execute();
    return rows.map((r) => ({ ...r, contract_from: dayOf(r.contract_from), contract_until: dayOf(r.contract_until), required_documents: readJson<string[]>(r.required_documents, []), is_active: !!r.is_active }));
}

/**
 * Add an insurer or change one (`id`), with its contract: number, dates and the documents it asks for.
 * What it covers is set per treatment in coverage.ts. Throws ValidationError (`name` taken or fields),
 * 404 for another clinic's. Side effect: audit `insurer.saved`.
 */
export async function saveInsurer(user: AuthUser, input: unknown, id?: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    if (id && !(await db().selectFrom('insurers').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(insurerSchema, input);
    const values = { name: v.name, contract_no: v.contract_no, contract_from: v.contract_from, contract_until: v.contract_until, required_documents: toJson(v.required_documents), default_over_tariff: v.default_over_tariff, default_share_percent: v.default_share_percent, accounting_code: v.accounting_code, is_active: v.is_active ? 1 : 0 };
    try {
        if (id) await db().updateTable('insurers').set(values).where('id', '=', id).execute();
        else id = Number((await db().insertInto('insurers').values({ clinic_id: clinicId, ...values }).executeTakeFirstOrThrow()).insertId);
    } catch (e) {
        if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw ValidationError.of('name', 'بیمه‌ای با این نام هست.');
        throw e;
    }
    await audit('insurer.saved', { type: 'insurer', id }, values);
    return id;
}

const policySchema = z.object({
    // 0 or empty clears every policy of the patient (the older card's «حذف بیمه»).
    insurer_id: z.coerce.number().int().min(0).nullish().transform((v) => v || null),
    policy_no: z.string().trim().max(40).nullish().transform((v) => v || null),
    valid_until: z.string().nullish().transform((v) => v || null).refine((v) => v === null || isIsoDate(v), 'تاریخ معتبر نیست.'),
    /** Remove this insurer's policy only (decisions/0225). */
    remove: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()).default(false),
});

/** One of a patient's policies, the number opened. */
export interface Policy { insurer_id: number; insurer: string; policy_no: string | null; valid_until: string | null }

/** A patient's policies, oldest first (the first is the one an invoice names when nothing else says). No side effects. */
export async function patientPolicies(clinicId: number, patientId: number): Promise<Policy[]> {
    const rows = await db().selectFrom('patient_insurance as pi').innerJoin('insurers as i', 'i.id', 'pi.insurer_id').select(['pi.insurer_id', 'i.name', 'pi.policy_no', 'pi.valid_until']).where('pi.patient_id', '=', patientId).where('pi.clinic_id', '=', clinicId).orderBy('pi.id').execute();
    return rows.map((r) => ({ insurer_id: r.insurer_id, insurer: r.name, policy_no: open(r.policy_no), valid_until: dayOf(r.valid_until) }));
}

/** A patient's policy with this insurer, else (no insurer named, or none with it) their first; null without any. */
export async function insuranceOf(clinicId: number, patientId: number, insurerId?: number | null): Promise<Policy | null> {
    const all = await patientPolicies(clinicId, patientId);
    return all.find((p) => p.insurer_id === insurerId) ?? all[0] ?? null;
}

/**
 * Set one of a patient's policies (one per insurer), remove it (`remove`), or clear them all (insurer_id
 * empty). Throws 404 (another clinic's patient), ValidationError `insurer_id` (not this clinic's active
 * insurer, when setting). Audited `patient.insurance_set` without the number.
 */
export async function setInsurance(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (!(await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(policySchema, input);
    const mine = db().deleteFrom('patient_insurance').where('patient_id', '=', patientId).where('clinic_id', '=', clinicId);
    if (!v.insurer_id) {
        await mine.execute();
    } else if (v.remove) {
        await mine.where('insurer_id', '=', v.insurer_id).execute();
    } else {
        const ins = await db().selectFrom('insurers').select('id').where('id', '=', v.insurer_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
        if (!ins) throw ValidationError.of('insurer_id', 'این بیمه در فهرست مطب نیست.');
        const row = { policy_no: seal(v.policy_no), valid_until: v.valid_until, updated_by: user.id };
        await db().insertInto('patient_insurance').values({ patient_id: patientId, clinic_id: clinicId, insurer_id: ins.id, ...row }).onDuplicateKeyUpdate(row).execute();
    }
    await audit('patient.insurance_set', { type: 'patient', id: patientId }, { insurer: v.insurer_id, ...(v.remove ? { removed: true } : {}) });
}

/**
 * One treatment's invoice figures in rials: billed and paid from the ledger and its insurance claim
 * (decisions/0214), the insurer's share as frozen at start, else under its coverage of the treatment's
 * service (none when nothing covers it). Throws 404 for another clinic's
 * treatment. No side effects.
 */
export async function invoiceFigures(clinicId: number, treatmentId: number, insurerId: number) {
    const t = await db().selectFrom('patient_treatments').select(['service_id', 'insurance']).where('id', '=', treatmentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!t) throw new HttpError(404);
    const m = (await ledgerByTreatment(clinicId, [treatmentId])).get(treatmentId) ?? { billed: 0, collected: 0 };
    // A treatment that started covered keeps the share frozen then (decisions/0213); an older one is split now.
    const frozen = readJson<TreatmentCover | null>(t.insurance, null);
    const share = frozen && frozen.insurer_id === insurerId ? frozen.split.insurer : splitPrice(m.billed, (await coverageForService(clinicId, t.service_id)).get(insurerId)?.terms ?? null).insurer;
    return { billed: m.billed, paid: m.collected, insurer: share, patient: m.billed - share };
}
