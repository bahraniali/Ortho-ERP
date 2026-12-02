import { createServer } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { clinicModules, coreModulesOf, resetModuleCache } from '../src/domain/app/modules.js';
import { modulesView } from '../src/domain/app/moduleShop.js';
import { featureAllowed, resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { setClinicMode } from '../src/domain/edition/edition.js';
import { callCore, CoreApiError, sendClinicMessage } from '../src/domain/messaging/core.js';
import { OUTBOX_STALE_HOURS, sendQueuedCoreMessages } from '../src/domain/messaging/coreOutbox.js';
import { cachedCore, coreCacheAge, CORE_CACHE_VALID_DAYS, refreshCoreCache } from '../src/domain/system/coreCache.js';
import { coreReachable, lastCoreReachable, resetConnectivity } from '../src/domain/system/connectivity.js';
import { NEEDS_INTERNET_MESSAGE } from '../src/http/needsInternet.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** Ortho Core while the clinic server has no internet (desktop edition, decisions/0360). */
describe('Core while offline', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let accountId: string;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };
    const originalEdition = config.edition;
    /** Nothing listens on port 1: the connection is refused at once, as on a PC without internet. */
    const offline = () => {
        settings.url = 'http://127.0.0.1:1';
        resetConnectivity();
    };
    const online = () => {
        settings.url = core.url;
        resetConnectivity();
    };
    const day = 86_400_000;

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        core.api.accounts.set('acc-a', { id: 'acc-a', name: 'مطب نمونه', external_ref: String(w.clinicId), owner: null, balance_rials: 1_000_000, active: true });
        accountId = 'acc-a';
        await db().updateTable('clinics').set({ core_account_id: accountId }).where('id', '=', w.clinicId).execute();
        core.api.modules = [{ key: 'ortho_ir', label: 'Ortho.ir', pitch: '', state: 'active', via: 'pilot', plan: null, prices: [], ends_at: null }];
        core.api.plans = [{ key: 'pay', label: 'پرداخت آنلاین', feature: 'online_payments', quota_gb: null, prices: [{ months: 1, price_rials: 100 }] }];
    });
    beforeEach(() => {
        config.edition = 'desktop';
        online();
        resetModuleCache();
        resetPackageCatalog();
    });
    afterEach(async () => {
        // Each mode belongs to one edition (decisions/0358): back to a plain desktop server.
        config.edition = 'desktop';
        await setClinicMode('standalone');
    });
    afterAll(async () => {
        config.edition = originalEdition;
        Object.assign(settings, saved);
        resetConnectivity();
        await core.close();
    });

    describe('connectivity', () => {
        it('answers from one probe and remembers it', async () => {
            offline();
            expect(lastCoreReachable()).toBeNull();
            expect(await coreReachable()).toBe(false);
            expect(lastCoreReachable()).toBe(false);
            online();
            expect(await coreReachable()).toBe(true);
        });

        it('takes a call that ran out of its own short timeout as slow, not unreachable', async () => {
            // Accepts the connection and never answers: Core up but slow (an AI draft, say).
            const silent = createServer(() => undefined);
            await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
            settings.url = `http://127.0.0.1:${(silent.address() as { port: number }).port}`;
            resetConnectivity();
            try {
                await expect(callCore('GET', '/ai', undefined, 200)).rejects.toBeInstanceOf(CoreApiError);
                expect(lastCoreReachable()).toBeNull();
            } finally {
                silent.close();
            }
        });
    });

    describe('messages', () => {
        const message = (key: string) => ({ to: '09350000000', text: 'نوبت مینا فردا ساعت ۱۰', key });

        it('go to the outbox, sealed, when Core cannot be reached, and the same key is queued once', async () => {
            offline();
            const first = await sendClinicMessage(w.clinicId, message('reminder-1'));
            const again = await sendClinicMessage(w.clinicId, message('reminder-1'));
            expect(first.message.status).toBe('queued');
            expect(first.balance_rials).toBeNull();
            expect(again.message.id).toBe(first.message.id);
            const rows = await db().selectFrom('core_outbox').selectAll().where('clinic_id', '=', w.clinicId).execute();
            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({ idempotency_key: `clinic-${w.clinicId}-reminder-1`, status: 'queued' });
            expect(rows[0].message_sealed).not.toContain('مینا');
        });

        it('are sent later by the worker with the same idempotency key, once', async () => {
            offline();
            expect(await sendQueuedCoreMessages()).toBe(0);
            online();
            expect(await sendQueuedCoreMessages()).toBe(1);
            const sent = core.api.messages.get(`clinic-${w.clinicId}-reminder-1`);
            expect(sent).toMatchObject({ to: '09350000000', text: 'نوبت مینا فردا ساعت ۱۰', account: accountId });
            expect(await sendQueuedCoreMessages()).toBe(0);
            const row = await db().selectFrom('core_outbox').selectAll().where('idempotency_key', '=', `clinic-${w.clinicId}-reminder-1`).executeTakeFirstOrThrow();
            expect(row.status).toBe('sent');
            expect(row.sent_at).not.toBeNull();
        });

        it('are given up once stale, and urgent codes are never queued', async () => {
            offline();
            await sendClinicMessage(w.clinicId, message('notice-old'));
            await db()
                .updateTable('core_outbox')
                .set({ created_at: new Date(Date.now() - (OUTBOX_STALE_HOURS + 1) * 3_600_000) })
                .where('idempotency_key', '=', `clinic-${w.clinicId}-notice-old`)
                .execute();
            online();
            expect(await sendQueuedCoreMessages()).toBe(0);
            expect(await db().selectFrom('core_outbox').select(['status', 'last_error']).where('idempotency_key', '=', `clinic-${w.clinicId}-notice-old`).executeTakeFirstOrThrow()).toEqual({ status: 'failed', last_error: 'stale' });
            expect(core.api.messages.has(`clinic-${w.clinicId}-notice-old`)).toBe(false);

            offline();
            await expect(sendClinicMessage(w.clinicId, { ...message('code-1'), urgent: true })).rejects.toBeInstanceOf(CoreApiError);
        });

        it('fail as before on the cloud edition', async () => {
            config.edition = 'cloud';
            offline();
            await expect(sendClinicMessage(w.clinicId, message('cloud-1'))).rejects.toBeInstanceOf(CoreApiError);
            expect(await db().selectFrom('core_outbox').select('id').where('idempotency_key', '=', `clinic-${w.clinicId}-cloud-1`).executeTakeFirst()).toBeUndefined();
        });
    });

    describe('modules and packages', () => {
        it('keep Core\'s last answer for a server that restarts without internet', async () => {
            expect((await coreModulesOf(accountId, true))?.map((m) => m.key)).toEqual(['ortho_ir']);
            const kept = await db().selectFrom('core_cache').selectAll().where('cache_key', '=', `modules:${accountId}`).executeTakeFirstOrThrow();
            expect(kept.clinic_id).toBe(w.clinicId);

            resetModuleCache();
            offline();
            expect((await clinicModules(w.clinicId)).ortho_ir).toBe(true);
        });

        it('still answer after 14 days, with a warning on the page, never a block', async () => {
            await db().updateTable('core_cache').set({ fetched_at: new Date(Date.now() - (CORE_CACHE_VALID_DAYS + 1) * day) }).where('clinic_id', '=', w.clinicId).execute();
            resetModuleCache();
            offline();
            const modules = await clinicModules(w.clinicId);
            expect(modules.ortho_ir).toBe(true);
            expect(modules.clinic).toBe(true);
            expect((await coreCacheAge(w.clinicId))?.stale).toBe(true);
            const view = await modulesView(w.clinicId);
            expect(view).toMatchObject({ state: 'unreachable', cached: { stale: true } });
        });

        it('keep the packages on sale, so a feature for sale stays locked offline as online', async () => {
            expect(await featureAllowed(w.clinicId, 'online_payments')).toBe(false);
            resetPackageCatalog();
            offline();
            expect(await featureAllowed(w.clinicId, 'online_payments')).toBe(false);
            // Nothing ever kept: an outage never locks a feature.
            await db().deleteFrom('core_cache').where('cache_key', '=', 'plans').execute();
            resetPackageCatalog();
            expect(await featureAllowed(w.clinicId, 'online_payments')).toBe(true);
        });

        it('are read only from the kept rows on a mirror', async () => {
            config.edition = 'cloud';
            await setClinicMode('mirror');
            let asked = false;
            const answer = await cachedCore(`modules:${accountId}`, w.clinicId, async () => {
                asked = true;
                return [];
            });
            expect(asked).toBe(false);
            expect(answer?.value).toHaveLength(1);
        });

        it('are refreshed by the worker while Core answers', async () => {
            await db().deleteFrom('core_cache').execute();
            offline();
            expect(await refreshCoreCache()).toBe(0);
            online();
            expect(await refreshCoreCache()).toBe(2);
            expect(await refreshCoreCache()).toBe(0);
            const keys = (await db().selectFrom('core_cache').select('cache_key').orderBy('cache_key').execute()).map((r) => r.cache_key);
            expect(keys).toEqual([`modules:${accountId}`, 'plans']);
        });
    });

    describe('live-only pages', () => {
        it('say they need the internet on a desktop without it', async () => {
            const owner = await w.as(w.owner);
            offline();
            const page = await owner.page('/lab/orders');
            expect(page.status).toBe(503);
            expect(page.body.props).toMatchObject({ status: 503, message: NEEDS_INTERNET_MESSAGE });
            expect((await owner.page('/app/inbox')).status).toBe(503);
            const json = await owner.post('/settings/wallet/topup', { amount: 100000 });
            expect(json.status).toBe(503);
            expect(json.body.message).toBe(NEEDS_INTERNET_MESSAGE);
        });

        it('run as before on the cloud edition or with internet', async () => {
            const owner = await w.as(w.owner);
            config.edition = 'cloud';
            offline();
            expect((await owner.page('/lab/orders')).status).not.toBe(503);
            config.edition = 'desktop';
            online();
            expect((await owner.page('/lab/orders')).status).not.toBe(503);
        });
    });
});
