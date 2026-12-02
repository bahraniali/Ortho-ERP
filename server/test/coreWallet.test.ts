import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { clinicWallet, CoreApiError, sendClinicMessage } from '../src/domain/messaging/core.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** The clinic's wallet in Ortho Core and sending through it (decisions/0008), against a fake Core. */
describe('messaging through Ortho Core', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    const connect = async () => (await w.as(w.owner)).post('/settings/messaging/connect');
    const accountOf = async (clinicId: number) => (await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicId).executeTakeFirstOrThrow()).core_account_id;

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    it('is off while the clinic has no Core client settings', async () => {
        Object.assign(settings, { url: '', clientId: '', clientSecret: '' });
        expect(await clinicWallet(w.clinicId)).toEqual({ state: 'off' });
        const res = await connect();
        expect(res.status).toBe(422);
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
    });

    it('needs the connecting person linked to a Core account, linking them through /users/ensure', async () => {
        expect(await clinicWallet(w.clinicId)).toEqual({ state: 'not_connected' });
        // Core refuses to make accounts for this client: no link, no wallet.
        core.api.canAuthenticate = false;
        const res = await connect();
        core.api.canAuthenticate = true;
        expect(res.status).toBe(422);
        expect(res.body.errors.core).toContain('به ارتو وصل نشد');
        expect(core.api.accounts.size).toBe(0);
        // Allowed: the owner gets (or keeps) their Core person and is linked here (decisions/0031).
        const sub = (await db().selectFrom('users').select('platform_sub').where('id', '=', w.owner.id).executeTakeFirstOrThrow()).platform_sub;
        expect(sub).toBeNull();
    });

    it('opens one account per clinic, owned by the connecting person, and shows its balance', async () => {
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        expect([302, 303]).toContain((await connect()).status);
        expect([302, 303]).toContain((await connect()).status);
        expect(core.api.accounts.size).toBe(1);
        const [account] = core.api.accounts.values();
        expect(account).toMatchObject({ external_ref: String(w.clinicId), name: 'مطب نمونه', owner: 'sub-owner' });
        expect(await accountOf(w.clinicId)).toBe(account.id);
        expect(await accountOf(w.otherClinicId)).toBeNull();

        account.balance_rials = 5000;
        const page = await (await w.as(w.owner)).page('/settings/messaging');
        expect(page.body.component).toBe('Settings/Messaging');
        expect(page.body.props.wallet).toMatchObject({ state: 'connected', account: { balance_rials: 5000 } });
    });

    it('tops the wallet up from the clinic and comes back to it', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/wallet/topup', { amount: '۵۰۰۰' })).body.errors.amount).toBeTruthy();
        const start = await owner.post('/settings/wallet/topup', { amount: '۵۰٬۰۰۰' });
        expect(start.status).toBe(303);
        expect(start.headers.location).toMatch(/^https:\/\/gateway\.example\/pay\//);
        expect(core.api.topups.at(-1)).toMatchObject({ amount: 50_000, sub: 'sub-owner', return_url: `${config.appUrl}/settings/wallet/return` });
        const back = await owner.get('/settings/wallet/return?topup=paid');
        expect(back.headers.location).toBe('/settings/messaging');
        expect((await (await w.as(w.reception)).post('/settings/wallet/topup', { amount: 50_000 })).status).toBe(403);
    });

    it('is a settings page: reception may not open or connect it', async () => {
        const reception = await w.as(w.reception);
        expect((await reception.page('/settings/messaging')).status).toBe(403);
        expect((await reception.post('/settings/messaging/connect')).status).toBe(403);
    });

    it('sends from the clinic wallet once per key, and reports an empty wallet', async () => {
        const first = await sendClinicMessage(w.clinicId, { to: '09350000000', text: 'یادآوری نوبت', key: 'appointment-1-reminder' });
        const again = await sendClinicMessage(w.clinicId, { to: '09350000000', text: 'یادآوری نوبت', key: 'appointment-1-reminder' });
        expect(again.message.id).toBe(first.message.id);
        expect(again.balance_rials).toBe(4000);
        expect([...core.api.messages.keys()]).toEqual([`clinic-${w.clinicId}-appointment-1-reminder`]);

        for (const n of [2, 3, 4, 5]) await sendClinicMessage(w.clinicId, { to: '09350000000', text: 'x', key: `k-${n}` });
        const empty = await sendClinicMessage(w.clinicId, { to: '09350000000', text: 'x', key: 'k-6' }).catch((e: unknown) => e);
        expect(empty).toBeInstanceOf(CoreApiError);
        expect(empty).toMatchObject({ status: 402, code: 'insufficient_balance' });
    });

    it('refuses to send for a clinic that never connected', async () => {
        await expect(sendClinicMessage(w.otherClinicId, { to: '09350000000', text: 'x', key: 'k' })).rejects.toThrow('وصل نشده');
    });

    it('shows Core refusing messaging, and Core being down, without failing the page', async () => {
        core.api.canMessage = false;
        const refused = await clinicWallet(w.clinicId);
        expect(refused.state).toBe('unreachable');
        core.api.canMessage = true;

        settings.url = 'http://127.0.0.1:9';
        expect((await clinicWallet(w.clinicId)).state).toBe('unreachable');
        settings.url = core.url;
    });
});
