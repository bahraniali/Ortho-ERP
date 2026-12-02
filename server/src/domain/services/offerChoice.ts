/**
 * The patient's own choice of an offer's level and payment plan in the patient app (pricing stage 4,
 * phase 6.4, decisions/0188). The app reads the patient's open offers and picks one level and one plan;
 * the desk then starts the treatment from that offer as before.
 *
 * Rules:
 * - Only offers that are open (discount approved) and not expired are shown, priced on the service
 *   version they were made with; awaiting, withdrawn, accepted and expired offers are not shown.
 * - The patient sees the patient's wording of each level (`patient_label`) and the total after the
 *   offer's discount, never the clinic's share, materials or profit.
 * - The plans are the offer's (or the level's) installment plan and, when that plan has installments,
 *   «پرداخت یکجا». A discount is given for one level (offers.ts), so an offer with a discount shows
 *   only that level and the patient picks the plan (decided by the development team under the owner's go
 *   2026-11-01; to review).
 * - A choice may be changed while the offer is open; the desk's start of the treatment ends it.
 * Never: start a treatment, post a charge or change the price; that stays with the desk.
 * Side effects: audit `offer.chosen_in_app`, notification `offer.chosen_in_app` to the desk.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { notify } from '../notifications/notify.js';
import { installmentPlan, type Definition } from './definition.js';
import { offerOf, pricedOffer, type StoredChoice } from './offers.js';
import { planOf, type Installments } from './pricing.js';

/** The two ways to pay an offer the app offers. */
export const APP_PLANS = { installments: 'اقساطی', single: 'پرداخت یکجا' } as const;
export type AppPlan = keyof typeof APP_PLANS;

/** Whole payment at the start: the plan «پرداخت یکجا» stores. */
const SINGLE: Installments = { prepay_percent: 100, count: 0, spacing_days: 30 };

/** One plan of one level as the app lists it: its payments, the first at the start. */
export interface AppPlanOption { key: AppPlan; label: string; payments: Array<{ label: string; amount: number; after_days: number }> }

/** One offered level for the patient: the patient's wording, the total after discount, its plans. */
export interface AppOfferOption { level: string | null; label: string; description: string; total: number; discount: number; plans: AppPlanOption[] }

/** One open offer as the patient app shows it. */
export interface AppOffer {
    id: number;
    /** Offers made together share it (decisions/0190): the app shows them as one with one total. */
    group_id: number | null;
    service: string;
    /** Which teeth, when the offer is per tooth. */
    teeth: string | null;
    valid_until: string;
    /** What the patient (or the desk) has chosen so far; null while nothing is chosen. */
    chosen: { level: string | null; plan: AppPlan } | null;
    options: AppOfferOption[];
}

/** The plans one level may be paid with: its own plan, plus «پرداخت یکجا» when that has installments. */
function plansOf(def: Definition, choice: StoredChoice, level: string | null, total: number): AppPlanOption[] {
    const item = def.pricing.levels.find((l) => l.key === level);
    const own = desksPlan(choice) ?? planOf(item, def.installments);
    const single = { key: 'single' as const, label: APP_PLANS.single, payments: [{ label: APP_PLANS.single, amount: total, after_days: 0 }] };
    if (own.count === 0) return [single];
    return [{ key: 'installments', label: `${APP_PLANS.installments}، ${own.count.toLocaleString('fa-IR')} قسط`, payments: installmentPlan(total, own) }, single];
}

/** The plan the desk set on the offer, unless it is the app's own «پرداخت یکجا». */
const desksPlan = (c: StoredChoice): Installments | null => (c.installments && !(c.chosen_in_app_at && c.installments.count === 0) ? c.installments : null);

/** Which of the app's plans the stored choice is. */
const planKey = (c: StoredChoice): AppPlan => (c.installments?.count === 0 ? 'single' : 'installments');

