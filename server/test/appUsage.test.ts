import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { periodOf, runAppUsage } from '../src/domain/app/usage.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { fakeAccounts } from '../src/domain/lab/fake/patients.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** The patient app paid per active patient per month through Ortho Core (decisions/0019), against a fake Core and lab. */
describe('patient-app usage', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    let accountId: string;
    // 32 days on is always in a later Tehran month. The UTC month plus one was not: from 20:30 UTC on a month's last
    // day Tehran is already in the next month, so «next month» by UTC was this month by the clinic's clock.
    const nextMonth = () => new Date(Date.now() + 32 * 86_400_000);
    async function patient(mobile: string, name: string) {
        const id = await w.patient(w.clinicId, name);
        await db().updateTable('patients').set({ mobile }).where('id', '=', id).execute();
        return id;
    }

    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetModuleCache();
        core.api.modules = [{ key: 'app', label: 'اپلیکیشن بیمار', pitch: '', state: 'active', via: null, plan: null, prices: [], ends_at: null }];
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        accountId = (await db().selectFrom('clinics').select('core_account_id').where('id', '=', w.clinicId).executeTakeFirstOrThrow()).core_account_id!;
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        resetModuleCache();
        await core.close();
    });

    it('attaches without a lab package and counts the patient this month', async () => {
        fakeLab.state('capacityTotal', () => 0);
        const mina = await patient('09351110001', 'مینا');
        const owner = await w.as(w.owner);
        expect((await owner.post(`/patients/${mina}/app`, { treatment_type: 'fixed' })).status).toBe(303);
        expect(fakeAccounts().get('09351110001')!.billed_by_clinic).toBe(true);
        const page = await owner.page('/app/patients');
        expect(page.body.props.billing).toMatchObject({ core: true, price_rials: null, default_access: false, usage: { active: 1, free_lab: 0, blocked: false } });
        expect(page.body.props.coreBilling).toBe(true);
    });

    it('reports a finished month once, free while unpriced', async () => {
        await runAppUsage(nextMonth());
        await runAppUsage(nextMonth());
        expect(core.api.usage).toEqual([{ account: accountId, period: periodOf(new Date()), quantity: 1, amount: 0, key: `clinic-${w.clinicId}-app-${periodOf(new Date())}` }]);
        const bill = await db().selectFrom('app_usage_bills').selectAll().where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        expect(bill).toMatchObject({ quantity: 1, status: 'charged' });
    });

    it('holds new patients while a month is unpaid, keeps the old ones, and settles after a top-up', async () => {
        core.api.appPatientPrice = 300_000;
        const later = nextMonth();
        const afterThat = new Date(later);
        afterThat.setUTCMonth(afterThat.getUTCMonth() + 1);
        await runAppUsage(later); // notes the patient in next month
        await runAppUsage(afterThat); // next month is over: 300,000 rials, wallet empty
        const bill = await db().selectFrom('app_usage_bills').selectAll().where('clinic_id', '=', w.clinicId).where('period', '=', periodOf(later)).executeTakeFirstOrThrow();
        expect(bill.status).toBe('unpaid');

        const sara = await patient('09351110002', 'سارا');
        const owner = await w.as(w.owner);
        const refused = await owner.post(`/patients/${sara}/app`, { treatment_type: 'fixed' });
        expect(refused.body.errors._).toContain('شارژ');
        expect((await owner.page('/app/patients')).body.props.billing.usage.blocked).toBe(true);

        core.api.accounts.get(accountId)!.balance_rials = 1_000_000;
        await runAppUsage(new Date(afterThat.getTime() + 2 * 3600_000));
        expect(core.api.accounts.get(accountId)!.balance_rials).toBe(700_000);
        expect((await owner.post(`/patients/${sara}/app`, { treatment_type: 'fixed' })).status).toBe(303);
    });

    it('connects the patient app at the start of a treatment linked to it, not on the new-patient form', async () => {
        const owner = await w.as(w.owner);
        expect((await (await w.as(w.reception)).put('/app/default-access', { on: true })).status).toBe(403);
        // The form no longer asks about the app (decisions/0299): «فعال کردن اپ و نمایش QR» comes with «شروع درمان».
        expect((await owner.post('/patients', { first_name: 'نگار', last_name: 'رضایی', mobile: '09351110003', app_access: true, app_treatment: 'fixed' })).status).toBe(303);
        expect(fakeAccounts().get('09351110003')).toBeFalsy();
        const id = (await db().selectFrom('patients').select('id').where('mobile', '=', '09351110003').executeTakeFirstOrThrow()).id;
        await db().updateTable('services').set({ app_treatment_type: 'fixed' }).where('id', '=', await w.serviceId('ortho_fixed')).execute();
        const r = await owner.post(`/patients/${id}/treatments`, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' }, zero_price_ok: true, app: true });
        expect(r.status).toBe(303);
        expect(fakeAccounts().get('09351110003')).toBeTruthy();
    });
});
