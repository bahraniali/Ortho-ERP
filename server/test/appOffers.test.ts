import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { createOffer, patientOffers, withdrawOffer } from '../src/domain/services/offers.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { signAppToken } from '../src/http/appApi.js';
import { World } from './world.js';

/** The patient picks an offer's level and plan in the app (pricing stage 4, decisions/0188). */
describe('treatment offers in the patient app', () => {
    let w: World;
    let serviceId: number;
    const levels = [
        { key: 'metal', label: 'فلزی', patient_label: 'براکت فلزی', patient_note: 'محکم و اقتصادی', amount: 300_000_000, installments: { prepay_percent: 20, count: 4, spacing_days: 30 } },
        { key: 'ceramic', label: 'سرامیکی', amount: 400_000_000 },
    ];
    const app = (account: number) => {
        const auth = `Bearer ${signAppToken({ clinic_id: w.clinicId, account_id: account, mobile: '09351234567' }, 'test-lab-secret')}`;
        return {
            get: (url: string) => request(w.app).get(`/api/app/v1${url}`).set('Authorization', auth),
            post: (url: string, data: object = {}) => request(w.app).post(`/api/app/v1${url}`).set('Authorization', auth).send(data),
        };
    };
    const patientWithApp = async (account: number) => {
        const p = await w.patient(w.clinicId, 'سپیده');
        await db().updateTable('patients').set({ app_account_id: account }).where('id', '=', p).execute();
        return p;
    };

    beforeAll(async () => {
        w = await World.build();
        serviceId = await w.serviceId('ortho_fixed');
        const owner = await w.user(w.owner);
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, levels, default_level: 'metal' }, installments: { prepay_percent: 0, count: 0, spacing_days: 30 } })).toEqual({});
        await publishService(owner, serviceId);
    });

    it('lists open offers in the patient\'s words, with each level\'s plans, never the clinic\'s numbers', async () => {
        const owner = await w.user(w.owner);
        const p = await patientWithApp(701);
        const { id } = await createOffer(owner, p, { service_id: serviceId, level: 'metal', discount: 10_000_000, discount_reason: 'همکار' });
        const gone = await createOffer(owner, p, { service_id: serviceId });
        await withdrawOffer(owner, gone.id);
        const res = await app(701).get('/offers');
        expect(res.status).toBe(200);
        expect(res.body.offers.map((o: { id: number }) => o.id)).toEqual([id]);
        const [offer] = res.body.offers;
        // A discount is given for one level, so only that level is offered; the patient picks the plan.
        expect(offer.chosen).toEqual({ level: 'metal', plan: 'installments' });
        expect(offer.options.map((o: { label: string; total: number }) => [o.label, o.total])).toEqual([['براکت فلزی', 290_000_000]]);
        expect(offer.options[0].description).toBe('محکم و اقتصادی');
        expect(offer.options[0].plans.map((x: { key: string }) => x.key)).toEqual(['installments', 'single']);
        expect(offer.options[0].plans[0].payments).toHaveLength(5);
        const open = (await app(701).get('/offers')).body.offers;
        expect(open).toHaveLength(1);
        const plain = await createOffer(owner, p, { service_id: serviceId });
        const both = (await app(701).get('/offers')).body.offers.find((o: { id: number }) => o.id === plain.id);
        expect(both.options.map((o: { label: string }) => o.label)).toEqual(['براکت فلزی', 'سرامیکی']);
        expect(both.options[1].plans.map((x: { key: string }) => x.key)).toEqual(['single']);
        expect(JSON.stringify(res.body)).not.toMatch(/profit|doctor_share|materials/);
    });

    it('records the choice, tells the desk, and the treatment starts on it', async () => {
        const owner = await w.user(w.owner);
        const p = await patientWithApp(702);
        const { id } = await createOffer(owner, p, { service_id: serviceId });
        expect((await app(702).post(`/offers/${id}/choose`, { level: 'gold', plan: 'single' })).status).toBe(422);
        expect((await app(702).post(`/offers/${id}/choose`, { level: 'ceramic', plan: 'installments' })).status).toBe(422);
        const chosen = await app(702).post(`/offers/${id}/choose`, { level: 'metal', plan: 'single' });
        expect(chosen.status).toBe(200);
        expect(chosen.body.offers[0].chosen).toEqual({ level: 'metal', plan: 'single' });

        const desk = (await patientOffers(owner, p))[0];
        expect(desk.level).toBe('metal');
        expect(desk.chosen_in_app_at).not.toBeNull();
        expect(await db().selectFrom('notifications').select('id').where('event', '=', 'offer.chosen_in_app').execute()).not.toHaveLength(0);

        const t = await startTreatment(owner, p, { service_id: serviceId, clinician_id: w.clinicianStaffId, offer_id: id, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const row = await db().selectFrom('patient_treatments').select('price').where('id', '=', t).executeTakeFirstOrThrow();
        expect(readJson<{ total: number; installments: { count: number } }>(row.price, null as never)).toMatchObject({ total: 300_000_000, installments: { count: 0 } });
        // Started: the offer leaves the app and can no longer be chosen.
        expect((await app(702).get('/offers')).body.offers).toEqual([]);
        expect((await app(702).post(`/offers/${id}/choose`, { level: 'metal', plan: 'installments' })).status).toBe(422);
    });

    it('never shows or changes another patient\'s offer', async () => {
        const owner = await w.user(w.owner);
        const p = await patientWithApp(703);
        await patientWithApp(704);
        const { id } = await createOffer(owner, p, { service_id: serviceId });
        expect((await app(704).get('/offers')).body.offers).toEqual([]);
        expect((await app(704).post(`/offers/${id}/choose`, { level: 'metal', plan: 'single' })).status).toBe(404);
    });
});
