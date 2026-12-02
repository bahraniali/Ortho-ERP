import { readJson } from '../src/db/json.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { categoryCovers, saveCoverage } from '../src/domain/payments/coverage.js';
import { saveInsurer } from '../src/domain/payments/insurance.js';
import { categoryTree, createCategory, defaultProcessFrom, setCategoryProcess } from '../src/domain/services/categories.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** A category's insurance and default process on «درمان‌ها» (decisions/0231; a copy of it since decisions/0287). */
describe('category defaults', () => {
    let w: World;
    let root: number;
    let child: number;
    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        root = (await db().selectFrom('services').select('category_id').where('id', '=', await w.serviceId('ortho_fixed')).executeTakeFirstOrThrow()).category_id!;
        child = await createCategory(owner, { name: 'متحرک', parent_id: root });
    });

    it('takes the nearest default process up the tree, else none (a fresh path)', async () => {
        const owner = await w.user(w.owner);
        const process = (await db().selectFrom('process_definitions').select('code').where('clinic_id', '=', w.clinicId).where('code', '!=', 'consultation').executeTakeFirstOrThrow()).code;
        expect(defaultProcessFrom(await categoryTree(w.clinicId), child)).toBeNull();
        await setCategoryProcess(owner, root, { process });
        expect(defaultProcessFrom(await categoryTree(w.clinicId), child)).toBe(process);
        await setCategoryProcess(owner, child, { process: 'consultation' });
        expect(defaultProcessFrom(await categoryTree(w.clinicId), child)).toBe('consultation');
        await setCategoryProcess(owner, child, { process: null });
        expect(defaultProcessFrom(await categoryTree(w.clinicId), child)).toBe(process);
        await expect(setCategoryProcess(owner, child, { process: 'nope' })).rejects.toBeInstanceOf(ValidationError);
        const other = (await categoryTree(w.otherClinicId))[0].id;
        await expect(setCategoryProcess(owner, other, { process: null })).rejects.toBeInstanceOf(HttpError);
        expect(await db().selectFrom('audit_logs').select('action').where('action', '=', 'service_category.process').execute()).toHaveLength(3);
    });

    it('a new treatment made in the category starts with its own copy of the default process', async () => {
        const owner = await w.as(w.owner);
        const source = defaultProcessFrom(await categoryTree(w.clinicId), child)!;
        const r = await owner.post('/services', { code: 'removable_plate', name: 'پلاک متحرک', category_id: child });
        expect([302, 303]).toContain(r.status);
        const s = await db().selectFrom('services as s').innerJoin('service_versions as v', 'v.service_id', 's.id').select('v.definition').where('s.code', '=', 'removable_plate').where('s.clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        const def = typeof s.definition === 'string' ? JSON.parse(s.definition) : s.definition;
        const copy = await db().selectFrom('process_definitions').select(['service_id', 'current_version_id']).where('clinic_id', '=', w.clinicId).where('code', '=', def.process).executeTakeFirstOrThrow();
        const original = await db().selectFrom('process_definitions as p').innerJoin('process_versions as v', 'v.id', 'p.current_version_id').select('v.graph').where('p.clinic_id', '=', w.clinicId).where('p.code', '=', source).executeTakeFirstOrThrow();
        const copied = await db().selectFrom('process_versions').select('graph').where('id', '=', copy.current_version_id!).executeTakeFirstOrThrow();
        expect(def.process).not.toBe(source);
        expect(copy.service_id).toBe(await w.serviceId('removable_plate'));
        // Same path, but every visit another treatment owns is now a visit of the new one (decisions/0296).
        const id = await w.serviceId('removable_plate');
        const types = await db().selectFrom('appointment_types').select(['code', 'service_id']).where('clinic_id', '=', w.clinicId).execute();
        const ownerOf = (code: string | undefined) => types.find((t) => t.code === code)?.service_id ?? null;
        const before = readJson<{ stages: Array<{ appointment_type?: string }> }>(original.graph, { stages: [] }).stages;
        const after = readJson<{ stages: Array<{ appointment_type?: string }> }>(copied.graph, { stages: [] }).stages;
        expect(after).toHaveLength(before.length);
        after.forEach((stage, i) => {
            if (!before[i].appointment_type) return expect(stage).toEqual(before[i]);
            const was = ownerOf(before[i].appointment_type);
            if (was === null) expect(stage.appointment_type).toBe(before[i].appointment_type);
            else expect(ownerOf(stage.appointment_type)).toBe(id);
            expect({ ...stage, appointment_type: null }).toEqual({ ...before[i], appointment_type: null });
        });
    });

    it('shows each insurer\'s coverage of a category and where it comes from', async () => {
        const owner = await w.user(w.owner);
        const insurer = await saveInsurer(owner, { name: 'بیمهٔ دانا' });
        const at = async () => (await categoryCovers(w.clinicId, await categoryTree(w.clinicId)))[child].find((c) => c.insurer.id === insurer)?.coverage ?? null;
        expect(await at()).toBeNull();
        await saveCoverage(owner, insurer, { target: 'all', covered: true, ceiling_percent: 50 });
        expect((await at())?.from.target).toBe('all');
        await saveCoverage(owner, insurer, { target: 'category', target_id: root, covered: true, ceiling_percent: 60 });
        expect(await at()).toMatchObject({ terms: { ceiling_percent: 60 }, from: { target: 'category', target_id: root } });
        await saveCoverage(owner, insurer, { target: 'category', target_id: child, covered: false });
        expect(await at()).toMatchObject({ terms: { covered: false }, from: { target_id: child } });
    });
});
