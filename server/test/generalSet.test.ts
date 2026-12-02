import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addGeneralSet, GENERAL_SERVICES } from '../src/domain/services/generalSet.js';
import { publishService, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { pricedTreatment } from '../src/domain/services/treatmentPrice.js';
import { HttpError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «درمان‌های عمومی آماده» (decisions/0189): restoration, root canal, extraction and scaling in one go. */
describe('the ready general treatments', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
    });

    it('adds the types, published processes and draft services once; a second run adds nothing', async () => {
        const owner = await w.user(w.owner);
        const first = await addGeneralSet(owner);
        expect(first.services).toEqual(['restorative', 'endodontic', 'extraction', 'scaling', 'ortho_children']);
        expect(first.processes).toHaveLength(5);
        expect(first.types).toContain('appliance_check');
        expect(first.types).toContain('general_check');
        const services = await db().selectFrom('services').select(['code', 'category', 'current_version_id']).where('clinic_id', '=', w.clinicId).where('code', 'in', GENERAL_SERVICES.map((s) => s.code)).execute();
        // Drafts without a price: nothing is published until the clinic sets its prices.
        expect(services.every((s) => s.current_version_id === null)).toBe(true);
        expect(services.find((s) => s.code === 'endodontic')?.category).toBe('endo');
        expect(await addGeneralSet(owner)).toEqual({ types: [], processes: [], services: [], defaults: [], templates: [] });
        expect(await db().selectFrom('services').select('id').where('clinic_id', '=', w.otherClinicId).where('code', '=', 'restorative').execute()).toEqual([]);
    });

    it('needs the right to manage processes and settings too', async () => {
        await expect(addGeneralSet(await w.user(w.reception))).rejects.toBeInstanceOf(HttpError);
    });

    it('once published, prices a treatment by the form\'s answer and runs its process', async () => {
        const owner = await w.user(w.owner);
        const id = (await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', 'extraction').executeTakeFirstOrThrow()).id;
        const detail = await serviceDetail(w.clinicId, id);
        expect(detail.definition.pricing.levels.map((l) => l.key)).toEqual(['simple', 'surgical']);
        await publishService(owner, id);
        const p = await w.patient();
        const t = await startTreatment(owner, p, { service_id: id, clinician_id: w.clinicianStaffId, form: { teeth: '۳۸', kind: 'surgical' } });
        const stage = await db()
            .selectFrom('stage_instances as s')
            .innerJoin('process_instances as i', 'i.id', 's.instance_id')
            .select('s.stage_key')
            .where('i.treatment_id', '=', t)
            .executeTakeFirstOrThrow();
        expect(stage.stage_key).toBe('extraction_visit');
        expect((await pricedTreatment(db(), w.clinicId, t))?.level?.key).toBe('surgical');
    });
});
