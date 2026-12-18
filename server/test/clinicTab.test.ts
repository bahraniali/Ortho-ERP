import assert from 'node:assert/strict';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { CLINIC_CHANGED_MESSAGE } from '../src/http/clinicTab.js';
import { resetLoginThrottle } from '../src/http/controllers/auth.js';
import { assetVersion } from '../src/http/inertia.js';
import { World, xsrf } from './world.js';

/** The clinic of a browser tab (decisions/0388): a write from a tab drawn for another clinic is refused. */
describe('clinic per tab', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        // The owner of clinic A also manages clinic B.
        await db().insertInto('staff').values({ clinic_id: w.otherClinicId, user_id: w.owner.id, role: 'owner', is_clinician: 1, color: '#6366f1' }).execute();
    });

    /** A fresh browser signed in by SMS code, as the person would. */
    const signIn = async (mobile: string) => {
        resetLoginThrottle();
        const b = request.agent(w.app);
        await b.get('/login').expect(200);
        await db().updateTable('otp_codes').set({ created_at: new Date(Date.now() - 3600_000) }).where('mobile', '=', mobile).execute();
        await b.post('/login/code').set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send({ mobile });
        const res = await b.post('/login').set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send({ mobile, code: lastLoggedCode.get(mobile) });
        assert.ok([302, 303].includes(res.status), `login: ${res.status}`);
        return b;
    };
    const page = (b: ReturnType<typeof request.agent>, url: string) => b.get(url).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
    const clinicOfPage = async (b: ReturnType<typeof request.agent>) => (await page(b, '/')).body.props.auth.clinic.id as number;
    const accounts = () => db().selectFrom('bank_accounts').select(['clinic_id', 'title']).orderBy('id').execute();

    it('refuses a write from a tab drawn for another clinic, reloads it, and writes nothing', async () => {
        const b = await signIn(w.owner.mobile);
        await b.post('/clinic/switch').set('X-XSRF-TOKEN', xsrf(b)).send({ clinic_id: w.clinicId });
        expect(await clinicOfPage(b)).toBe(w.clinicId);
        // Tab 1 was drawn for A; tab 2 switches the session to B.
        await b.post('/clinic/switch').set('X-XSRF-TOKEN', xsrf(b)).set('X-Clinic', String(w.clinicId)).send({ clinic_id: w.otherClinicId });
        expect(await clinicOfPage(b)).toBe(w.otherClinicId);

        const before = await accounts();
        const inertia = await b.post('/bank-accounts').set('X-XSRF-TOKEN', xsrf(b)).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion()).set('Referer', 'http://localhost/cheques').set('X-Clinic', String(w.clinicId)).send({ title: 'حساب جا‌مانده', bank: 'ملت' });
        expect(inertia.status).toBe(409);
        expect(inertia.headers['x-inertia-location']).toBe('/cheques');
        const json = await b.post('/bank-accounts').set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').set('X-Clinic', String(w.clinicId)).send({ title: 'حساب جا‌مانده', bank: 'ملت' });
        expect(json.status).toBe(409);
        expect(json.body).toEqual({ message: CLINIC_CHANGED_MESSAGE, clinic_changed: true });
        expect(await accounts()).toEqual(before);
        // The reloaded page says why.
        expect((await page(b, '/')).body.props.flash.error).toBe(CLINIC_CHANGED_MESSAGE);

        // A tab that shows B, or a client that names no clinic, writes as before.
        expect([302, 303]).toContain((await b.post('/bank-accounts').set('X-XSRF-TOKEN', xsrf(b)).set('X-Clinic', String(w.otherClinicId)).send({ title: 'حساب ب', bank: 'ملت' })).status);
        expect((await accounts()).at(-1)).toEqual({ clinic_id: w.otherClinicId, title: 'حساب ب' });
    });

    it('opens the clinic the person used last at the next sign-in, not the first by name', async () => {
        const b = await signIn(w.owner.mobile);
        expect(await clinicOfPage(b)).toBe(w.otherClinicId);
        await b.post('/clinic/switch').set('X-XSRF-TOKEN', xsrf(b)).send({ clinic_id: w.clinicId });
        expect(await clinicOfPage(await signIn(w.owner.mobile))).toBe(w.clinicId);
        // A clinic the person left falls back to the first by name.
        await db().updateTable('users').set({ last_clinic_id: 999_999 }).where('id', '=', w.owner.id).execute();
        expect((await page(await signIn(w.owner.mobile), '/')).body.props.auth.clinic).toBeTruthy();
    });
});
