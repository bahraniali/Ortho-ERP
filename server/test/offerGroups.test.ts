import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { appOffers } from '../src/domain/services/offerChoice.js';
import { createOffers, patientOffers } from '../src/domain/services/offers.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «پیشنهاد چندخدمتی» (decisions/0190): several services or teeth offered together. */
describe('multi-service offers', () => {
    let w: World;
    let filling: number;
    let scaling: number;
    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        const owner = await w.user(w.owner);
        await addGeneralSet(owner);
        const idOf = async (code: string) => (await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow()).id;
        filling = await idOf('restorative');
        scaling = await idOf('scaling');
        const def = (await serviceDetail(w.clinicId, filling)).definition;
        await saveServiceDraft(owner, filling, { ...def, pricing: { ...def.pricing, levels: def.pricing.levels.map((l, i) => ({ ...l, amount: 20_000_000 + i * 5_000_000 })) } });
        const sdef = (await serviceDetail(w.clinicId, scaling)).definition;
        await saveServiceDraft(owner, scaling, { ...sdef, pricing: { ...sdef.pricing, base: 15_000_000 } });
        await publishService(owner, filling);
        await publishService(owner, scaling);
    });

    it('saves the items together under one group, each with its teeth, and nothing when one does not fit', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient();
        const bad = await createOffers(owner, p, { items: [{ service_id: filling, level: 'composite', teeth: '۱۶' }, { service_id: scaling, discount: 1_000_000 }] }).then(() => null, (e) => e);
        expect(bad).toBeInstanceOf(ValidationError);
        expect(Object.keys((bad as ValidationError).errors)[0]).toMatch(/^items\.1\./);
        expect(await db().selectFrom('treatment_offers').select('id').where('patient_id', '=', p).execute()).toEqual([]);

        const made = await createOffers(owner, p, { items: [{ service_id: filling, level: 'composite', teeth: '۱۶' }, { service_id: filling, level: 'amalgam', teeth: '۲۶' }, { service_id: scaling }] });
        expect(made).toHaveLength(3);
        const offers = await patientOffers(owner, p);
        expect(new Set(offers.map((o) => o.group_id))).toEqual(new Set([made[0].id]));
        expect(offers.map((o) => o.teeth).sort()).toEqual([null, '۱۶', '۲۶'].sort());
        const app = await appOffers(w.clinicId, p);
        expect(app.every((o) => o.group_id === made[0].id)).toBe(true);
        expect((await createOffers(owner, p, { items: [{ service_id: scaling }] }).then(() => null, (e) => e))).toBeInstanceOf(ValidationError);
    });

    it('fills the treatment\'s «دندان‌ها» from the offer', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient();
        const [first] = await createOffers(owner, p, { items: [{ service_id: filling, level: 'composite', teeth: '۳۶' }, { service_id: scaling }] });
        const t = await startTreatment(owner, p, { service_id: filling, clinician_id: w.clinicianStaffId, offer_id: first.id, form: { material: 'composite' } });
        const row = await db().selectFrom('patient_treatments').select('form_data').where('id', '=', t).executeTakeFirstOrThrow();
        expect(JSON.stringify(row.form_data)).toContain('۳۶');
    });
});
