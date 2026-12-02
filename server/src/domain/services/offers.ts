/**
 * «پیشنهاد درمان» (pricing stage 2, owner's go 2026-11-01, decisions/0132): what the clinic offers a
 * patient for one service: the levels on offer, the level and extras chosen, a discount and the
 * installment plan, priced on the service version current when it was made.
 *
 * Rules:
 * - An offer keeps its service version until it expires (`valid_until`, 30 days by default), so a
 *   price change after it was given does not change it (the hotel-rate rule of the proposal).
 * - A discount above the maker's role cap (`pricing.discount_caps`, per clinic or service) waits for
 *   someone whose cap covers it; the clinic's owner has no cap. Owner's approved proposal: «منشی تا
 *   سقف خودش، بیشتر با تأیید مدیر».
 * - The patient may later choose among the offered levels in the app (owner's decision 2026-11-01:
 *   in the data now, the screen in stage 4); until a level is chosen the offer cannot start a treatment.
 * - Starting a treatment from an offer freezes its quote on the treatment (`patient_treatments.price`)
 *   and closes the offer; nothing is charged here (stage 3 links the ledger).
 * - What the clinic keeps (share, materials, profit) is shown only to those with `reports.view`.
 * Never: change an accepted offer, or price with another clinic's service or stock.
 * Side effects: audit `offer.created`, `offer.approved`, `offer.withdrawn`, `offer.accepted`.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, isIsoDate, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { balances } from '../inventory/ledger.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { policy } from '../policies/policies.js';
import { definitionSchema, installmentPlan, type Definition } from './definition.js';
import { installmentsSchema, planOf, planTerms, type Installments, type PlanTerms, type Pricing } from './pricing.js';
import { quote, QuoteError, type Choice, type Quote } from './quote.js';
import { MAX_QUANTITY } from './unitPrice.js';
import { patientCover, type TreatmentCover } from '../payments/patientCover.js';
import { preInvoice } from '../payments/invoices.js';

/** How long an offer holds its prices unless the desk sets another date (decided by the development team under the owner's go 2026-11-01; to review). */
export const OFFER_DAYS = 30;

export const OFFER_STATUSES = { open: 'باز', awaiting_approval: 'در انتظار تأیید تخفیف', accepted: 'شروع شد', withdrawn: 'پس‌گرفته', expired: 'منقضی' } as const;
export type OfferStatus = keyof typeof OFFER_STATUSES;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

const offerSchema = z
    .object({
        service_id: z.coerce.number().int().positive(),
        /** The levels the patient may choose among; every level of the service when empty. */
        levels: z.array(key).max(10).default([]),
        level: key.nullish().transform((v) => v ?? null),
        /** Which teeth the offer is for (e.g. «۱۶ و ۲۶»), when the service is per tooth (decisions/0190). */
        teeth: z.string().trim().max(80).nullish().transform((v) => v || null),
        /** Units of a per-tooth or per-arch level's price (decisions/0304); one for «کل درمان». */
        quantity: z.coerce.number().int().min(1, 'تعداد دست‌کم یک است.').max(MAX_QUANTITY).default(1),
        extras: z.array(z.object({ key, qty: z.coerce.number().int().min(1, 'تعداد دست‌کم یک است.').max(99) })).max(30).default([]),
        discount: z.coerce.number().int().min(0, 'تخفیف منفی نمی‌شود.').max(MAX_AMOUNT_RIALS).default(0),
        discount_reason: z.string().trim().max(300).nullish().transform((v) => v ?? ''),
        installments: installmentsSchema.nullish().transform((v) => v ?? null),
        valid_until: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.').nullish(),
    })
    .refine((v) => !v.discount || v.discount_reason, { path: ['discount_reason'], message: 'دلیل تخفیف را بنویسید.' })
    .refine((v) => !v.level || !v.levels.length || v.levels.includes(v.level), { path: ['level'], message: 'سطح انتخابی باید از سطح‌های پیشنهادی باشد.' })
    .refine((v) => new Set(v.extras.map((x) => x.key)).size === v.extras.length, { path: ['extras'], message: 'هر خدمت جانبی یک بار.' });

