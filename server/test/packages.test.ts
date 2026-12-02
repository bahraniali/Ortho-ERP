import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { featureAllowed, resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { paymentOptions } from '../src/domain/payments/payments.js';
import { resetConnectivity } from '../src/domain/system/connectivity.js';
import { localDate } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** Packages bought from the clinic's wallet in Ortho Core (decisions/0013), against a fake Core. */
describe('packages', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    let accountId: string;

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetPackageCatalog();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        accountId = (await db().selectFrom('clinics').select('core_account_id').where('id', '=', w.clinicId).executeTakeFirstOrThrow()).core_account_id!;
        core.api.accounts.get(accountId)!.balance_rials = 1_500_000;
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        resetPackageCatalog();
        await core.close();
    });

    it('locks nothing while no package is on sale', async () => {
        expect(await featureAllowed(w.clinicId, 'online_payments')).toBe(true);
        const page = await (await w.as(w.owner)).page('/settings/packages');
        expect(page.body.props.view).toMatchObject({ state: 'ready', plans: [], subscriptions: [], balance_rials: 1_500_000 });
        expect((await (await w.as(w.reception)).page('/settings/packages')).status).toBe(403);
    });

    it('locks online payment once its package is on sale, until the clinic buys it', async () => {
        core.api.plans = [{ key: 'online_payments', label: 'مدیریت پرداخت آنلاین', feature: 'online_payments', quota_gb: null, prices: [{ months: 1, price_rials: 1_000_000 }, { months: 3, price_rials: 2_700_000 }] }];
        resetPackageCatalog();
        expect(await featureAllowed(w.clinicId, 'online_payments')).toBe(false);
        const starts = new Date(Date.now() + 48 * 3600_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: await w.patient(), appointment_type_id: (await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id, day: localDate(starts), starts_at: starts, ends_at: new Date(starts.getTime() + 30 * 60_000), status: 'pending_payment' })
            .executeTakeFirstOrThrow();
        const visit = Number(r.insertId);
        expect((await paymentOptions(w.clinicId, visit)).methods.zarinpal).toBe(false);

        const owner = await w.as(w.owner);
        const short = await owner.post('/settings/packages', { plan: 'online_payments', months: 3, key: 'page-key-1' });
        expect(short.body.errors.package).toContain('موجودی');
        expect((await owner.post('/settings/packages', { plan: 'online_payments', months: 1, key: 'x' })).body.errors.package).toBeTruthy();

        expect([302, 303]).toContain((await owner.post('/settings/packages', { plan: 'online_payments', months: 1, key: 'page-key-2' })).status);
        expect([302, 303]).toContain((await owner.post('/settings/packages', { plan: 'online_payments', months: 1, key: 'page-key-2' })).status);
        expect(core.api.subscriptions).toHaveLength(1);
        expect(core.api.accounts.get(accountId)!.balance_rials).toBe(500_000);
        expect(await featureAllowed(w.clinicId, 'online_payments')).toBe(true);
        expect((await paymentOptions(w.clinicId, visit)).methods.zarinpal).toBe(true);
        expect(await featureAllowed(w.otherClinicId, 'online_payments')).toBe(false);
    });

    it('keeps a feature usable when Core cannot be asked and nothing of it is kept', async () => {
        resetPackageCatalog();
        // Core's last list stays in force offline (decisions/0360, test/coreOffline.test.ts); here none was kept.
        await db().deleteFrom('core_cache').execute();
        const url = settings.url;
        settings.url = 'http://127.0.0.1:1';
        try {
            expect(await featureAllowed(w.otherClinicId, 'online_payments')).toBe(true);
        } finally {
            settings.url = url;
            resetPackageCatalog();
            resetConnectivity();
        }
    });
});
