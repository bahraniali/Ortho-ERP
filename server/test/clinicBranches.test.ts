import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicModules } from '../src/domain/app/modules.js';
import { clinicBranches, parseBranches } from '../src/domain/clinic/branches.js';
import { saveBranches } from '../src/domain/clinic/branchSwitch.js';
import { currentCatalogue } from '../src/domain/clinical/catalogueStore.js';
import { startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { createClinic } from '../src/domain/system/install.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «بخش‌های درمانی مطب» (decisions/0280): orthodontics only when the practice chose it. */
describe('the practice branches', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const enabled = async (clinicId: number) => new Set((await currentCatalogue(db(), clinicId)).definition.actions.filter((a) => a.enabled).map((a) => a.code));
    const active = async (clinicId: number, table: 'services' | 'appointment_types', code: string) =>
        (await db().selectFrom(table).select('is_active').where('clinic_id', '=', clinicId).where('code', '=', code).executeTakeFirst())?.is_active;

    it('reads no value as general and orthodontics, and always keeps general', () => {
        expect(parseBranches(null)).toEqual(['ortho', 'general']);
        expect(parseBranches('["implant","nonsense"]')).toEqual(['implant', 'general']);
    });

    it('starts a practice without orthodontics with no orthodontic visit, treatment or action', async () => {
        const { clinicId } = await createClinic({ clinic_name: 'مطب عمومی', owner_name: 'دکتر رضا کریمی', owner_mobile: '09120000077', owner_is_clinician: true, branches: ['restorative', 'surgery'] });
        expect(await clinicBranches(db(), clinicId)).toEqual(['restorative', 'surgery', 'general']);
        const types = (await db().selectFrom('appointment_types').select('code').where('clinic_id', '=', clinicId).execute()).map((t) => t.code);
        expect(types).toEqual(expect.arrayContaining(['consult', 'emergency', 'filling', 'extraction']));
        expect(types).not.toContain('bonding');
        const services = await db().selectFrom('services').select(['code', 'category']).where('clinic_id', '=', clinicId).execute();
        expect(services.map((s) => s.code).sort()).toEqual(['consultation', 'extraction', 'restorative']);
        expect(services.find((s) => s.code === 'consultation')?.category).toBe('general');
        const actions = await enabled(clinicId);
        expect(actions.has('filling') && actions.has('extraction') && actions.has('note')).toBe(true);
        expect(actions.has('bond') || actions.has('wire') || actions.has('exam')).toBe(false);
        // The patient app is for orthodontics only (owner 2026-11-08).
        await db().updateTable('clinics').set({ modules: JSON.stringify({ app: true, lab: false }) }).where('id', '=', clinicId).execute();
        expect((await clinicModules(clinicId)).app).toBe(false);
    });

    it('keeps an orthodontic practice exactly as before', async () => {
        expect(await clinicBranches(db(), w.clinicId)).toEqual(['ortho', 'general']);
        expect(await active(w.clinicId, 'services', 'ortho_fixed')).toBe(1);
        expect((await enabled(w.clinicId)).has('bond')).toBe(true);
    });

    it('refuses to switch off a branch with a running treatment, then hides and brings back its parts', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient();
        const t = await startTreatment(owner, p, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await expect(saveBranches(owner, { branches: [] })).rejects.toBeInstanceOf(ValidationError);
        expect(await clinicBranches(db(), w.clinicId)).toContain('ortho');

        await stopTreatment(owner, t, 'انصراف بیمار');
        const off = await saveBranches(owner, { branches: ['implant'] });
        expect(off).toEqual({ branches: ['implant', 'general'], on: ['implant'], off: ['ortho'] });
        expect(await active(w.clinicId, 'services', 'ortho_fixed')).toBe(0);
        expect(await active(w.clinicId, 'appointment_types', 'bonding')).toBe(0);
        // The consultation serves every practice, even where it sits under orthodontics.
        expect(await active(w.clinicId, 'services', 'consultation')).toBe(1);
        const actions = await enabled(w.clinicId);
        expect(actions.has('bond')).toBe(false);
        expect(actions.has('implant')).toBe(true);
        expect((await (await w.as(w.owner)).post(`/patients/${p}/retention`, { upper_kind: 'removable', lower_kind: 'fixed', started_on: '2026-01-01' })).status).toBe(403);
        const policies = await (await w.as(w.owner)).page('/settings/policies');
        expect(Object.keys(policies.body.props.registry)).not.toContain('retention.schedule');

        await saveBranches(owner, { branches: ['ortho', 'implant'] });
        expect(await active(w.clinicId, 'services', 'ortho_fixed')).toBe(1);
        expect(await active(w.clinicId, 'appointment_types', 'bonding')).toBe(1);
        expect((await enabled(w.clinicId)).has('bond')).toBe(true);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'clinic.branches_changed').execute()).toHaveLength(2);
    });

    it('adds the orthodontic starter set when a practice switches orthodontics on', async () => {
        const { clinicId, userId } = await createClinic({ clinic_name: 'مطب ایمپلنت', owner_name: 'دکتر نگار امینی', owner_mobile: '09120000078', owner_is_clinician: true, branches: ['implant'] });
        expect(await db().selectFrom('services').select('id').where('clinic_id', '=', clinicId).where('code', '=', 'ortho_fixed').execute()).toEqual([]);
        const owner = await w.user({ id: userId, mobile: '09120000078' }, clinicId);
        await saveBranches(owner, { branches: ['implant', 'ortho'] });
        const fixed = await db().selectFrom('services').select(['category', 'current_version_id', 'is_active']).where('clinic_id', '=', clinicId).where('code', '=', 'ortho_fixed').executeTakeFirstOrThrow();
        expect(fixed).toMatchObject({ category: 'ortho', is_active: 1 });
        // A paid starter treatment waits as a draft until the clinic prices and publishes it (decisions/0301).
        expect(fixed.current_version_id).toBeNull();
        expect(await db().selectFrom('service_versions as v').innerJoin('services as s', 's.id', 'v.service_id').select('v.status').where('s.clinic_id', '=', clinicId).where('s.code', '=', 'ortho_fixed').execute()).toEqual([{ status: 'draft' }]);
        expect(await active(clinicId, 'appointment_types', 'bonding')).toBe(1);
        expect((await enabled(clinicId)).has('wire')).toBe(true);
        // Its own consultation stays the one it started with.
        expect(await db().selectFrom('services').select('id').where('clinic_id', '=', clinicId).where('code', '=', 'consultation').execute()).toHaveLength(1);
    });

    it('lets only settings managers switch, and opens a top category only in a branch that is on', async () => {
        await expect(saveBranches(await w.user(w.reception), { branches: ['ortho'] })).rejects.toThrow();
        const owner = await w.as(w.owner);
        expect((await owner.put('/settings/clinic/branches', { branches: ['ortho'] })).status).toBe(303);
        expect((await owner.post('/services/categories', { name: 'زیبایی لبخند', branch: 'cosmetic' })).status).toBe(422);
    });
});
