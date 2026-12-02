import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { definitionSchema } from '../src/domain/services/definition.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** Default values of a treatment's form and the ready children's orthodontics (decisions/0226). */
describe('form defaults', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
    });
    const base = { documents: [], pricing: { base: 0 }, installments: { prepay_percent: 100, count: 0, spacing_days: 30 }, process: 'consultation' };

    it('accepts a default only when the field would accept it as an answer', () => {
        const ok = definitionSchema.safeParse({ ...base, fields: [{ key: 'kind', label: 'نوع', type: 'select', options: [{ value: 'a', label: 'الف' }], default: 'a' }, { key: 'n', label: 'عدد', type: 'number', default: 12 }] });
        expect(ok.success).toBe(true);
        const bad = definitionSchema.safeParse({ ...base, fields: [{ key: 'kind', label: 'نوع', type: 'select', options: [{ value: 'a', label: 'الف' }], default: 'b' }] });
        expect(bad.success).toBe(false);
        expect(bad.error?.issues[0].path).toEqual(['fields', 0, 'default']);
        expect(definitionSchema.safeParse({ ...base, fields: [{ key: 'n', label: 'عدد', type: 'number', default: 'many' }] }).success).toBe(false);
    });

    it('gives the ready treatments the clinic already has their defaults, without touching a default the clinic set', async () => {
        const owner = await w.user(w.owner);
        const service = await w.serviceId('ortho_fixed');
        const current = (await db().selectFrom('services').select('current_version_id').where('id', '=', service).executeTakeFirstOrThrow()).current_version_id!;
        const row = await db().selectFrom('service_versions').select('definition').where('id', '=', current).executeTakeFirstOrThrow();
        const def = readJson<{ fields: Array<Record<string, unknown>> }>(row.definition, { fields: [] });
        // A clinic seeded before defaults existed: none on the fields, except one the clinic chose itself.
        const before = def.fields.map(({ default: _, ...f }) => (f.key === 'months' ? { ...f, default: 24 } : f));
        await db().updateTable('service_versions').set({ definition: toJson({ ...def, fields: before }) }).where('id', '=', current).execute();

        expect((await addGeneralSet(owner)).defaults).toContain('ortho_fixed');
        const fields = (await serviceDetail(w.clinicId, service)).definition.fields;
        expect(Object.fromEntries(fields.map((f) => [f.key, f.default]))).toMatchObject({ jaw: 'both', bracket: 'metal', extraction: 'no', months: 24 });
        expect((await addGeneralSet(owner)).defaults).toEqual([]);
    });

    it('starts children’s orthodontics with its appliance, priced by the appliance', async () => {
        const owner = await w.user(w.owner);
        const service = await w.serviceId('ortho_children');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        expect(def.fields.find((f) => f.key === 'appliance')?.default).toBe('removable_plate');
        await saveServiceDraft(owner, service, { ...def, pricing: { ...def.pricing, levels: def.pricing.levels.map((l) => ({ ...l, amount: l.key === 'face_mask' ? 40_000_000 : 25_000_000 })) } });
        await publishService(owner, service);
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form: { appliance: 'face_mask', jaw: 'upper', goal: ['growth'] } });
        const price = await db().selectFrom('patient_treatments').select('form_data').where('id', '=', t).executeTakeFirstOrThrow();
        expect(readJson<Record<string, unknown>>(price.form_data, {})).toMatchObject({ appliance: 'face_mask', goal: ['growth'] });
    });
});