/**
 * What an offer stores beside its discount. `chosen_in_app_at` is set when the patient chose the level
 * and plan in the patient app (decisions/0188).
 */
export interface StoredChoice { levels: string[]; level: string | null; extras: Choice['extras']; installments: Installments | null; teeth?: string | null; quantity?: number; chosen_in_app_at?: string }

/** The prices frozen on a treatment that started from an offer. */
export interface TreatmentPrice extends Quote { offer_id: number; service_version_id: number; level: string | null; installments: Installments; discount_reason: string; priced_on: string }

/** The most discount this person may give on this service without approval, in percent. */
export async function discountCap(user: AuthUser, serviceId: number): Promise<number> {
    const membership = user.clinic!;
    if (membership.role === 'owner') return 100;
    const caps = await policy(membership.clinicId, 'pricing.discount_caps', { serviceId });
    return caps[membership.role as keyof typeof caps] ?? 0;
}

/** Average cost per usage unit of every stock item the catalogue names, as quote() wants it. */
async function costsFor(clinicId: number, pricing: Pricing) {
    const ids = [...new Set([...pricing.levels, ...pricing.extras].flatMap((i) => i.materials.map((m) => m.item_id)))];
    const stock = await balances(clinicId, ids);
    return (id: number) => stock.get(id)?.avg_cost ?? 0;
}

/** A quote, with a catalogue mismatch turned into a 422 on its field. */
function quoteOr422(pricing: Pricing, choice: Choice, costOf: (id: number) => number): Quote {
    try {
        return quote(pricing, choice, costOf);
    } catch (e) {
        if (e instanceof QuoteError) throw ValidationError.of(e.field, e.message);
        throw e;
    }
}

/** The service's current published version, active, or 422 on `service_id`. */
async function currentService(clinicId: number, serviceId: number) {
    const s = await db()
        .selectFrom('services as s')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 's.name', 's.is_active', 'v.id as version_id', 'v.definition'])
        .where('s.id', '=', serviceId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!s?.is_active) throw ValidationError.of('service_id', 'این خدمت فعال نیست.');
    return { id: s.id, name: s.name, versionId: s.version_id, def: definitionSchema.parse(readJson(s.definition, null)) };
}

/** An offer's input checked against the service's current catalogue, priced per offered level. */
async function checkedOffer(user: AuthUser, patientId: number, input: unknown) {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const v = parse(offerSchema, input);
    const service = await currentService(clinicId, v.service_id);
    const levelKeys = service.def.pricing.levels.map((l) => l.key);
    const offered = v.levels.length ? v.levels : levelKeys;
    if (offered.some((k) => !levelKeys.includes(k))) throw ValidationError.of('levels', 'این سطح در این خدمت نیست.');
    if (v.level && !levelKeys.includes(v.level)) throw ValidationError.of('level', 'این سطح در این خدمت نیست.');
    if (v.discount && levelKeys.length && !v.level) throw ValidationError.of('level', 'برای تخفیف، سطح قیمت را انتخاب کنید.');
    const today = localDate();
    const validUntil = v.valid_until ?? addDays(today, OFFER_DAYS);
    if (validUntil < today) throw ValidationError.of('valid_until', 'تاریخ اعتبار گذشته است.');
    const costOf = await costsFor(clinicId, service.def.pricing);
    const choice: StoredChoice = { levels: offered, level: v.level, extras: v.extras, installments: v.installments, teeth: v.teeth, quantity: v.quantity };
    // Every offered level must price with the planned extras, so the patient can pick any of them later;
    // the discount applies to the chosen level only.
    const options = (offered.length ? offered : [null]).map((level) => optionOf(service.def, choice, level, quoteOr422(service.def.pricing, { level, quantity: v.quantity, extras: v.extras, discount: level === v.level || !levelKeys.length ? v.discount : 0 }, costOf), true));
    const percent = Math.max(0, ...options.map((o) => o.quote.discount_percent));
    const cap = await discountCap(user, service.id);
    return { clinicId, v, service, choice, validUntil, options, cap, awaiting: percent > cap };
}

