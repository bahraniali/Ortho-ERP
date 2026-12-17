import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** Modules from Ortho Core and the app-first clinic (decisions/0017), against a fake Core. */
describe('modules', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    let accountId: string;
    const clinicPrices = [{ months: 1, price_rials: 400_000 }];

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetPackageCatalog();
        resetModuleCache();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        accountId = (await db().selectFrom('clinics').select('core_account_id').where('id', '=', w.clinicId).executeTakeFirstOrThrow()).core_account_id!;
        core.api.accounts.get(accountId)!.balance_rials = 1_000_000;
        const base = { via: null, ends_at: null };
        core.api.modules = [
            { ...base, key: 'app', label: 'اپلیکیشن بیمار', pitch: '', state: 'active', plan: null, prices: [] },
            { ...base, key: 'clinic', label: 'مطب کامل', pitch: '', state: 'available', plan: 'module_clinic', prices: clinicPrices },
            { ...base, key: 'ortho_ir', label: 'Ortho.ir', pitch: '', state: 'not_for_residents', plan: null, prices: [] },
            { ...base, key: 'space', label: 'اسپیس', pitch: '', state: 'available', plan: null, prices: [] },
        ];
        core.api.plans = [{ key: 'module_clinic', label: 'مطب کامل', feature: 'clinic', quota_gb: null, prices: clinicPrices }];
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        resetPackageCatalog();
        resetModuleCache();
        await core.close();
    });

    it('keeps the full clinic for a clinic made before web sign-up', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.page('/calendar')).status).toBe(200);
        const props = (await owner.page('/patients')).body.props;
        expect(props.modules).toMatchObject({ clinic: true, ortho_ir: false, space: false });
    });

    it('opens only the patient-app side for an app-first clinic until «مطب کامل» is on', async () => {
        await db().updateTable('clinics').set({ app_first: 1 }).where('id', '=', w.clinicId).execute();
        const owner = await w.as(w.owner);
        const calendar = await owner.page('/calendar');
        expect(calendar.status).toBe(403);
        expect((await owner.page('/settings/policies')).status).toBe(403);
        const patients = await owner.page('/patients');
        expect(patients.status).toBe(200);
        expect(patients.body.props.modules.clinic).toBe(false);
        const steps = (await owner.page('/setup')).body.props.setup.steps.map((s: { key: string }) => s.key);
        expect(steps).not.toContain('schedule');
        expect(steps).toContain('import');
        // Another clinic is untouched.
        expect((await (await w.as(w.otherOwner)).page('/calendar')).status).toBe(200);
    });

    it('lets a lab doctor\'s clinic book a patient\'s next visit from the record while the calendar stays closed', async () => {
        await db().updateTable('clinics').set({ app_first: 1, lab_free_at: new Date(), lab_free_reason: 'lab_doctor' }).where('id', '=', w.clinicId).execute();
        resetModuleCache();
        const owner = await w.as(w.owner);
        expect((await owner.page('/calendar')).status).toBe(403);
        const type = await w.typeId('adjustment');
        const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        const patient = await w.patient();
        // A whole week, so the run's weekday never lands on a day the clinic is closed (it failed on Thursdays).
        const from = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
        const to = new Date(Date.now() + 13 * 86_400_000).toISOString().slice(0, 10);
        const slots = await owner.json(`/calendar/slots?type=${type}&from=${from}&to=${to}`);
        expect(slots.status).toBe(200);
        const day = (slots.body as { day: string; slots: { start: number }[] }[]).find((d) => d.slots.length);
        expect(day).toBeDefined();
        const booked = await owner.post('/appointments', { patient_id: patient, appointment_type_id: type, day: day!.day, start: hhmm(day!.slots[0].start) });
        expect([302, 303]).toContain(booked.status);
        expect(await db().selectFrom('appointments').select('id').where('patient_id', '=', patient).executeTakeFirst()).toBeDefined();
        await db().updateTable('clinics').set({ lab_free_at: null, lab_free_reason: null }).where('id', '=', w.clinicId).execute();
        resetModuleCache();
        expect((await (await w.as(w.owner)).json(`/calendar/slots?type=${type}&from=${from}&to=${from}`)).status).toBe(403);
    });

    it('turns a free module on from the clinic and refuses a priced one', async () => {
        const owner = await w.as(w.owner);
        expect((await (await w.as(w.reception)).page('/settings/modules')).status).toBe(403);
        const page = await owner.page('/settings/modules');
        expect(page.body.props.view).toMatchObject({ state: 'ready', balance_rials: 1_000_000 });
        expect(page.body.props.view.modules.map((m: { key: string }) => m.key)).toEqual(['app', 'clinic', 'ortho_ir', 'space']);

        expect([302, 303]).toContain((await owner.post('/settings/modules/space/activate')).status);
        expect(core.api.activations).toEqual([{ account: accountId, module: 'space', sub: 'sub-owner' }]);
        expect((await owner.page('/patients')).body.props.modules.space).toBe(true);
        const audit = await db().selectFrom('audit_logs').select('action').where('action', '=', 'clinic.module_activated').executeTakeFirst();
        expect(audit).toBeTruthy();

        expect((await owner.post('/settings/modules/clinic/activate')).body.errors.module).toContain('خرید');
        expect((await owner.post('/settings/modules/ortho_ir/activate')).body.errors.module).toContain('رزیدنت');
        expect((await owner.post('/settings/modules/nothing/activate')).body.errors.module).toBeTruthy();
    });

    it('opens the full clinic once its package is bought from the wallet', async () => {
        const owner = await w.as(w.owner);
        expect([302, 303]).toContain((await owner.post('/settings/modules/buy', { plan: 'module_clinic', months: 1, key: 'modules-page-1' })).status);
        expect(core.api.accounts.get(accountId)!.balance_rials).toBe(600_000);
        expect((await owner.page('/calendar')).status).toBe(200);
    });

    it('keeps the last answer while Core is down, and never locks a clinic when nothing is known', async () => {
        const owner = await w.as(w.owner);
        core.api.modulesDown = true;
        try {
            expect((await owner.page('/calendar')).status).toBe(200);
            resetModuleCache();
            expect((await owner.page('/calendar')).status).toBe(200);
        } finally {
            core.api.modulesDown = false;
            resetModuleCache();
        }
    });
});
