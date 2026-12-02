import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { convertLead, createLead, setLeadStatus } from '../src/domain/crm/leads.js';
import { leadFunnel } from '../src/domain/reports/funnel.js';
import { createOffer, withdrawOffer } from '../src/domain/services/offers.js';
import { publishService, saveServiceDraft, serviceDetail, startableServices, startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «از متقاضی تا درمان»: enquiries by source and what was quoted but never started (decisions/0138). */
describe('lead funnel', () => {
    let w: World;
    const today = localDate();

    beforeAll(async () => {
        w = await World.build();
    });

    it('counts the window’s enquiries by source and prices the offers that ended without a treatment', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const serviceId = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, base: 250_000_000 } });
        await publishService(owner, serviceId);
        const service = (await startableServices(w.clinicId)).find((s) => s.id === serviceId)!;
        const level = service.pricing.levels.find((l) => l.key === service.pricing.default_level) ?? null;
        const quoted = level ? level.amount : service.price;
        const offerInput = { service_id: service.id, ...(level ? { level: level.key } : {}) };

        const insta = await createLead(desk, { name: 'اینستا یک', mobile: '09126660001', source: 'instagram' });
        const won = await createLead(desk, { name: 'اینستا دو', mobile: '09126660002', source: 'instagram' });
        const lost = await createLead(desk, { name: 'تلفنی', mobile: '09126660003', source: 'phone' });
        // «مشاوره شد» comes from a consultation visit done (decisions/0303); recorded directly here.
        await db().updateTable('leads').set({ status: 'consulted', consulted_at: new Date() }).where('id', '=', insta).execute();
        const wonPatient = await convertLead(desk, won, {});
        await startTreatment(owner, wonPatient, { service_id: service.id, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const lostPatient = await convertLead(desk, lost, {});
        const offer = await createOffer(owner, lostPatient, offerInput);
        await setLeadStatus(desk, lost, { status: 'lost', reason: 'price' });
        // Withdrawn for someone who later started: not lost money.
        const other = await createOffer(owner, wonPatient, offerInput);
        await withdrawOffer(owner, other.id);
        // Older than the window: not counted.
        await db().updateTable('leads').set({ created_at: new Date(Date.now() - 400 * 86_400_000) }).where('id', '=', insta).execute();

        const f = await leadFunnel(w.clinicId, addDays(today, -29), today);
        // No campaign spend: no cost (decisions/0302). The started treatment is the won lead's revenue.
        expect(f.sources).toEqual([
            { source: 'instagram', label: 'اینستاگرام', leads: 1, consulted: 1, won: 1, lost: 0, rate: 100, revenue: expect.any(Number), spend: 0, cost_per_lead: null, cost_per_patient: null },
            { source: 'phone', label: 'تماس تلفنی', leads: 1, consulted: 0, won: 0, lost: 1, rate: 0, revenue: 0, spend: 0, cost_per_lead: null, cost_per_patient: null },
        ]);
        expect(f.sources[0].revenue).toBeGreaterThan(0);
        expect(f.campaigns).toEqual([]);
        expect(f.lost_revenue).toEqual({ offers: 1, amount: quoted });
        expect(offer.id).toBeGreaterThan(0);
        expect(quoted).toBeGreaterThan(0);
    });

    it('is shown on «عملکرد مطب» to those who read the reports', async () => {
        const page = await (await w.as(w.owner)).page('/kpis?days=30');
        expect(page.status).toBe(200);
        expect(page.body.props.funnel.sources.length).toBeGreaterThan(0);
        expect((await (await w.as(w.reception)).page('/kpis')).status).toBe(403);
    });
});
