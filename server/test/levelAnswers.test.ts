import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { mouthState, sessionDefaults } from '../src/domain/clinical/defaults.js';
import { createOffer } from '../src/domain/services/offers.js';
import { levelFor, pricingSchema } from '../src/domain/services/pricing.js';
import { publishService, saveServiceDraft, serviceDetail, startableServices, startTreatment } from '../src/domain/services/store.js';
import { pricedTreatment } from '../src/domain/services/treatmentPrice.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «نوع براکت» answered by the price level (decisions/0186): asked once, picks the level, seeds the bonding. */
describe('a level answers the service\'s form', () => {
    let w: World;
    let serviceId: number;
    const levels = [
        { key: 'metal', label: 'فلزی', amount: 300_000_000, answers: { bracket: 'metal' } },
        { key: 'ceramic', label: 'سرامیکی', amount: 400_000_000, answers: { bracket: 'ceramic' } },
    ];

    beforeAll(async () => {
        w = await World.build();
        serviceId = await w.serviceId('ortho_fixed');
    });

    it('picks the first level whose answers the form gives, else the default level', () => {
        const p = pricingSchema.parse({ base: 0, levels, default_level: 'metal' });
        expect(levelFor(p, { bracket: 'ceramic' })?.key).toBe('ceramic');
        expect(levelFor(p, { bracket: 'self_ligating' })?.key).toBe('metal');
        expect(levelFor(pricingSchema.parse({ base: 5 }), {})).toBeUndefined();
    });

    it('refuses an answer the form does not offer, then publishes the levels', async () => {
        const owner = await w.user(w.owner);
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        const bad = await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, levels: [{ ...levels[0], answers: { bracket: 'gold' } }] } });
        expect(bad).toHaveProperty(['pricing.levels.0.answers']);
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, levels, default_level: 'metal' } })).toEqual({});
        await publishService(owner, serviceId);
    });

    it('prices a treatment started without an offer at the level its answer picks', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient();
        const plan = { down_percent: null, split: 'count', count: 4, every_months: 1, first_due_on: localDate() };
        const t = await startTreatment(owner, p, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'ceramic' }, plan });
        const row = await db().selectFrom('payment_plans').select(['title', 'total']).where('treatment_id', '=', t).executeTakeFirstOrThrow();
        expect(row.title).toBe('ارتودنسی ثابت، سرامیکی');
        expect(Number(row.total)).toBe(400_000_000);
        expect((await pricedTreatment(db(), w.clinicId, t))?.level?.key).toBe('ceramic');
    });

    it('starts the plan from the terms of the level the answers pick, not the default level\'s (decisions/0295)', async () => {
        const owner = await w.user(w.owner);
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        const own = { prepay_percent: 0, count: 6, spacing_days: 60 };
        const withTerms = def.pricing.levels.map((l: { key: string }) => (l.key === 'ceramic' ? { ...l, installments: own } : l));
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, levels: withTerms } })).toEqual({});
        await publishService(owner, serviceId);
        const listed = (await startableServices(w.clinicId)).find((s) => s.id === serviceId)!;
        expect(listed.pricing.levels.find((l) => l.key === 'ceramic')?.terms).toMatchObject({ count: 6, every_months: 2, down_percent: null });
        expect(listed.pricing.levels.find((l) => l.key === 'metal')?.terms).toEqual(listed.terms);
        // The desk sent only the first due day: the rest comes from the ceramic level, as the form shows it.
        const p = await w.patient();
        const t = await startTreatment(owner, p, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'ceramic' }, plan: { first_due_on: localDate() } });
        const plan = await db().selectFrom('payment_plans').select('id').where('treatment_id', '=', t).executeTakeFirstOrThrow();
        const rows = await db().selectFrom('plan_installments').select('due_on').where('plan_id', '=', plan.id).orderBy('seq').execute();
        expect(rows).toHaveLength(6);
    });

    it('does not ask an offer\'s answered question again, and the bonding starts with it', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient();
        const { id } = await createOffer(owner, p, { service_id: serviceId, level: 'ceramic', discount: 0 });
        const t = await startTreatment(owner, p, { service_id: serviceId, clinician_id: w.clinicianStaffId, offer_id: id, form: { jaw: 'both', bracket: 'metal' } });
        const stored = await db().selectFrom('patient_treatments').select('form_data').where('id', '=', t).executeTakeFirstOrThrow();
        expect(readJson<Record<string, unknown>>(stored.form_data, {}).bracket).toBe('ceramic');
        const defaults = await sessionDefaults(w.clinicId, null, await mouthState(w.clinicId, p, t));
        expect(defaults.bond?.bracket).toBe('ceramic');
    });
});
