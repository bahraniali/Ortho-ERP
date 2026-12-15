import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicModules, saveModules } from '../src/domain/app/modules.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { failNextPlan, fakeAccounts } from '../src/domain/lab/fake/patients.js';
import { World } from './world.js';

const patientRow = (id: number) => db().selectFrom('patients').select(['app_account_id', 'app_doctor_user_id', 'app_treatment_type', 'app_attached_at', 'mobile']).where('id', '=', id).executeTakeFirstOrThrow();

describe('the patient app module', () => {
    let w: World;
    let mina: number;
    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        mina = await w.patient();
    });

    it('is on by default with a lab driver and hides every route with 404 when the clinic turns it off', async () => {
        expect(await clinicModules(w.clinicId)).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });
        const owner = await w.as(w.owner);
        expect((await owner.page('/app/patients')).status).toBe(200);
        await saveModules(w.clinicId, { app: false, lab: false });
        expect(await clinicModules(w.clinicId)).toEqual({ app: false, lab: false, clinic: true, ortho_ir: false, space: false });
        expect((await owner.page('/app/patients')).status).toBe(404);
        expect((await owner.post(`/patients/${mina}/app`, { treatment_type: 'fixed' })).status).toBe(404);
        expect((await owner.json(`/patients/${mina}/app.json`)).status).toBe(404);
        await saveModules(w.clinicId, { app: true, lab: false });
        // The other clinic's setting is its own.
        expect(await clinicModules(w.otherClinicId)).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });
    });

    it('attaches a patient: the lab gets the plan, the record keeps the ids, the audit trail has a line', async () => {
        const owner = await w.as(w.owner);
        const bad = await owner.post(`/patients/${mina}/app`, { treatment_type: 'aligner' });
        expect(bad.status).toBe(422);
        expect(bad.body.errors.aligner_total).toBeTruthy();

        const r = await owner.post(`/patients/${mina}/app`, { treatment_type: 'aligner', aligner_total: 20, aligner_days: 14, brush_minutes: 2, elastics: 4, retainer_nights: 7 });
        expect(r.status).toBe(303);
        const row = await patientRow(mina);
        expect(row.app_account_id).toBeGreaterThan(0);
        expect(row.app_doctor_user_id).toBe(w.owner.id);
        expect(row.app_treatment_type).toBe('aligner');
        expect(row.app_attached_at).not.toBeNull();

        const acc = fakeAccounts().get('09350000000')!;
        expect(acc).toBeTruthy();
        expect(acc.account_id).toBe(row.app_account_id);
        expect(acc.clinic_id).toBe(w.clinicId);
        expect(acc.clinic_patient_id).toBe(mina);
        expect(acc.doctor_mobile).toBe(w.owner.mobile);
        expect(acc.name).toBe('مینا کریمی');
        // Only the aligner fields travel; the retainer field was dropped.
        expect(acc.plan).toEqual({ treatment_type: 'aligner', aligner_total: 20, aligner_days: 14, brush_minutes: 2, elastics: 4 });
        const log = await db().selectFrom('audit_logs').select(['user_id', 'data']).where('action', '=', 'app.attached').where('subject_id', '=', mina).execute();
        expect(log).toHaveLength(1);
        expect(log[0].user_id).toBe(w.owner.id);

        // Attaching twice is refused.
        expect((await owner.post(`/patients/${mina}/app`, { treatment_type: 'fixed' })).status).toBe(422);
    });

    it('lists the app patients with this clinic names and capacity, for clinicians and secretaries alike', async () => {
        await db().updateTable('patients').set({ first_name: 'مینا (ویرایش)' }).where('id', '=', mina).execute();
        const owner = await w.as(w.owner);
        const page = await owner.page('/app/patients');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('App/Patients');
        expect(page.body.props.patients).toHaveLength(1);
        expect(page.body.props.patients[0]).toMatchObject({ patient_id: mina, name: 'مینا (ویرایش) کریمی', mobile: '09350000000', treatment_type: 'aligner', tier: 'full', unread_messages: 0, open_incidents: 0 });
        expect(page.body.props.capacity).toEqual({ total: 10, used: 1, free_aligner: 0 });
        expect(page.body.props.modules).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });

        // Reception is no clinician: the call is made for the clinic's first clinician (the owner).
        const reception = await w.as(w.reception);
        const theirs = await reception.page('/app/patients');
        expect(theirs.body.props.patients.map((p: { patient_id: number }) => p.patient_id)).toEqual([mina]);

        // The other clinic sees nothing of it.
        const other = await (await w.as(w.otherOwner)).page('/app/patients');
        expect(other.body.props.patients).toEqual([]);
    });

    it('gives the card its data from the lab', async () => {
        const assistant = await w.as(w.assistant);
        const r = await assistant.json(`/patients/${mina}/app.json`);
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ account_id: (await patientRow(mina)).app_account_id, tier: 'full', treatment_type: 'aligner', plan: { aligner_total: 20 } });
        expect(r.body.profile.mobile).toBe('09350000000');
        const page = await assistant.page(`/patients/${mina}`);
        expect(page.body.props.patient.app_account_id).toBe(r.body.account_id);
    });

    it('shows the buy prompt when the lab answers 409 no_capacity and links nothing', async () => {
        const id = Number((await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'رها', last_name: 'نادری', mobile: '09350000001' }).executeTakeFirstOrThrow()).insertId);
        fakeLab.store.set('capacityFull', true);
        try {
            const r = await (await w.as(w.owner)).post(`/patients/${id}/app`, { treatment_type: 'fixed', brush_minutes: 2 });
            expect(r.status).toBe(422);
            expect(r.body.errors.capacity).toContain('ظرفیت');
        } finally {
            fakeLab.store.delete('capacityFull');
        }
        expect((await patientRow(id)).app_account_id).toBeNull();
        expect(fakeAccounts().has('09350000001')).toBe(false);
        // A patient without a mobile cannot be invited.
        const noMobile = Number((await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'بی', last_name: 'موبایل' }).executeTakeFirstOrThrow()).insertId);
        const r2 = await (await w.as(w.owner)).post(`/patients/${noMobile}/app`, { treatment_type: 'fixed' });
        expect(r2.status).toBe(422);
        expect(r2.body.errors.mobile).toBeTruthy();
    });

    it('sends the retainer plan as the lab\'s stages and shows the lab\'s plan errors on the form fields', async () => {
        // Found by the phase-4 end-to-end run (2026-10-26): the real lab refused every plan with elastics
        // or a retainer choice, and its `plan.*` error keys never reached the form.
        const owner = await w.as(w.owner);
        expect((await owner.put(`/patients/${mina}/app/plan`, { treatment_type: 'retainer', retainer_plan: 'full_time', retainer_nights: 5 })).status).toBe(303);
        const acc = fakeAccounts().get('09350000000')!;
        expect(acc.plan).toEqual({ treatment_type: 'retainer', retainer_plan: [{ hours: 22, nights: null, weeks: null }] });
        expect((await owner.put(`/patients/${mina}/app/plan`, { treatment_type: 'retainer', retainer_plan: 'nights', retainer_nights: 5 })).status).toBe(303);
        expect(acc.plan).toEqual({ treatment_type: 'retainer', retainer_plan: [{ hours: null, nights: 5, weeks: null }] });

        const wrong = await owner.put(`/patients/${mina}/app/plan`, { treatment_type: 'fixed', elastics: 9 });
        expect(wrong.status).toBe(422);
        expect(wrong.body.errors.elastics).toBeTruthy();
        failNextPlan({ 'plan.brush_minutes': 'زمان مسواک درست نیست.' });
        const fromLab = await owner.put(`/patients/${mina}/app/plan`, { treatment_type: 'fixed', brush_minutes: 3 });
        expect(fromLab.status).toBe(422);
        expect(fromLab.body.errors).toEqual({ brush_minutes: 'زمان مسواک درست نیست.' });
    });

    it('updates the plan and finishes the treatment through the lab', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.put(`/patients/${mina}/app/plan`, { treatment_type: 'fixed', brush_minutes: 3, elastics: null, aligner_total: 5 })).status).toBe(303);
        const acc = fakeAccounts().get('09350000000')!;
        expect(acc.plan).toEqual({ treatment_type: 'fixed', brush_minutes: 3 });
        expect((await patientRow(mina)).app_treatment_type).toBe('fixed');

        expect((await owner.put(`/patients/${mina}/app/finish`)).status).toBe(303);
        expect(acc.finished_at).not.toBeNull();
        expect((await patientRow(mina)).app_account_id).toBe(acc.account_id);
        const page = await owner.page('/app/patients');
        expect(page.body.props.patients[0].finished_at).toBe(acc.finished_at);
        expect(page.body.props.capacity.used).toBe(0);
    });

    it('refuses staff without patients.manage and other clinics, and lets any staff view', async () => {
        const assistant = await w.as(w.assistant);
        expect((await assistant.page('/app/patients')).status).toBe(200);
        expect((await assistant.put(`/patients/${mina}/app/plan`, { treatment_type: 'fixed' })).status).toBe(403);
        expect((await assistant.put(`/patients/${mina}/app/finish`)).status).toBe(403);
        expect((await assistant.delete(`/patients/${mina}/app`)).status).toBe(403);
        const other = await w.as(w.otherOwner);
        expect((await other.json(`/patients/${mina}/app.json`)).status).toBe(404);
        expect((await other.delete(`/patients/${mina}/app`)).status).toBe(404);
        expect((await w.guest().get('/app/patients')).status).toBe(302);
    });

    it('makes a pairing code with a QR of the app link for reception, audited without the code (decisions/0036)', async () => {
        const reception = await w.as(w.reception);
        const r = await reception.post(`/patients/${mina}/app/pair-code`);
        expect(r.status).toBe(200);
        expect(r.body).toEqual({ code: expect.stringMatching(/^\d{8}$/), expires_at: expect.any(String), link: `https://my.ortho.ir/p/${r.body.code}`, qr: expect.stringMatching(/^data:image\/svg\+xml;base64,/) });
        expect(Buffer.from(r.body.qr.split(',')[1], 'base64').toString()).toContain('<svg');
        const log = await db().selectFrom('audit_logs').select(['user_id', 'data']).where('action', '=', 'app.pair_code_made').where('subject_id', '=', mina).execute();
        expect(log).toHaveLength(1);
        expect(log[0].user_id).toBe(w.reception.id);
        expect(JSON.stringify(log[0].data)).not.toContain(r.body.code);

        expect((await (await w.as(w.assistant)).post(`/patients/${mina}/app/pair-code`)).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).post(`/patients/${mina}/app/pair-code`)).status).toBe(404);
        const unlinked = await w.patient(w.clinicId, 'سارا');
        expect((await reception.post(`/patients/${unlinked}/app/pair-code`)).status).toBe(404);
    });

    it('detaches: the lab account becomes personal and the record forgets the ids', async () => {
        const reception = await w.as(w.reception);
        expect((await reception.delete(`/patients/${mina}/app`)).status).toBe(303);
        expect(await patientRow(mina)).toMatchObject({ app_account_id: null, app_doctor_user_id: null, app_treatment_type: null, app_attached_at: null });
        const acc = fakeAccounts().get('09350000000')!;
        expect(acc.clinic_id).toBeNull();
        expect(acc.plan).not.toBeNull();
        expect((await (await w.as(w.owner)).page('/app/patients')).body.props.patients).toEqual([]);
        expect((await db().selectFrom('audit_logs').select('id').where('action', '=', 'app.detached').where('subject_id', '=', mina).execute())).toHaveLength(1);
        expect((await reception.delete(`/patients/${mina}/app`)).status).toBe(422);
    });

    it('keeps the lab\'s default instructions a lab order\'s patient starts with, so the clinic shows what the patient reads', async () => {
        const id = Number((await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'نگار', last_name: 'امینی', mobile: '09350000009' }).executeTakeFirstOrThrow()).insertId);
        const defaults = [{ title: 'تعویض الاینر', body: 'هر دو هفته الاینر بعدی را بگذارید.' }];
        fakeLab.store.set('serviceInstructions', defaults);
        try {
            const r = await (await w.as(w.owner)).post(`/patients/${id}/app`, { treatment_type: 'fixed', brush_minutes: 2 });
            expect(r.status).toBe(303);
        } finally {
            fakeLab.store.delete('serviceInstructions');
        }
        const local = await db().selectFrom('patient_instructions').select(['title', 'body']).where('patient_id', '=', id).orderBy('position').execute();
        expect(local).toEqual(defaults);
    });
});
