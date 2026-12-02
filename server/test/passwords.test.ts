import { assetVersion } from '../src/http/inertia.js';
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { setPassword } from '../src/domain/identity/passwords.js';
import { World, xsrf } from './world.js';

describe('sign-in with a password', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        await setPassword(w.reception.id, 'reception-pass-1');
    });

    const login = async (mobile: string, password: string) => {
        const agent = request.agent(w.app);
        await agent.get('/login').expect(200);
        const res = await agent.post('/login/password').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile, password });
        return { agent, res };
    };

    it('signs in with the right password only, and audits how', async () => {
        const wrong = await login('09120000002', 'reception-pass-2');
        expect(wrong.res.status).toBe(422);
        expect(wrong.res.body.errors.password).toBeTruthy();
        // A number without a password, or with no account, gets the same answer.
        expect((await login('09120000003', 'reception-pass-1')).res.body.errors.password).toBe(wrong.res.body.errors.password);
        expect((await login('09129999999', 'reception-pass-1')).res.body.errors.password).toBe(wrong.res.body.errors.password);
        const ok = await login('۰۹۱۲۰۰۰۰۰۰۲', 'reception-pass-1');
        expect([302, 303]).toContain(ok.res.status);
        expect((await ok.agent.get('/').set('X-Inertia', 'true')).body.props.auth.clinic.role).toBe('reception');
        const a = await db().selectFrom('audit_logs').select(['data']).where('action', '=', 'auth.login').where('user_id', '=', w.reception.id).executeTakeFirstOrThrow();
        expect((typeof a.data === 'string' ? JSON.parse(a.data) : a.data).method).toBe('password');
    });

    it('stops guessing after repeated failures', async () => {
        await setPassword(w.finance.id, 'finance-pass-1');
        for (let i = 0; i < 8; i++) await login('09120000004', `guess-${i}-xx`);
        const right = await login('09120000004', 'finance-pass-1');
        expect(right.res.status).toBe(422);
        expect(right.res.body.errors.password).toContain('تلاش');
    });

    it('lets the owner set a password for staff who work only in this clinic', async () => {
        const owner = await w.as(w.owner);
        const assistant = await db().selectFrom('staff').select(['id']).where('user_id', '=', w.assistant.id).executeTakeFirstOrThrow();
        const short = await owner.put(`/settings/staff/${assistant.id}`, { role: 'assistant', password: 'short' });
        expect(short.body.errors.password).toBeTruthy();
        expect([302, 303]).toContain((await owner.put(`/settings/staff/${assistant.id}`, { role: 'assistant', password: 'assistant-pass-1' })).status);
        expect([302, 303]).toContain((await login('09120000003', 'assistant-pass-1')).res.status);
        // An empty password keeps the current one.
        await owner.put(`/settings/staff/${assistant.id}`, { role: 'assistant', password: '' });
        expect([302, 303]).toContain((await login('09120000003', 'assistant-pass-1')).res.status);
        const list = await owner.page('/settings/staff');
        expect(list.body.props.staff.find((s: { mobile: string }) => s.mobile === '09120000003').has_password).toBeTruthy();
    });

    it('refuses to set the password of someone who also works in another clinic', async () => {
        // The other clinic's owner joins clinic A as a clinician.
        await addStaff(await w.user(w.owner), { name: 'دکتر نوری', mobile: w.otherOwner.mobile, role: 'clinician' });
        const staff = await db().selectFrom('staff').select('id').where('user_id', '=', w.otherOwner.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        const r = await (await w.as(w.owner)).put(`/settings/staff/${staff.id}`, { role: 'clinician', password: 'takeover-pass-1' });
        expect(r.status).toBe(422);
        expect(r.body.errors.password).toBeTruthy();
        const u = await db().selectFrom('users').select('password_hash').where('id', '=', w.otherOwner.id).executeTakeFirstOrThrow();
        expect(u.password_hash).toBeNull();
    });

    it('changes one’s own password, asking for the current one', async () => {
        const signedIn = await login('09120000002', 'reception-pass-1');
        expect([302, 303]).toContain(signedIn.res.status);
        const other = signedIn.agent;
        expect((await other.get('/account').set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion())).status).toBe(200);
        const me = await w.as(w.reception);
        expect((await me.page('/account')).body.component).toBe('Account');
        const wrong = await me.put('/account/password', { current: 'nope-nope-1', password: 'reception-pass-9', confirm: 'reception-pass-9' });
        expect(wrong.body.errors.current).toBeTruthy();
        const mismatch = await me.put('/account/password', { current: 'reception-pass-1', password: 'reception-pass-9', confirm: 'reception-pass-8' });
        expect(mismatch.body.errors.confirm).toBeTruthy();
        expect([302, 303]).toContain((await me.put('/account/password', { current: 'reception-pass-1', password: 'reception-pass-9', confirm: 'reception-pass-9' })).status);
        // The other browser is signed out; this one stays (security audit 2026-11-09).
        expect((await me.page('/account')).body.component).toBe('Account');
        expect((await other.get('/account').set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion())).status).not.toBe(200);
        expect((await login('09120000002', 'reception-pass-1')).res.status).toBe(422);
        expect([302, 303]).toContain((await login('09120000002', 'reception-pass-9')).res.status);
    });

    it('works with SMS turned off; codes are refused for staff and patients', async () => {
        const before = config.smsDriver;
        (config as { smsDriver: string }).smsDriver = 'off';
        try {
            const agent = request.agent(w.app);
            const page = await agent.get('/login').set('X-Inertia', 'true');
            expect(page.body.props.sms).toBe(false);
            const code = await agent.post('/login/code').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: '09120000002' });
            expect(code.status).toBe(422);
            const portal = await agent.post('/portal/login/code').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: '09350000000' });
            expect(portal.status).toBe(422);
            expect([302, 303]).toContain((await login('09120000002', 'reception-pass-9')).res.status);
        } finally {
            (config as { smsDriver: string }).smsDriver = before;
        }
    });
});