/**
 * Price an offer without saving it, for the form's live preview. Result: one option per offered
 * level, the maker's cap and whether the discount would wait for approval; share, materials and
 * profit zeroed unless `user` may see them. Errors: as createOffer. No side effects.
 */
export async function previewOffer(user: AuthUser, patientId: number, input: unknown) {
    const { options, cap, awaiting } = await checkedOffer(user, patientId, input);
    const seesProfit = seesClinicNumbers(user);
    return { options: options.map((o) => ({ ...o, quote: seesProfit ? o.quote : hideNumbers(o.quote) })), cap, awaiting, sees_profit: seesProfit };
}

/**
 * Make an offer for a patient. Inputs: the service, offered levels (all when empty), the chosen level
 * (optional until the patient decides), planned extras, a discount with its reason (needs a chosen
 * level), an installment plan (the level's or the service's when empty) and how long it holds.
 * Result: the offer's id and whether it waits for a discount approval. Errors: 404 another clinic's
 * patient, 422 on the field that does not fit. Side effect: audit `offer.created`.
 */
export async function createOffer(user: AuthUser, patientId: number, input: unknown): Promise<{ id: number; awaiting: boolean }> {
    const [made] = await saveOffers(user, patientId, [await checkedOffer(user, patientId, input)], false);
    return made;
}

const groupSchema = z.object({ items: z.array(z.unknown()).min(2, 'دست‌کم دو خدمت برای پیشنهاد چندخدمتی.').max(10, 'حداکثر ده خدمت در یک پیشنهاد.') });

/**
 * Make several offers together, one per service or tooth (decisions/0190): each item is an offer's
 * input as createOffer takes it. They are checked first, then saved in one transaction sharing a
 * group, so the patient sees one offer with one total. Result: each offer's id and whether it waits.
 * Errors: 422 on `items.<n>.<field>` for the item that does not fit, nothing saved. Side effect:
 * audit `offer.created` per offer.
 */
export async function createOffers(user: AuthUser, patientId: number, input: unknown): Promise<Array<{ id: number; awaiting: boolean }>> {
    const { items } = parse(groupSchema, input);
    const checked = [];
    for (const [i, item] of items.entries()) checked.push(await prefixed(`items.${i}`, () => checkedOffer(user, patientId, item)));
    return saveOffers(user, patientId, checked, true);
}

/** Runs a check, its 422 fields prefixed with the item's place in the list. */
async function prefixed<T>(at: string, check: () => Promise<T>): Promise<T> {
    try {
        return await check();
    } catch (e) {
        if (e instanceof ValidationError) throw new ValidationError(Object.fromEntries(Object.entries(e.errors).map(([k, m]) => [`${at}.${k}`, m])));
        throw e;
    }
}

/** Writes checked offers, grouped under the first one's id when `grouped`, and audits each. */
async function saveOffers(user: AuthUser, patientId: number, list: Array<Awaited<ReturnType<typeof checkedOffer>>>, grouped: boolean): Promise<Array<{ id: number; awaiting: boolean }>> {
    return transaction(async (tx) => {
        const made: Array<{ id: number; awaiting: boolean }> = [];
        for (const { clinicId, v, service, choice, validUntil, awaiting } of list) {
            const r = await tx
                .insertInto('treatment_offers')
                .values({ clinic_id: clinicId, patient_id: patientId, group_id: grouped ? made[0]?.id ?? null : null, service_id: service.id, service_version_id: service.versionId, choice: toJson(choice), discount: v.discount, discount_reason: v.discount_reason || null, status: awaiting ? 'awaiting_approval' : 'open', valid_until: validUntil, created_by: user.id })
                .executeTakeFirstOrThrow();
            const id = Number(r.insertId);
            if (grouped && !made.length) await tx.updateTable('treatment_offers').set({ group_id: id }).where('id', '=', id).execute();
            made.push({ id, awaiting });
            if (!awaiting) await quoteInvoice(tx, { id, clinic_id: clinicId, patient_id: patientId, service_version_id: service.versionId, choice: toJson(choice), discount: v.discount }, service.name, user.id);
            await audit('offer.created', { type: 'patient', id: patientId }, { offer: id, service: service.id, level: v.level, discount: v.discount, awaiting, group: grouped ? made[0].id : null }, tx);
        }
        return made;
    });
}

