import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { onContractSigned } from '../src/domain/payments/contractCharge.js';
import { readJson } from '../src/db/json.js';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { recordMoves } from '../src/domain/inventory/ledger.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { approveOffer, createOffer, patientOffers, previewOffer, withdrawOffer, type TreatmentPrice } from '../src/domain/services/offers.js';
import { planTerms, pricingSchema } from '../src/domain/services/pricing.js';
import { quote } from '../src/domain/services/quote.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

const rejection = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
const fieldOf = async (p: Promise<unknown>) => {
    const e = await rejection(p);
    expect(e).toBeInstanceOf(ValidationError);
    return Object.keys((e as ValidationError).errors)[0];
};

/** The catalogue the tests price with: two levels, a re-bond included twice, a mini-screw with stock. */
const catalogue = (screw: number) => ({
    levels: [
        { key: 'metal', label: 'فلزی', amount: 300_000_000, included: { rebond: 2 }, doctor_share: { percent: 30, fixed: 0 } },
        { key: 'ceramic', label: 'سرامیکی', amount: 400_000_000, patient_label: 'هم‌رنگ دندان', included: { rebond: 2 }, doctor_share: { percent: 30, fixed: 0 } },
    ],
    default_level: 'metal',
    extras: [
        { key: 'rebond', label: 'چسباندن دوباره', amount: 5_000_000, doctor_share: { percent: 0, fixed: 1_000_000 } },
        { key: 'tad', label: 'مینی‌اسکرو', amount: 30_000_000, materials: [{ item_id: screw, qty: 1 }], doctor_share: { percent: 50, fixed: 0 } },
    ],
});

describe('quote', () => {
    const pricing = pricingSchema.parse({ base: 0, ...catalogue(7) });
    it('charges only uses beyond what the level includes, and shows what a discount costs the clinic', () => {
        const q = quote(pricing, { level: 'metal', extras: [{ key: 'rebond', qty: 3 }, { key: 'tad', qty: 1 }], discount: 30_000_000 }, () => 2_000_000);
        expect(q.lines.map((l) => [l.key, l.included, l.amount])).toEqual([['metal', 0, 300_000_000], ['rebond', 2, 5_000_000], ['tad', 0, 30_000_000]]);
        expect(q.subtotal).toBe(335_000_000);
        expect(q.total).toBe(305_000_000);
        expect(q.discount_percent).toBe(8.96);
        // 30% of the level, 1M per re-bond (included ones too, the doctor still does them), half the screw.
        expect(q.doctor_share).toBe(90_000_000 + 3_000_000 + 15_000_000);
        expect(q.materials).toBe(2_000_000);
        expect(q.profit_before_discount).toBe(335_000_000 - 108_000_000 - 2_000_000);
        expect(q.profit).toBe(q.profit_before_discount - 30_000_000);
    });
    it('refuses an unknown level or extra, a missing level and a discount above the price', () => {
        expect(() => quote(pricing, { level: 'gold', extras: [], discount: 0 }, () => 0)).toThrow(/سطح/);
        expect(() => quote(pricing, { level: null, extras: [], discount: 0 }, () => 0)).toThrow(/سطح/);
        expect(() => quote(pricing, { level: 'metal', extras: [{ key: 'x', qty: 1 }], discount: 0 }, () => 0)).toThrow(/جانبی/);
        expect(() => quote(pricing, { level: 'metal', extras: [], discount: 300_000_001 }, () => 0)).toThrow(/تخفیف/);
    });
});

