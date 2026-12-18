import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { fakeAccounts } from '../src/domain/lab/fake/patients.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { signAppToken } from '../src/http/appApi.js';
import { World } from './world.js';

/** «شماره عوض شد» (decisions/0392, owner's D5 2026-12-18). */
let w: World;
beforeAll(async () => {
    w = await World.build();
    fakeLab.reset();
});

const NEW = '09121239001';
const record = (id: number) => db().selectFrom('patients').select(['mobile', 'app_account_id']).where('id', '=', id).executeTakeFirstOrThrow();

describe('«شماره عوض شد»', () => {
    it('proves the new number by a code, moves the app account, cancels old links, and audits without numbers or codes', async () => {
        const patient = await w.patient(w.clinicId, 'نیکا');
        const owner = await w.as(w.owner);
        await owner.post(`/patients/${patient}/app`, { treatment_type: 'fixed' }).expect(303);
        const account = (await record(patient)).app_account_id!;
        await db().insertInto('payment_links').values({ clinic_id: w.clinicId, patient_id: patient, amount: 100_000, status: 'open', channel: 'sms', notice_id: null, expires_at: new Date(Date.now() + 86400_000), opened_at: null, paid_at: null, payment_id: null, created_by: w.owner.id, cancelled_by: null, cancelled_at: null }).execute();
        await db().insertInto('web_sessions').values({ session_id: 'old-portal', expires: Math.floor(Date.now() / 1000) + 3600, data: JSON.stringify({ cookie: {}, portal: { mobile: '09350000000', clinicId: w.clinicId } }) }).execute();

        // The form cannot change an app patient's number behind the app's back.
        const viaForm = await owner.put(`/patients/${patient}`, { first_name: 'نیکا', last_name: 'کریمی', mobile: NEW });
        expect(viaForm.status).toBe(422);
        expect(viaForm.body.errors.mobile).toContain('شماره عوض شد');

        // Only with the right; the same number or a bad one is refused.
        expect((await (await w.as(w.assistant)).post(`/patients/${patient}/mobile/code`, { mobile: NEW })).status).toBe(403);
        expect((await owner.post(`/patients/${patient}/mobile/code`, { mobile: '09350000000' })).status).toBe(422);
        expect((await owner.post(`/patients/${patient}/mobile/code`, { mobile: '123' })).status).toBe(422);

        lastLoggedCode.delete(NEW);
        await owner.post(`/patients/${patient}/mobile/code`, { mobile: NEW }).expect(303);
        const code = lastLoggedCode.get(NEW)!;
        expect(code).toMatch(/^\d{5}$/);
        // A wrong code changes nothing.
        const wrong = await owner.post(`/patients/${patient}/mobile`, { mobile: NEW, code: code === '11111' ? '22222' : '11111' });
        expect(wrong.status).toBe(422);
        expect(wrong.body.errors.code).toBeTruthy();
        expect((await record(patient)).mobile).toBe('09350000000');

        await owner.post(`/patients/${patient}/mobile`, { mobile: NEW, code }).expect(303);
        expect(await record(patient)).toEqual({ mobile: NEW, app_account_id: account });
        // The lab heard of it (contract (d)), keyed now by the new number.
        const acc = fakeAccounts().get(NEW)!;
        expect(acc.account_id).toBe(account);
        expect(acc.log.at(-1)).toEqual({ method: 'PUT', path: `/patients/${account}/mobile`, body: { mobile: NEW } });
        expect(fakeAccounts().has('09350000000')).toBe(false);
        expect((await db().selectFrom('payment_links').select('status').where('patient_id', '=', patient).executeTakeFirstOrThrow()).status).toBe('cancelled');
        expect(await db().selectFrom('web_sessions').select('session_id').where('session_id', '=', 'old-portal').execute()).toEqual([]);

        const log = await db().selectFrom('audit_logs').select(['data', 'user_id']).where('action', '=', 'patient.mobile_changed').where('subject_id', '=', patient).executeTakeFirstOrThrow();
        expect(log.user_id).toBe(w.owner.id);
        const data = JSON.stringify(log.data);
        expect(readJson(log.data, {})).toEqual({ proof: 'sms_code', app: 'moved', pay_links_cancelled: 1, sessions_ended: 1 });
        expect(data).not.toContain(NEW);
        expect(data).not.toContain(code);

        // The bridge serves the account with the new number as before.
        const auth = `Bearer ${signAppToken({ clinic_id: w.clinicId, account_id: account, mobile: NEW }, 'test-lab-secret')}`;
        expect((await request(w.app).get('/api/app/v1/people').set('Authorization', auth)).status).toBe(200);
    });

    it('never takes a code sent for another record', async () => {
        const a = await w.patient(w.clinicId, 'آرین');
        const b = await w.patient(w.clinicId, 'آرمان');
        const owner = await w.as(w.owner);
        const mobile = '09121239002';
        lastLoggedCode.delete(mobile);
        await owner.post(`/patients/${a}/mobile/code`, { mobile }).expect(303);
        const code = lastLoggedCode.get(mobile)!;
        expect((await owner.post(`/patients/${b}/mobile`, { mobile, code })).status).toBe(422);
        // Another clinic cannot reach the record at all.
        expect((await (await w.as(w.otherOwner)).post(`/patients/${a}/mobile`, { mobile, code })).status).toBe(404);
        expect((await record(b)).mobile).toBe('09350000000');
        await owner.post(`/patients/${a}/mobile`, { mobile, code }).expect(303);
        expect((await record(a)).mobile).toBe(mobile);
    });

    it('clears the app link when the lab cannot be told, so the old number loses the record', async () => {
        const patient = await w.patient(w.clinicId, 'پویا');
        const owner = await w.as(w.owner);
        await owner.post(`/patients/${patient}/app`, { treatment_type: 'fixed' }).expect(303);
        const account = (await record(patient)).app_account_id!;
        // The lab forgot the account (as if another doctor's): it answers 404, the clinic unlinks here.
        fakeAccounts().forEach((acc) => { if (acc.account_id === account) acc.clinic_id = null; });
        const mobile = '09121239003';
        lastLoggedCode.delete(mobile);
        await owner.post(`/patients/${patient}/mobile/code`, { mobile }).expect(303);
        await owner.post(`/patients/${patient}/mobile`, { mobile, code: lastLoggedCode.get(mobile) }).expect(303);
        expect(await record(patient)).toEqual({ mobile, app_account_id: null });
        const log = await db().selectFrom('audit_logs').select('data').where('action', '=', 'patient.mobile_changed').where('subject_id', '=', patient).executeTakeFirstOrThrow();
        expect(readJson<{ app?: string }>(log.data, {}).app).toBe('unlinked');
    });

    it('keeps the old number when the lab cannot be reached, so no phone stays signed in to the account', async () => {
        const patient = await w.patient(w.clinicId, 'نیما');
        const owner = await w.as(w.owner);
        await owner.post(`/patients/${patient}/app`, { treatment_type: 'fixed' }).expect(303);
        const before = await record(patient);
        const mobile = '09121239004';
        lastLoggedCode.delete(mobile);
        await owner.post(`/patients/${patient}/mobile/code`, { mobile }).expect(303);
        const driver = config.lab.driver;
        (config.lab as { driver: string }).driver = 'off';
        try {
            const res = await owner.post(`/patients/${patient}/mobile`, { mobile, code: lastLoggedCode.get(mobile) });
            expect(res.status).toBe(422);
        } finally {
            (config.lab as { driver: string }).driver = driver;
        }
        expect(await record(patient)).toEqual(before);
    });

    it('asks for the patient in person where the server sends no SMS', async () => {
        const before = config.smsDriver;
        (config as { smsDriver: string }).smsDriver = 'off';
        try {
            const patient = await w.patient(w.clinicId, 'رها');
            const owner = await w.as(w.owner);
            expect((await owner.page(`/patients/${patient}`).expect(200)).body.props.mobile_change).toEqual({ by_code: false });
            const refused = await owner.post(`/patients/${patient}/mobile`, { mobile: '09121239004' });
            expect(refused.status).toBe(422);
            expect(refused.body.errors.in_person).toBeTruthy();
            await owner.post(`/patients/${patient}/mobile`, { mobile: '09121239004', in_person: true }).expect(303);
            expect((await record(patient)).mobile).toBe('09121239004');
            const log = await db().selectFrom('audit_logs').select('data').where('action', '=', 'patient.mobile_changed').where('subject_id', '=', patient).executeTakeFirstOrThrow();
            expect(readJson<{ proof?: string }>(log.data, {}).proof).toBe('in_person');
        } finally {
            (config as { smsDriver: string }).smsDriver = before;
        }
    });
});