/**
 * The pre-invoice of an offer that is open to the patient (owner's decision 2026-11-08, decisions/0262): its own
 * number series, the level's total after the discount, never in the accounting export. In the caller's
 * transaction; an offer gets one. An offer that still leaves the patient several levels to choose from has no
 * single price, so it gets none (decided by the development team under the owner's go 2026-11-08; to review).
 */
async function quoteInvoice(tx: Tx, o: { id: number; clinic_id: number; patient_id: number; service_version_id: number; choice: string; discount: number }, serviceName: string, userId: number): Promise<void> {
    const { def, choice, quote: q } = await pricedOffer(o.clinic_id, o);
    if (choice.level === null && def.pricing.levels.length > 0) return;
    const total = q(choice.level).total;
    if (total > 0) await preInvoice(tx, { clinicId: o.clinic_id, patientId: o.patient_id, kind: 'offer', sourceId: o.id, amount: total, title: `پیشنهاد درمان: ${serviceName}`, createdBy: userId });
}

/** One offer of this clinic, its row locked when read inside a transaction. Errors: 404. */
export async function offerOf(clinicId: number, id: number, tx?: Tx) {
    const base = (tx ?? db()).selectFrom('treatment_offers').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId);
    const o = await (tx ? base.forUpdate() : base).executeTakeFirst();
    if (!o) throw new HttpError(404);
    return o;
}

/** The offer's definition and the quote of its chosen level (also for the patient app's choice, offerChoice.ts). */
export async function pricedOffer(clinicId: number, o: { service_version_id: number; choice: string; discount: number }) {
    const v = await db().selectFrom('service_versions').select('definition').where('id', '=', o.service_version_id).executeTakeFirstOrThrow();
    const def = definitionSchema.parse(readJson(v.definition, null));
    const choice = readJson<StoredChoice>(o.choice, { levels: [], level: null, extras: [], installments: null });
    const costOf = await costsFor(clinicId, def.pricing);
    return { def, choice, costOf, quote: (level: string | null, discount = Number(o.discount)) => quoteOr422(def.pricing, { level, quantity: choice.quantity ?? 1, extras: choice.extras, discount }, costOf) };
}

/**
 * What the patient was quoted for the chosen level, after the discount, in rials: for reports of
 * offers that never became treatments (decisions/0138). No side effects.
 */
export async function offerTotal(clinicId: number, o: { service_version_id: number; choice: string; discount: number }): Promise<number> {
    const { choice, quote: q } = await pricedOffer(clinicId, o);
    return q(choice.level).total;
}

/**
 * Approve the discount of an offer that waits for it. Errors: 404, 422 on `discount` when the offer
 * does not wait or the discount is above this person's own cap too. Side effect: audit `offer.approved`.
 */
export async function approveOffer(user: AuthUser, offerId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const o = await offerOf(clinicId, offerId);
    if (o.status !== 'awaiting_approval') throw ValidationError.of('discount', 'این پیشنهاد منتظر تأیید نیست.');
    const { choice, quote: q } = await pricedOffer(clinicId, o);
    const percent = q(choice.level).discount_percent;
    if (percent > (await discountCap(user, o.service_id))) throw ValidationError.of('discount', 'این تخفیف از سقف شما هم بیشتر است.');
    const service = await db().selectFrom('services').select('name').where('id', '=', o.service_id).executeTakeFirstOrThrow();
    await transaction(async (tx) => {
        const r = await tx.updateTable('treatment_offers').set({ status: 'open', approved_by: user.id, approved_at: new Date() }).where('id', '=', o.id).where('status', '=', 'awaiting_approval').executeTakeFirst();
        if (!Number(r.numUpdatedRows)) return;
        await quoteInvoice(tx, o, service.name, user.id);
        await audit('offer.approved', { type: 'patient', id: o.patient_id }, { offer: o.id, discount: Number(o.discount), percent }, tx);
    });
}

