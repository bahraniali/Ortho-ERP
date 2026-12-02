import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { assetVersion } from '../src/http/inertia.js';
import { World, xsrf } from './world.js';

/** «فرم‌های مطب» (decisions/0331): the clinic builds a form, sends it by link or fills it at the desk, once. */
describe('clinic forms', () => {
    let w: World;
    const PNG = 'data:image/png;base64,iVBORw0KGgo=';
    beforeAll(async () => {
        w = await World.build();
    });

    const consent = {
        title: 'رضایت‌نامهٔ سفید کردن',
        intro: 'پیش از درمان بخوانید.',
        fields: [
            { type: 'yes_no', label: 'آیا حساسیت دندان دارید؟', required: true },
            { type: 'choice', label: 'رنگ دلخواه', required: false, options: ['طبیعی', 'روشن'] },
            { type: 'long_text', label: 'توضیح', required: false },
            { type: 'signature', label: 'امضای بیمار', required: true },
        ],
    };
    let made = 0;
    /** A new form from `consent`, under a title of its own so each test finds its own. */
    const makeForm = async () => {
        const owner = await w.as(w.owner);
        const title = `${consent.title} ${++made}`;
        expect((await owner.post('/settings/forms', { ...consent, title })).status).toBe(303);
        const forms = (await owner.page('/settings/forms')).body.props.forms as Array<{ id: number; title: string; fields: Array<{ key: string }> }>;
        return { owner, form: forms.find((f) => f.title === title)! };
    };
    const browser = async (token: string) => {
        const b = request.agent(w.app);
        const page = await b.get(`/pf/${token}`).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
        return { page, post: (data: object) => b.post(`/pf/${token}`).set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send(data) };
    };

    it('keeps each question’s key when the form changes, and numbers new ones after them', async () => {
        const { owner, form } = await makeForm();
        expect(form.fields.map((f) => f.key)).toEqual(['q1', 'q2', 'q3', 'q4']);
        const fields = [{ ...consent.fields[3], key: 'q4' }, { type: 'number', label: 'سن', required: false }, { ...consent.fields[0], key: 'q1' }];
        expect((await owner.put(`/settings/forms/${form.id}`, { ...consent, title: form.title, fields })).status).toBe(303);
        const after = ((await owner.page('/settings/forms')).body.props.forms as typeof form[]).find((f) => f.id === form.id)!;
        expect(after.fields.map((f) => f.key)).toEqual(['q4', 'q5', 'q1']);
        const bad = await owner.post('/settings/forms', { title: 'بد', fields: [{ type: 'choice', label: 'یکی', required: false, options: ['تنها'] }] });
        expect(bad.status).toBe(422);
        expect(bad.body.errors).toHaveProperty('fields.0.options');
    });

    it('sends a link that shows only the first name, takes the answers once and seals them', async () => {
        const { owner, form } = await makeForm();
        const patient = await w.patient(w.clinicId, 'لیلا');
        expect((await owner.post(`/patients/${patient}/forms/send`, { form_id: form.id })).status).toBe(303);
        const copies = (await owner.page(`/patients/${patient}`)).body.props.forms.copies;
        expect(copies).toMatchObject([{ title: form.title, state: 'open' }]);
        const token = String(copies[0].link).split('/pf/')[1]!;

        const { page, post } = await browser(token);
        expect(page.body.props).toMatchObject({ state: 'open', first_name: 'لیلا', title: form.title });
        expect(JSON.stringify(page.body.props)).not.toContain('last_name');

        const missing = await post({ q1: 'true' });
        expect(missing.status).toBe(422);
        expect(missing.body.errors).toMatchObject({ q4: 'امضا کنید.' });
        expect((await post({ q1: 'true', q4: null })).body.errors).toMatchObject({ q4: 'امضا کنید.' });
        expect((await post({ q1: 'true', q2: 'آبی', q4: PNG })).status).toBe(422);
        expect((await post({ q1: 'true', q4: 'not a picture' })).status).toBe(422);
        expect((await post({ q1: 'true', q2: 'روشن', q3: 'بدون درد', q4: PNG })).status).toBe(303);
        expect((await post({ q1: 'false', q4: PNG })).status).toBe(422);

        const row = await db().selectFrom('patient_forms').select(['answers', 'filled_via']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(row.filled_via).toBe('link');
        expect(row.answers).not.toContain('بدون درد');
        expect(await db().selectFrom('notifications').select('id').where('event', '=', 'form.submitted').where('url', '=', `/patients/${patient}?tab=documents`).execute()).not.toEqual([]);

        const view = await owner.page(`/patients/${patient}/forms/${copies[0].id}`);
        expect(view.body.props.form).toMatchObject({ state: 'filled', answers: { q1: true, q2: 'روشن', q3: 'بدون درد', q4: PNG } });
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'patient_form.viewed').where('subject_id', '=', patient).execute()).toHaveLength(1);
        expect((await browser(token)).page.body.props).toMatchObject({ state: 'filled' });
        expect(JSON.stringify((await browser(token)).page.body.props)).not.toContain('بدون درد');
    });

    it('fills a copy at the desk, never by a link, and keeps it in its own clinic', async () => {
        const { owner, form } = await makeForm();
        const patient = await w.patient(w.clinicId, 'رضا');
        const started = await owner.post(`/patients/${patient}/forms/start`, { form_id: form.id });
        expect(started.status).toBe(303);
        const copyId = Number(/forms\/(\d+)$/.exec(String(started.headers.location))![1]);
        expect((await owner.page(`/patients/${patient}`)).body.props.forms.copies[0]).toMatchObject({ id: copyId, link: null });
        expect((await owner.post(`/patients/${patient}/forms/${copyId}`, { q1: 'false', q4: PNG })).status).toBe(303);
        expect((await owner.post(`/patients/${patient}/forms/${copyId}`, { q1: 'false', q4: PNG })).status).toBe(422);

        const other = await w.as(w.otherOwner);
        expect((await other.page(`/patients/${patient}/forms/${copyId}`)).status).toBe(404);
        const elsewhere = await w.patient(w.otherClinicId, 'بیگانه');
        expect((await other.post(`/patients/${elsewhere}/forms/send`, { form_id: form.id })).status).toBe(422);
        expect((await w.guest().get(`/pf/${copyId}.forged`)).status).toBe(404);
    });

    it('does not send a form that was switched off', async () => {
        const { owner, form } = await makeForm();
        await owner.put(`/settings/forms/${form.id}`, { ...consent, title: form.title, fields: consent.fields.map((f, i) => ({ ...f, key: `q${i + 1}` })), is_active: false });
        const patient = await w.patient(w.clinicId, 'مهسا');
        expect((await owner.post(`/patients/${patient}/forms/send`, { form_id: form.id })).status).toBe(422);
        expect((await owner.page(`/patients/${patient}`)).body.props.forms.available.map((f: { id: number }) => f.id)).not.toContain(form.id);
    });
});
