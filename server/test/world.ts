import { setPolicy } from '../src/domain/policies/policies.js';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import request from 'supertest';
import { db } from '../src/db/index.js';
import { resetAppUsageSweep } from '../src/domain/app/usage.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { loadAuthUser, type AuthUser } from '../src/domain/identity/users.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { createClinic } from '../src/domain/system/install.js';
import { createApp, resetInstalledFlag } from '../src/http/app.js';
import { resetLoginThrottle } from '../src/http/controllers/auth.js';
import { assetVersion } from '../src/http/inertia.js';
import { addDays, localDate, weekday } from '../src/lib/time.js';
import { BRANCHES } from '../src/domain/services/branches.js';
import { resetWorkerDatabase } from './testDatabase.js';

/**
 * The starter's orthodontic treatments published as they were before decisions/0301 (which leaves them drafts until
 * the clinic prices them), so suites that start `ortho_fixed` or `ortho_aligner` keep testing their own rule. The
 * draft is flipped in place, as the starter used to insert it published; its path is already its own and published.
 */
export async function publishStarterTreatments(clinicId: number): Promise<void> {
    const drafts = await db()
        .selectFrom('service_versions as v')
        .innerJoin('services as s', 's.id', 'v.service_id')
        .select(['v.id', 'v.service_id', 'v.created_by'])
        .where('v.clinic_id', '=', clinicId)
        .where('v.status', '=', 'draft')
        .where('s.code', 'in', ['ortho_fixed', 'ortho_aligner'])
        .where('s.current_version_id', 'is', null)
        .execute();
    for (const d of drafts) {
        await db().updateTable('service_versions').set({ status: 'published', published_by: d.created_by, published_at: new Date() }).where('id', '=', d.id).execute();
        await db().updateTable('services').set({ current_version_id: d.id }).where('id', '=', d.service_id).execute();
    }
}

/**
 * The state of a freshly migrated database, and the in-process flags and throttles that go with an empty one.
 * The tables come back from the run's template (testDatabase.ts, decisions/0310) instead of a replay of every
 * migration, which made each file wait about two seconds.
 */
export async function freshDatabase(): Promise<void> {
    await resetWorkerDatabase();
    resetInstalledFlag();
    resetLoginThrottle();
    resetAppUsageSweep();
}

export interface Person {
    id: number;
    mobile: string;
}

export function xsrf(agent: ReturnType<typeof request.agent>): string {
    const jar = (agent as unknown as { jar: { getCookie(name: string, access: unknown): { value: string } | undefined } }).jar;
    const cookie = jar.getCookie('XSRF-TOKEN', { domain: '127.0.0.1', path: '/', secure: false, script: false });
    return cookie ? decodeURIComponent(cookie.value) : '';
}

/** The next day (at least `after` days ahead) falling on the weekday; 6 = Saturday, a default working day. */
export function nextWeekday(wd: number, after = 2): string {
    let d = addDays(localDate(), after);
    while (weekday(d) !== wd) d = addDays(d, 1);
    return d;
}

/**
 * Two clinics from the starter set. Clinic A: owner-orthodontist, reception, assistant, finance.
 * Clinic B: its own owner, to prove nothing crosses between clinics.
 */
export class World {
    app: Express = createApp();
    clinicId!: number;
    otherClinicId!: number;
    owner!: Person;
    reception!: Person;
    assistant!: Person;
    finance!: Person;
    otherOwner!: Person;
    clinicianStaffId!: number;
    private agents = new Map<number, ReturnType<typeof request.agent>>();

    /**
     * Let the main clinic work in every branch of dentistry (decisions/0280) without the switch's side effects,
     * for tests of the ready treatments of every branch.
     */
    async allBranches(): Promise<void> {
        await db().updateTable('clinics').set({ branches: JSON.stringify(Object.keys(BRANCHES)) }).where('id', '=', this.clinicId).execute();
    }