/** Withdraw an offer that has not started a treatment. Errors: 404, 422. Side effect: audit `offer.withdrawn`. */
export async function withdrawOffer(user: AuthUser, offerId: number): Promise<void> {
    const o = await offerOf(user.clinic!.clinicId, offerId);
    if (!['open', 'awaiting_approval'].includes(o.status)) throw ValidationError.of('offer', 'این پیشنهاد دیگر باز نیست.');
    await db().updateTable('treatment_offers').set({ status: 'withdrawn' }).where('id', '=', o.id).execute();
    await audit('offer.withdrawn', { type: 'patient', id: o.patient_id }, { offer: o.id });
}

/** An offer as the record shows it; `profit` fields only for those allowed to see them. */
export interface OfferView {
    id: number;
    service: { id: number; name: string };
    status: OfferStatus;
    status_label: string;
    valid_until: string;
    level: string | null;
    discount: number;
    discount_reason: string | null;
    created_by: string | null;
    approved_by: string | null;
    /** When the patient chose the level and plan in the app (decisions/0188); null when the desk did. */
    chosen_in_app_at: string | null;
    /** The offers made together share this (decisions/0190); null for an offer made alone. */
    group_id: number | null;
    teeth: string | null;
    /** Units of a per-tooth or per-arch price (decisions/0304); one otherwise. */
    quantity: number;
    /** One priced option per offered level (or the base price), the chosen one marked, with the patient's insurer's part (decisions/0213). */
    options: Array<{ level: string | null; label: string; patient_label: string; chosen: boolean; quote: Quote; plan: ReturnType<typeof installmentPlan>; terms: PlanTerms; cover: TreatmentCover | null }>;
}

/**
 * The patient's offers, newest first, each with a quote per offered level. Share, materials and
 * profit are zeroed unless `user` may see the clinic's numbers (reports.view). No side effects.
 */
export async function patientOffers(user: AuthUser, patientId: number): Promise<OfferView[]> {
    const clinicId = user.clinic!.clinicId;
    const rows = await db()
        .selectFrom('treatment_offers as o')
        .innerJoin('services as s', 's.id', 'o.service_id')
        .leftJoin('users as c', 'c.id', 'o.created_by')
        .leftJoin('users as a', 'a.id', 'o.approved_by')
        .select(['o.id', 'o.group_id', 'o.service_id', 'o.service_version_id', 'o.choice', 'o.discount', 'o.discount_reason', 'o.status', 'o.valid_until', 's.name as service', 'c.name as created_by', 'a.name as approved_by'])
        .where('o.clinic_id', '=', clinicId)
        .where('o.patient_id', '=', patientId)
        .orderBy('o.id', 'desc')
        .limit(20)
        .execute();
    const today = localDate();
    const seesProfit = seesClinicNumbers(user);
    return Promise.all(
        rows.map(async (r) => {
            const { def, choice, quote: q } = await pricedOffer(clinicId, r);
            const levels = choice.levels.length ? choice.levels : [null];
            const status: OfferStatus = ['open', 'awaiting_approval'].includes(r.status) && r.valid_until < today ? 'expired' : (r.status as OfferStatus);
            return {
                id: r.id,
                service: { id: r.service_id, name: r.service },
                status,
                status_label: OFFER_STATUSES[status],
                valid_until: r.valid_until,
                level: choice.level,
                discount: Number(r.discount),
                discount_reason: r.discount_reason,
                created_by: r.created_by,
                approved_by: r.approved_by,
                chosen_in_app_at: choice.chosen_in_app_at ?? null,
                group_id: r.group_id,
                teeth: choice.teeth ?? null,
                quantity: choice.quantity ?? 1,
                options: await Promise.all(
                    levels.map(async (level) => {
                        const option = optionOf(def, choice, level, q(level, level === choice.level ? Number(r.discount) : 0), seesProfit);
                        // How the patient's insurance would cover it if it started today; frozen only at start.
                        return { ...option, cover: await patientCover(db(), clinicId, patientId, r.service_id, option.quote.total, level, null, { quantity: choice.quantity ?? 1 }) };
                    }),
                ),
            };
        }),
    );
}