/** The patient's open offers, newest first, priced for the patient. No side effects. */
export async function appOffers(clinicId: number, patientId: number): Promise<AppOffer[]> {
    const rows = await db()
        .selectFrom('treatment_offers as o')
        .innerJoin('services as s', 's.id', 'o.service_id')
        .select(['o.id', 'o.group_id', 'o.service_version_id', 'o.choice', 'o.discount', 'o.valid_until', 's.name as service'])
        .where('o.clinic_id', '=', clinicId)
        .where('o.patient_id', '=', patientId)
        .where('o.status', '=', 'open')
        .where('o.valid_until', '>=', localDate())
        .orderBy('o.id', 'desc')
        .limit(10)
        .execute();
    return Promise.all(rows.map(async (r) => ({ id: r.id, group_id: r.group_id, service: r.service, teeth: readJson<StoredChoice>(r.choice, { levels: [], level: null, extras: [], installments: null }).teeth ?? null, valid_until: r.valid_until, ...(await optionsOf(clinicId, r)) })));
}

async function optionsOf(clinicId: number, r: { service_version_id: number; choice: string; discount: number }): Promise<Pick<AppOffer, 'chosen' | 'options'>> {
    const { def, choice, quote } = await pricedOffer(clinicId, r);
    const offered = choice.levels.length ? choice.levels : def.pricing.levels.length ? def.pricing.levels.map((l) => l.key) : [null];
    const levels = Number(r.discount) > 0 && choice.level ? [choice.level] : offered;
    const options: AppOfferOption[] = [];
    for (const level of levels) {
        const q = quote(level);
        const item = def.pricing.levels.find((l) => l.key === level);
        options.push({ level, label: item?.patient_label || item?.label || 'هزینهٔ درمان', description: item?.patient_note ?? '', total: q.total, discount: q.discount, plans: plansOf(def, choice, level, q.total) });
    }
    const chosen = choice.level !== null || (!def.pricing.levels.length && choice.chosen_in_app_at) ? { level: choice.level, plan: planKey(choice) } : null;
    return { chosen, options };
}

const chooseSchema = z.object({
    level: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).nullish().transform((v) => v ?? null),
    plan: z.enum(['installments', 'single']),
});

/**
 * Record the patient's level and plan on an open offer. Inputs: the clinic, the patient the app acts
 * for, the offer, `{ level, plan }`. Errors: 404 for another patient's offer, 422 on `offer` when it
 * is no longer open, on `level` or `plan` for a choice the offer does not give. Side effects: audit
 * `offer.chosen_in_app`, notification to the desk.
 */
export async function chooseInApp(clinicId: number, patientId: number, offerId: number, input: unknown): Promise<void> {
    const v = parse(chooseSchema, input);
    await db().transaction().execute(async (tx) => {
        const o = await offerOf(clinicId, offerId, tx);
        if (o.patient_id !== patientId) throw new HttpError(404);
        if (o.status !== 'open' || o.valid_until < localDate()) throw ValidationError.of('offer', 'این پیشنهاد دیگر باز نیست؛ با مطب تماس بگیرید.');
        const { options } = await optionsOf(clinicId, o);
        const option = options.find((x) => x.level === v.level);
        if (!option) throw ValidationError.of('level', 'این سطح در پیشنهاد نیست.');
        if (!option.plans.some((p) => p.key === v.plan)) throw ValidationError.of('plan', 'این روش پرداخت برای این سطح نیست.');
        const { def, choice } = await pricedOffer(clinicId, o);
        const item = def.pricing.levels.find((l) => l.key === v.level);
        const installments = v.plan === 'single' ? SINGLE : desksPlan(choice) ?? planOf(item, def.installments);
        const next: StoredChoice = { ...choice, level: v.level, installments, chosen_in_app_at: new Date().toISOString() };
        await tx.updateTable('treatment_offers').set({ choice: toJson(next) }).where('id', '=', o.id).execute();
        await audit('offer.chosen_in_app', { type: 'patient', id: patientId }, { offer: o.id, level: v.level, plan: v.plan, total: option.total }, tx);
        const p = await tx.selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', patientId).executeTakeFirstOrThrow();
        await notify({ clinicId, event: 'offer.chosen_in_app', patientId, words: { name: `${p.first_name} ${p.last_name}`.trim(), level: option.label, plan: option.plans.find((x) => x.key === v.plan)!.label }, url: `/patients/${patientId}`, key: `offer:${o.id}:chosen:${v.level}:${v.plan}` }, tx);
    });
}