describe('treatment offers', () => {
    let w: World;
    let serviceId: number;
    let patient: number;
    const form = { jaw: 'both', bracket: 'metal', months: '18' };

    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        serviceId = await w.serviceId('ortho_fixed');
        const screw = await saveItem(owner, null, { name: 'مینی‌اسکرو', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 5 });
        const [place] = await clinicLocations(w.clinicId);
        await recordMoves(db(), w.clinicId, w.owner.id, [{ item_id: screw, location_id: place.id, qty: 10, kind: 'purchase', unit_cost: 2_000_000, ref_type: 'test', ref_id: null }]);
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, ...catalogue(screw) } })).toEqual({});
        await publishService(owner, serviceId);
        patient = await w.patient();
    });

    it('prices every offered level live, the discount on the chosen one, without saving anything', async () => {
        const reception = await w.user(w.reception);
        const p = await previewOffer(reception, patient, { service_id: serviceId, level: 'ceramic', extras: [{ key: 'tad', qty: 1 }], discount: 10_000_000, discount_reason: 'آشنا' });
        expect(p.options.map((o) => [o.level, o.chosen, o.quote.total])).toEqual([['metal', false, 330_000_000], ['ceramic', true, 420_000_000]]);
        expect(p).toMatchObject({ cap: 5, awaiting: false, sees_profit: false });
        // Reception does not read the reports, so what the clinic keeps stays hidden.
        expect(p.options[1].quote).toMatchObject({ doctor_share: 0, materials: 0, profit: 0 });
        expect(await db().selectFrom('treatment_offers').select('id').execute()).toEqual([]);
    });

    it('holds a discount above the role cap for approval by someone whose cap covers it', async () => {
        const reception = await w.user(w.reception);
        const input = { service_id: serviceId, level: 'metal', discount: 30_000_000, discount_reason: 'همکار' };
        const { id, awaiting } = await createOffer(reception, patient, input);
        expect(awaiting).toBe(true);
        expect(await fieldOf(startTreatment(await w.user(w.owner), patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, offer_id: id }))).toBe('offer_id');
        // 30M of 300M is 10%: with finance capped at 5% it may not approve, the owner may.
        await setPolicy(w.clinicId, 'clinic', 0, 'pricing.discount_caps', { clinician: 10, reception: 5, finance: 5, assistant: 0 }, w.owner.id);
        expect(await fieldOf(approveOffer(await w.user(w.finance), id))).toBe('discount');
        await approveOffer(await w.user(w.owner), id);
        const [view] = await patientOffers(await w.user(w.owner), patient);
        expect(view).toMatchObject({ id, status: 'open', approved_by: expect.any(String) });
        expect(view.options.find((o) => o.chosen)?.quote).toMatchObject({ total: 270_000_000, doctor_share: 90_000_000, profit_before_discount: 210_000_000, profit: 180_000_000 });
        await withdrawOffer(await w.user(w.owner), id);
    });

    it('needs a reason for a discount, a chosen level for a discount, and offered levels from the service', async () => {
        const owner = await w.user(w.owner);
        expect(await fieldOf(createOffer(owner, patient, { service_id: serviceId, level: 'metal', discount: 1 }))).toBe('discount_reason');
        expect(await fieldOf(createOffer(owner, patient, { service_id: serviceId, discount: 1, discount_reason: 'x' }))).toBe('level');
        expect(await fieldOf(createOffer(owner, patient, { service_id: serviceId, levels: ['gold'] }))).toBe('levels');
        expect(await fieldOf(createOffer(owner, patient, { service_id: serviceId, level: 'ceramic', levels: ['metal'] }))).toBe('level');
    });

    it('starts a treatment that keeps the offer’s prices and version after the catalogue changes', async () => {
        const owner = await w.user(w.owner);
        const { id } = await createOffer(owner, patient, { service_id: serviceId, level: 'ceramic', extras: [{ key: 'rebond', qty: 3 }] });
        const offeredVersion = (await db().selectFrom('treatment_offers').select('service_version_id').where('id', '=', id).executeTakeFirstOrThrow()).service_version_id;
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, levels: def.pricing.levels.map((l) => ({ ...l, amount: l.amount * 2 })) } });
        await publishService(owner, serviceId);

        const treatmentId = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, offer_id: id });
        const t = await db().selectFrom('patient_treatments').select(['offer_id', 'price', 'service_version_id']).where('id', '=', treatmentId).executeTakeFirstOrThrow();
        const price = readJson<TreatmentPrice>(t.price, null as never);
        expect(t).toMatchObject({ offer_id: id, service_version_id: offeredVersion });
        expect(price).toMatchObject({ level: 'ceramic', subtotal: 405_000_000, total: 405_000_000, priced_on: localDate() });
        const offer = await db().selectFrom('treatment_offers').select(['status', 'treatment_id']).where('id', '=', id).executeTakeFirstOrThrow();
        expect(offer).toEqual({ status: 'accepted', treatment_id: treatmentId });
        expect(await fieldOf(withdrawOffer(owner, id))).toBe('offer');
    });

    it('refuses an expired offer, an offer without a chosen level and another clinic’s offer', async () => {
        const owner = await w.user(w.owner);
        const other = await w.patient(w.clinicId, 'سارا');
        const open = await createOffer(owner, other, { service_id: serviceId });
        expect(await fieldOf(startTreatment(owner, other, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, offer_id: open.id }))).toBe('offer_id');
        const late = await createOffer(owner, other, { service_id: serviceId, level: 'metal' });
        await db().updateTable('treatment_offers').set({ valid_until: addDays(localDate(), -1) }).where('id', '=', late.id).execute();
        expect((await patientOffers(owner, other)).find((o) => o.id === late.id)?.status).toBe('expired');
        expect(await fieldOf(startTreatment(owner, other, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, offer_id: late.id }))).toBe('offer_id');
        const stranger = await w.user(w.otherOwner, w.otherClinicId);
        expect(await rejection(withdrawOffer(stranger, open.id))).toMatchObject({ status: 404 });
        expect(await rejection(createOffer(stranger, other, { service_id: serviceId }))).toMatchObject({ status: 404 });
    });

    it('shows offers on the record and saves one from it; the assistant may not make one', async () => {
        const http = await w.as(w.reception);
        const res = await http.post(`/patients/${patient}/offers`, { service_id: serviceId, level: 'metal', extras: [{ key: 'tad', qty: 2 }] });
        expect([302, 303], JSON.stringify(res.body)).toContain(res.status);
        const page = await http.page(`/patients/${patient}`).expect(200);
        expect(page.body.props.offers[0]).toMatchObject({ status: 'open', options: expect.arrayContaining([expect.objectContaining({ level: 'metal', chosen: true })]) });
        expect(page.body.props.services.find((s: { id: number }) => s.id === serviceId).pricing.levels.map((l: { key: string }) => l.key)).toEqual(['metal', 'ceramic']);
        const preview = await http.post(`/patients/${patient}/offers/preview`, { service_id: serviceId, level: 'metal' }).expect(200);
        expect(preview.body.options).toHaveLength(2);
        await (await w.as(w.assistant)).post(`/patients/${patient}/offers`, { service_id: serviceId }).expect(403);
    });

    it('records the installment plan when the treatment starts, at the offer’s price, owed once the contract is signed', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient(w.clinicId, 'نگار');
        const { id } = await createOffer(owner, p, { service_id: serviceId, level: 'metal', discount: 20_000_000, discount_reason: 'همکار' });
        const plan = { down_percent: 30, split: 'count', count: 5, every_months: 1, first_due_on: localDate() };
        const treatmentId = await startTreatment(owner, p, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, offer_id: id, plan });
        const rows = await db().selectFrom('payment_plans').select(['id', 'title', 'total', 'treatment_id', 'status']).where('patient_id', '=', p).execute();
        // The charge waits for the contract (decisions/0171, contractCharge.test.ts).
        expect(rows).toEqual([expect.objectContaining({ title: 'ارتودنسی ثابت، فلزی', treatment_id: treatmentId, status: 'awaiting_contract' })]);
        expect(Number(rows[0].total)).toBe(580_000_000);
        const installments = await db().selectFrom('plan_installments').select(['seq', 'amount', 'due_on']).where('plan_id', '=', rows[0].id).orderBy('seq').execute();
        expect(installments).toHaveLength(6);
        expect(installments[0]).toMatchObject({ amount: 174_000_000, due_on: localDate() });
        expect(installments.reduce((n, i) => n + Number(i.amount), 0)).toBe(580_000_000);
        await transaction((tx) => onContractSigned(tx, w.clinicId, treatmentId, w.owner.id));
        const charge = await db().selectFrom('patient_ledger').select(['kind', 'amount']).where('patient_id', '=', p).where('ref', '=', `plan:${rows[0].id}`).executeTakeFirstOrThrow();
        expect(charge).toMatchObject({ kind: 'charge' });
        expect(Number(charge.amount)).toBe(580_000_000);
    });

    it('refuses a plan that does not fit, under its own field, and starts nothing; without a plan none is made', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient(w.clinicId, 'رها');
        const bad = { down_percent: null, split: 'count', count: 0, every_months: 1, first_due_on: localDate() };
        expect(await fieldOf(startTreatment(owner, p, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, plan: bad }))).toBe('plan.count');
        expect(await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', p).execute()).toEqual([]);
        await startTreatment(owner, p, { service_id: serviceId, clinician_id: w.clinicianStaffId, form });
        expect(await db().selectFrom('payment_plans').select('id').where('patient_id', '=', p).execute()).toEqual([]);
    });

    it('starts the plan form from the level’s or the service’s terms', () => {
        expect(planTerms({ prepay_percent: 30, count: 10, spacing_days: 30 })).toEqual({ down_percent: 30, down_payment: 0, split: 'count', count: 10, every_months: 1 });
        expect(planTerms({ prepay_percent: 100, count: 0, spacing_days: 30 })).toMatchObject({ down_percent: null, count: 1 });
        expect(planTerms({ prepay_percent: 0, count: 6, spacing_days: 60 })).toMatchObject({ down_percent: null, count: 6, every_months: 2 });
    });
});