/** Whether this person sees what the clinic keeps: the owner, or whoever reads the reports. */
const seesClinicNumbers = (user: AuthUser) => user.clinic!.role === 'owner' || user.can('reports.view');

/** A quote without what the clinic keeps, for those who may not see it. */
const hideNumbers = (q: Quote): Quote => ({ ...q, doctor_share: 0, materials: 0, profit_before_discount: 0, profit: 0 });

function optionOf(def: Definition, choice: StoredChoice, level: string | null, q: Quote, seesProfit: boolean) {
    const item = def.pricing.levels.find((l) => l.key === level);
    const hidden = seesProfit ? q : hideNumbers(q);
    return {
        level,
        label: item?.label ?? 'قیمت درمان',
        patient_label: item?.patient_label || item?.label || '',
        chosen: level === choice.level,
        quote: hidden,
        plan: installmentPlan(q.total, choice.installments ?? planOf(item, def.installments)),
        /** What «شروع درمان» starts the patient's installment form from (decisions/0133). */
        terms: planTerms(choice.installments ?? planOf(item, def.installments)),
    };
}

/**
 * Inside startTreatment's transaction, after the treatment row is written: the offer it starts from,
 * checked (this patient and service, open, not expired, a level chosen when the service has levels),
 * closed as accepted with the treatment's id, and the prices to freeze on the treatment. Errors: 422 on `offer_id`.
 * Side effect: audit `offer.accepted` (by the caller's transaction).
 */
export async function acceptOffer(tx: Tx, t: { clinicId: number; patientId: number; serviceId: number; treatmentId: number }, offerId: number): Promise<TreatmentPrice> {
    const { clinicId, patientId, serviceId, treatmentId } = t;
    const o = await offerOf(clinicId, offerId, tx);
    const today = localDate();
    if (o.patient_id !== patientId || o.service_id !== serviceId) throw ValidationError.of('offer_id', 'این پیشنهاد برای این بیمار و این خدمت نیست.');
    if (o.status === 'awaiting_approval') throw ValidationError.of('offer_id', 'تخفیف این پیشنهاد هنوز تأیید نشده است.');
    if (o.status !== 'open' || o.valid_until < today) throw ValidationError.of('offer_id', 'این پیشنهاد دیگر معتبر نیست.');
    const { def, choice, quote: q } = await pricedOffer(clinicId, o);
    if (def.pricing.levels.length && !choice.level) throw ValidationError.of('offer_id', 'سطح قیمت این پیشنهاد هنوز انتخاب نشده است.');
    const priced = q(choice.level);
    const item = def.pricing.levels.find((l) => l.key === choice.level);
    await tx.updateTable('treatment_offers').set({ status: 'accepted', treatment_id: treatmentId }).where('id', '=', o.id).execute();
    await audit('offer.accepted', { type: 'patient', id: patientId }, { offer: o.id, total: priced.total }, tx);
    return { ...priced, offer_id: o.id, service_version_id: o.service_version_id, level: choice.level, installments: choice.installments ?? planOf(item, def.installments), discount_reason: o.discount_reason ?? '', priced_on: today };
}

/**
 * The service version an offer was priced with, which a treatment started from it pins, the level it
 * chose (whose answers fill the service's form, decisions/0186) and its teeth (decisions/0190).
 * Errors: 422 on `offer_id`.
 */
export async function offerVersion(clinicId: number, patientId: number, offerId: number): Promise<{ versionId: number; level: string | null; teeth: string | null; quantity: number }> {
    const o = await db().selectFrom('treatment_offers').select(['service_version_id', 'patient_id', 'choice']).where('id', '=', offerId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!o || o.patient_id !== patientId) throw ValidationError.of('offer_id', 'این پیشنهاد برای این بیمار نیست.');
    const choice = readJson<StoredChoice>(o.choice, { levels: [], level: null, extras: [], installments: null });
    return { versionId: o.service_version_id, level: choice.level, teeth: choice.teeth ?? null, quantity: choice.quantity ?? 1 };
}
