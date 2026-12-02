import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { open } from '../src/lib/crypto.js';
import { World, xsrf } from './world.js';

/** «فرم پیش‌پذیرش» by link (decisions/0106): the patient fills it, staff apply it. */
describe('pre-visit form', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    /** Reception sends the form; returns the token from the record's page. */
    const sendForm = async (patient: number) => {
        const owner = await w.as(w.owner);
        expect((await owner.post(`/patients/${patient}/intake`)).status).toBe(303);
        const page = await owner.page(`/patients/${patient}`);
        const link: string = page.body.props.intake.link;
        expect(link).toMatch(/\/f\/\d+\.[\w-]+$/);
        return { owner, token: link.split('/f/')[1] };
    };
    const patientBrowser = async (token: string) => {
        const b = request.agent(w.app);
        const page = await b.get(`/f/${token}`).set('X-Inertia', 'true').set('X-Inertia-Version', (await import('../src/http/inertia.js')).assetVersion());
        return { b, page, post: (url: string, data: object) => b.post(url).set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send(data) };
    };

    it('shows only the first name, takes the answers once, and keeps them off the record until applied', async () => {
        const patient = await w.patient(w.clinicId, 'سارا');
        const { owner, token } = await sendForm(patient);
        const { page, post } = await patientBrowser(token);
        expect(page.status).toBe(200);
        expect(page.body.props).toMatchObject({ state: 'open', first_name: 'سارا' });
        expect(JSON.stringify(page.body.props)).not.toContain('last_name');

        const answers = { national_code: '۰۰۱۲۳۴۵۶۷۸', birth_date: '2012-03-04', gender: 'female', guardian: { name: 'مادر سارا', mobile: '09357770001', relation: 'مادر' }, medical: { nickel_allergy: { yes: true } } };
        expect((await post(`/f/${token}`, answers)).status).toBe(303);
        expect((await post(`/f/${token}`, answers)).status).toBe(422);

        // Nothing reached the record yet: the guardian's mobile would open the portal.
        const before = await db().selectFrom('patients').select(['national_code', 'birth_date']).where('id', '=', patient).executeTakeFirstOrThrow();
        expect(open(before.national_code)).toBeNull();
        expect(await db().selectFrom('guardians').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
        const told = await db().selectFrom('notifications').select('event').where('event', '=', 'intake.submitted').where('url', '=', `/patients/${patient}`).execute();
        expect(told.length).toBeGreaterThan(0);

        const shown = (await owner.page(`/patients/${patient}`)).body.props.intake;
        expect(shown).toMatchObject({ state: 'submitted', answers: { national_code: '0012345678' } });
        expect((await owner.post(`/patients/${patient}/intake/${shown.id}/apply`)).status).toBe(303);
        const after = await db().selectFrom('patients').select(['national_code', 'birth_date', 'gender']).where('id', '=', patient).executeTakeFirstOrThrow();
        expect(open(after.national_code)).toBe('0012345678');
        expect(after.gender).toBe('female');
        expect(await db().selectFrom('guardians').select('mobile').where('patient_id', '=', patient).execute()).toEqual([{ mobile: '09357770001' }]);
        const medical = await db().selectFrom('patient_medical').select(['answers', 'reviewed_at']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(JSON.parse(open(medical.answers)!)).toMatchObject({ nickel_allergy: { yes: true } });
        expect(medical.reviewed_at).toBeNull();
        expect((await owner.post(`/patients/${patient}/intake/${shown.id}/apply`)).status).toBe(422);
    });

    it('never replaces a field already on the record', async () => {
        const patient = await w.patient(w.clinicId, 'نگار');
        await db().updateTable('patients').set({ birth_date: '2010-01-01', gender: 'female' }).where('id', '=', patient).execute();
        const { owner, token } = await sendForm(patient);
        const { post } = await patientBrowser(token);
        await post(`/f/${token}`, { birth_date: '2011-05-05', gender: 'male' });
        await owner.post(`/patients/${patient}/intake/${(await owner.page(`/patients/${patient}`)).body.props.intake.id}/apply`);
        const p = await db().selectFrom('patients').select(['birth_date', 'gender']).where('id', '=', patient).executeTakeFirstOrThrow();
        expect([String(p.birth_date).slice(0, 10), p.gender]).toEqual(['2010-01-01', 'female']);
    });

    it('refuses a changed link and closes an older one when a new form is sent', async () => {
        const patient = await w.patient(w.clinicId, 'آرش');
        const first = (await sendForm(patient)).token;
        expect((await w.guest().get(`/f/${first.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))}`)).status).toBe(404);
        await sendForm(patient);
        const { page, post } = await patientBrowser(first);
        expect(page.body.props.state).toBe('expired');
        expect((await post(`/f/${first}`, {})).status).toBe(422);
    });
});
