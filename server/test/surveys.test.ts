import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { convertLead, runLeadFollowUps } from '../src/domain/crm/leads.js';
import { sendSurveys } from '../src/domain/crm/surveys.js';
import { assetVersion } from '../src/http/inertia.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World, xsrf } from './world.js';

/** «نظرسنجی»، «معرفی دوستان» and lead follow-up until treatment (decisions/0112). */
describe('surveys and referrals', () => {
    let w: World;
    const today = localDate();
    beforeAll(async () => {
        w = await World.build();
        const core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(config.core as { url: string; clientId: string; clientSecret: string }, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
    });
    const completedVisit = async (patient: number) => {
        const at = zonedInstant(today, 9 * 60);
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: today, starts_at: at, ends_at: new Date(at.getTime() + 1200_000), status: 'completed', source: 'staff' }).execute();
    };
    const browser = () => {
        const b = request.agent(w.app);
        return {
            page: (url: string) => b.get(url).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion()),
            post: (url: string, data: object) => b.post(url).set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send(data),
        };
    };

    it('asks once in the interval, gives the owner a call task for a low score, and offers a referral after a good one', async () => {
        const happy = await w.patient(w.clinicId, 'شاد');
        await db().updateTable('patients').set({ mobile: '09351118001' }).where('id', '=', happy).execute();
        await completedVisit(happy);
        expect(await sendSurveys(w.clinicId)).toBeGreaterThan(0);
        expect(await sendSurveys(w.clinicId)).toBe(0);
        const s = await db().selectFrom('surveys').select('id').where('patient_id', '=', happy).executeTakeFirstOrThrow();
        const row = await db().selectFrom('notifications').select('title').where('event', '=', 'survey.requested').where('recipient', '=', `p:${happy}`).executeTakeFirstOrThrow();
        const token = row.title.match(/\/s\/([\w.-]+)/)![1];
        expect(token.startsWith(`${s.id}.`)).toBe(true);

        const b = browser();
        expect((await b.page(`/s/${token}`)).body.props.state).toBe('open');
        expect((await b.post(`/s/${token}`, { score: 5, comment: 'عالی' })).status).toBe(303);
        expect((await b.post(`/s/${token}`, { score: 5 })).status).toBe(422);
        const after = (await b.page(`/s/${token}`)).body.props;
        expect(after.state).toBe('answered');
        expect(after.referral).toMatch(/\/i\/\d+\./);

        // The friend's form makes a lead with the patient as the one who referred them.
        const ref = after.referral.split('/i/')[1];
        const f = browser();
        expect((await f.page(`/i/${ref}`)).status).toBe(200);
        expect((await f.post(`/i/${ref}`, { name: 'دوست شاد', mobile: '09351118002' })).status).toBe(303);
        expect((await f.post(`/i/${ref}`, { name: 'دوست شاد', mobile: '09351118002' })).status).toBe(303);
        const leads = await db().selectFrom('leads').select(['source', 'referred_by_patient_id']).where('mobile', '=', '09351118002').execute();
        expect(leads).toEqual([{ source: 'referral', referred_by_patient_id: happy }]);

        const sad = await w.patient(w.clinicId, 'دلخور');
        await db().updateTable('patients').set({ mobile: '09351118003' }).where('id', '=', sad).execute();
        await completedVisit(sad);
        await sendSurveys(w.clinicId);
        const t2 = (await db().selectFrom('notifications').select('title').where('event', '=', 'survey.requested').where('recipient', '=', `p:${sad}`).executeTakeFirstOrThrow()).title.match(/\/s\/([\w.-]+)/)![1];
        const b2 = browser();
        await b2.page(`/s/${t2}`);
        expect((await b2.post(`/s/${t2}`, { score: 2, comment: 'دیر شد' })).status).toBe(303);
        // Work, not news (decisions/0300): a call task for the manager, and the sealed comment stays off it.
        const low = await db().selectFrom('tasks').select(['assignee_role', 'title', 'body']).where('patient_id', '=', sad).where('source_ref', 'like', 'survey:%:low').execute();
        expect(low).toEqual([expect.objectContaining({ assignee_role: 'owner' })]);
        expect(`${low[0].title} ${low[0].body}`).not.toContain('دیر شد');
        const report = (await (await w.as(w.owner)).page('/surveys')).body.props;
        expect(report).toMatchObject({ answered: 2, average: 3.5, referrals: { leads: 1, won: 0 } });
    });

    it('follows a lead on its day and closes it when the patient starts treatment', async () => {
        const owner = await w.as(w.owner);
        await owner.post('/leads', { name: 'پیگیر', mobile: '09351118009', source: 'phone' });
        const lead = await db().selectFrom('leads').select('id').where('mobile', '=', '09351118009').executeTakeFirstOrThrow();
        await db().updateTable('leads').set({ next_follow_up_on: addDays(today, -1) }).where('id', '=', lead.id).execute();
        expect(await runLeadFollowUps(w.clinicId)).toBeGreaterThan(0);
        expect(await runLeadFollowUps(w.clinicId)).toBe(0);

        const patient = await w.patient(w.clinicId, 'پیگیر');
        await db().updateTable('patients').set({ mobile: '09351118009' }).where('id', '=', patient).execute();
        // The same mobile is not enough: the desk links the lead to the record (decisions/0264).
        await convertLead(await w.user(w.owner), lead.id, { patient_id: patient });
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        expect((await db().selectFrom('leads').select('status').where('id', '=', lead.id).executeTakeFirstOrThrow()).status).not.toBe('won');
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), form: { jaw: 'both', bracket: 'metal', months: '18' } });
        expect((await db().selectFrom('leads').select(['status', 'patient_id']).where('id', '=', lead.id).executeTakeFirstOrThrow())).toEqual({ status: 'won', patient_id: patient });
        // The day's follow-up task (decisions/0300) closes with the treatment's start.
        expect(await db().selectFrom('tasks').select('status').where('source_ref', '=', `lead:${lead.id}:follow`).execute()).toEqual([{ status: 'done' }]);
    });
});