    static async build(): Promise<World> {
        await freshDatabase();
        const w = new World();
        const a = await createClinic({ clinic_name: 'مطب نمونه', owner_name: 'دکتر سارا احمدی', owner_mobile: '09120000001', owner_is_clinician: true }, { platformAdmin: true });
        await publishStarterTreatments(a.clinicId);
        w.clinicId = a.clinicId;
        w.owner = { id: a.userId, mobile: '09120000001' };
        w.clinicianStaffId = (await db().selectFrom('staff').select('id').where('user_id', '=', a.userId).where('clinic_id', '=', a.clinicId).executeTakeFirstOrThrow()).id;
        const ownerUser = (await loadAuthUser(a.userId, a.clinicId))!;
        for (const [role, mobile] of [['reception', '09120000002'], ['assistant', '09120000003'], ['finance', '09120000004']] as const) {
            await addStaff(ownerUser, { name: role, mobile, role });
            const u = await db().selectFrom('users').select('id').where('mobile', '=', mobile).executeTakeFirstOrThrow();
            w[role] = { id: u.id, mobile };
        }
        // Most suites check in bare test patients, who are consultees without an OPG; the first-visit
        // document rule (decisions/0136) is tested on its own in consulteeDocs.test.ts.
        await setPolicy(w.clinicId, 'clinic', 0, 'consultee.documents', { mode: 'off', kinds: ['opg'] }, a.userId);
        const b = await createClinic({ clinic_name: 'مطب دیگر', owner_name: 'دکتر کامران نوری', owner_mobile: '09120000009', owner_is_clinician: true });
        await publishStarterTreatments(b.clinicId);
        w.otherClinicId = b.clinicId;
        w.otherOwner = { id: b.userId, mobile: '09120000009' };
        return w;
    }

    /** The domain view of a person in a clinic (defaults to clinic A). */
    async user(p: Person, clinicId = this.clinicId): Promise<AuthUser> {
        return (await loadAuthUser(p.id, clinicId))!;
    }

    async patient(clinicId = this.clinicId, name = 'مینا'): Promise<number> {
        const r = await db().insertInto('patients').values({ clinic_id: clinicId, first_name: name, last_name: 'کریمی', mobile: '09350000000', birth_date: '2010-05-01' }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    }

    async typeId(code: string, clinicId = this.clinicId): Promise<number> {
        return (await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('code', '=', code).executeTakeFirstOrThrow()).id;
    }

    async serviceId(code: string, clinicId = this.clinicId): Promise<number> {
        return (await db().selectFrom('services').select('id').where('clinic_id', '=', clinicId).where('code', '=', code).executeTakeFirstOrThrow()).id;
    }

    /** The open stage of a patient's treatment. */
    async openStage(patientId: number) {
        return db()
            .selectFrom('stage_instances as s')
            .innerJoin('process_instances as i', 'i.id', 's.instance_id')
            .select(['s.id', 's.stage_key', 's.window_from', 's.window_to', 's.iteration'])
            .where('i.patient_id', '=', patientId)
            .where('s.status', '=', 'active')
            .orderBy('s.id', 'desc')
            .executeTakeFirstOrThrow();
    }

    /** A signed-in browser session (OTP login through the app). */
    async as(p: Person) {
        let agent = this.agents.get(p.id);
        if (!agent) {
            agent = request.agent(this.app);
            await agent.get('/login').expect(200);
            await db().updateTable('otp_codes').set({ created_at: new Date(Date.now() - 3600_000) }).where('mobile', '=', p.mobile).execute();
            await agent.post('/login/code').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: p.mobile }).expect((r) => assert.ok([302, 303].includes(r.status), `code: ${r.status}`));
            await db().updateTable('otp_codes').set({ created_at: new Date(Date.now() - 3600_000) }).where('mobile', '=', p.mobile).execute();
            const res = await agent.post('/login').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: p.mobile, code: lastLoggedCode.get(p.mobile) });
            assert.ok([302, 303].includes(res.status), `login as ${p.mobile}: ${res.status} ${JSON.stringify(res.body)}`);
            this.agents.set(p.id, agent);
        }
        const a = agent;
        const send = (method: 'post' | 'put' | 'delete', url: string, data: object = {}) => a[method](url).set('X-XSRF-TOKEN', xsrf(a)).set('Accept', 'application/json').send(data);
        return {
            page: (url: string) => a.get(url).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion()),
            json: (url: string) => a.get(url).set('Accept', 'application/json'),
            post: (url: string, data?: object) => send('post', url, data),
            put: (url: string, data?: object) => send('put', url, data),
            delete: (url: string, data?: object) => send('delete', url, data),
            raw: (url: string, body: Buffer, type = 'application/octet-stream') => a.post(url).set('X-XSRF-TOKEN', xsrf(a)).set('Accept', 'application/json').set('Content-Type', type).send(body),
            get: (url: string) => a.get(url),
            /** A form sent the way the browser's Inertia sends it: a validation error comes back as a redirect with `errors` in the session. */
            inertia: (method: 'post' | 'put', url: string, data: object = {}) => a[method](url).set('X-XSRF-TOKEN', xsrf(a)).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion()).send(data),
        };
    }

    guest() {
        return request(this.app);
    }
}
