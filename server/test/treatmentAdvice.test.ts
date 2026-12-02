import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { addAction, amendSession, openSession, signSession } from '../src/domain/clinical/sessions.js';
import { saveSessionAdvice, sessionAdviceView } from '../src/domain/clinical/visitAdvice.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { fakeAccounts } from '../src/domain/lab/fake/patients.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { moveTemplatesIntoTreatments, treatmentAdviceOf } from '../src/domain/services/treatmentAdvice.js';
import { backgroundSettled } from '../src/lib/background.js';
import { localDate } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/**
 * «توصیه‌ها» (decisions/0289): advice belongs to each treatment, each visit picks its defaults, and the signature
 * sends them into the patient app's list and/or by SMS, recorded with the session. Against the fake lab and Core.
 */
describe('treatment advice', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let fixed: number;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };

    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetModuleCache();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
        [...core.api.accounts.values()][0].balance_rials = 1_000_000;
        // With the wallet connected Core decides the modules (decisions/0017): the patient app is on.
        core.api.modules = [{ key: 'app', label: 'اپلیکیشن بیمار', pitch: '', state: 'active', via: null, plan: null, prices: [], ends_at: null }];
        fixed = await w.serviceId('ortho_fixed');
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        resetModuleCache();
        await core.close();
    });

    const titles = async (serviceId: number) => (await db().selectFrom('treatment_advice').select('title').where('service_id', '=', serviceId).orderBy('position').orderBy('id').execute()).map((r) => r.title);
    const list = (patient: number) => db().selectFrom('patient_instructions').select(['title', 'body']).where('patient_id', '=', patient).orderBy('position').execute();
    const sentRows = (session: number) => db().selectFrom('session_advice').selectAll().where('session_id', '=', session).orderBy('position').execute();
    const advice = async (title: string, body: string, in_app: boolean, sms: boolean, serviceId = fixed) => {
        expect((await (await w.as(w.owner)).post(`/services/${serviceId}/advice`, { title, body, in_app, sms })).status).toBe(303);
        return (await db().selectFrom('treatment_advice').select('id').where('service_id', '=', serviceId).where('title', '=', title).executeTakeFirstOrThrow()).id;
    };

    /** A fixed-braces patient checked in for the monthly visit (type `adjustment`), its session drafted by the assistant. */
    const drafted = async (mobile: string, inApp: boolean) => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await db().updateTable('patients').set({ mobile }).where('id', '=', patient).execute();
        await startTreatment(owner, patient, { service_id: fixed, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        if (inApp) expect((await (await w.as(w.owner)).post(`/patients/${patient}/app`, {})).status).toBe(303);
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        const stage = await w.openStage(patient);
        const start = new Date(Date.now() + 600_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, stage_instance_id: stage.id, appointment_type_id: await w.typeId('adjustment'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1200_000), status: 'confirmed' })
            .executeTakeFirstOrThrow();
        await changeStatus(await w.user(w.reception), Number(r.insertId), 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).id;
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const session = await openSession(await w.user(w.assistant), visit, treatment);
        await addAction(await w.user(w.assistant), session, { code: 'wire', details: { jaw: 'upper', material: 'niti', size: 'r016' } });
        return { patient, session };
    };
    /** Signs, then waits for the lab push and SMS the signature starts without awaiting them. */
    const sign = async (session: number) => {
        await signOnly(session);
        await backgroundSettled();
    };
    const signOnly = async (session: number) => {
        const { version } = await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow();
        await signSession(await w.user(w.owner), session, { version, outcome: 'continue' });
    };

    it('copies the old templates into the treatments of their app type, and stage choices onto that stage\'s visit, once', async () => {
        const aligner = await w.serviceId('ortho_aligner');
        const consultation = await w.serviceId('consultation');
        const template = async (treatment_type: string, title: string) => Number((await db().insertInto('instruction_templates').values({ clinic_id: w.clinicId, treatment_type, title, body: `${title}.` }).executeTakeFirstOrThrow()).insertId);
        const brush = await template('general', 'مسواک');
        await template('fixed', 'کش‌ها');
        await template('aligner', 'تعویض ست');
        await template('retainer', 'نگهدارنده');
        await db().insertInto('stage_instructions').values({ clinic_id: w.clinicId, service_id: fixed, stage_key: 'adjustment', template_id: brush, sort: 0 }).execute();
        expect(await moveTemplatesIntoTreatments(db(), w.clinicId)).toBe(4);
        expect(await titles(fixed)).toEqual(['مسواک', 'کش‌ها']);
        expect(await titles(aligner)).toEqual(['مسواک', 'تعویض ست']);
        // Not connected to the app: the «همهٔ درمان‌ها» templates were for app patients only.
        expect(await titles(consultation)).toEqual([]);
        const view = await treatmentAdviceOf(w.clinicId, fixed);
        expect(view.app_type).toBe('fixed');
        expect(view.items.map((a) => [a.title, a.in_app, a.sms])).toEqual([['مسواک', true, false], ['کش‌ها', true, false]]);
        expect(view.visits).toEqual({ adjustment: [view.items[0].id] });
        // A second start copies nothing, even after the clinic deleted a copy.
        expect((await (await w.as(w.owner)).delete(`/services/${fixed}/advice/${view.items[1].id}`)).status).toBe(303);
        expect(await moveTemplatesIntoTreatments(db(), w.clinicId)).toBe(0);
        expect(await titles(fixed)).toEqual(['مسواک']);
        // Start over for the tests below.
        await db().deleteFrom('treatment_advice').where('clinic_id', '=', w.clinicId).execute();
    });

    it('edits advice, the app link and a visit\'s defaults on the treatment page, for this clinic only', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post(`/services/${fixed}/advice`, { title: '', body: 'x' })).status).toBe(422);
        const care = await advice('مراقبت از براکت', 'غذای سفت نخورید.', true, true);
        expect((await owner.put(`/services/${fixed}/visit-advice`, { visit: 'adjustment', advice_ids: [care] })).status).toBe(303);
        expect((await owner.put(`/services/${fixed}/visit-advice`, { visit: 'nowhere', advice_ids: [care] })).status).toBe(422);
        const theirs = await w.serviceId('ortho_fixed', w.otherClinicId);
        const other = await w.as(w.otherOwner);
        expect((await other.post(`/services/${fixed}/advice`, { title: 'هک', body: 'هک' })).status).toBe(404);
        expect((await other.put(`/services/${theirs}/visit-advice`, { visit: 'adjustment', advice_ids: [care] })).status).toBe(422);
        expect((await owner.put(`/services/${fixed}/app-link`, { app_treatment_type: 'braces' })).status).toBe(422);
        expect((await owner.put(`/services/${fixed}/app-link`, { app_treatment_type: 'fixed' })).status).toBe(303);
        const page = await owner.page(`/services/${fixed}`);
        expect(page.body.props.treatment_advice).toMatchObject({ app_type: 'fixed', visits: { adjustment: [care] }, items: [{ id: care, title: 'مراقبت از براکت', in_app: true, sms: true }] });
        const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'treatment_advice.saved').execute();
        expect(audit.every((a) => !String(a.data).includes('سفت'))).toBe(true);
    });

    it('proposes the visit\'s advice and sends it on signing: into the app list and by SMS, recorded with the session', async () => {
        const { patient, session } = await drafted('09351120001', true);
        const view = (await sessionAdviceView(w.clinicId, session))!;
        expect(view).toMatchObject({ editable: true, sent: false, can_app: true, can_sms: true, items: [{ title: 'مراقبت از براکت', in_app: true, sms: true }] });
        await sign(session);
        expect(await list(patient)).toContainEqual({ title: 'مراقبت از براکت', body: 'غذای سفت نخورید.' });
        expect(fakeAccounts().get('09351120001')!.instructions).toContainEqual({ title: 'مراقبت از براکت', body: 'غذای سفت نخورید.' });
        const [row] = await sentRows(session);
        expect(row).toMatchObject({ in_app: 1, sms: 1, app_result: 'sent', sms_result: 'queued' });
        const notice = await db().selectFrom('patient_notices').selectAll().where('id', '=', row.notice_id!).executeTakeFirstOrThrow();
        expect(notice).toMatchObject({ kind: 'advice', channel: 'sms', status: 'sent' });
        expect(notice.text).toContain('غذای سفت نخورید.');
        expect([...core.api.messages.keys()].filter((k) => k.includes(`notice-advice-${row.id}`))).toHaveLength(1);
        expect((await sessionAdviceView(w.clinicId, session))!).toMatchObject({ editable: false, sent: true, items: [{ app_result: 'sent', sms_status: 'sent' }] });
        // An amendment's signature sends nothing again, and the list is closed.
        await amendSession(await w.user(w.owner), session, { reason: 'اصلاح متن' });
        await expect(saveSessionAdvice(await w.user(w.owner), session, { items: [] })).rejects.toMatchObject({ errors: { advice: expect.any(String) } });
        await sign(session);
        expect(await sentRows(session)).toHaveLength(1);
        expect((await db().selectFrom('patient_notices').select('id').where('patient_id', '=', patient).where('kind', '=', 'advice').execute())).toHaveLength(1);
    });

    it('returns from the signature without waiting for the lab or Core, and the advice still goes (review 2026-11-15)', async () => {
        const { session } = await drafted('09351120009', true);
        let release!: () => void;
        const held = new Promise<void>((r) => (release = r));
        const handle = fakeLab.handle.bind(fakeLab);
        const spy = vi.spyOn(fakeLab, 'handle').mockImplementation(async (actor, method, path, body) => {
            if (method === 'PUT' && path.endsWith('/instructions')) await held;
            return handle(actor, method, path, body);
        });
        try {
            await signOnly(session);
            const [row] = await sentRows(session);
            expect(row).toMatchObject({ app_result: 'pending', sms_result: 'queued' });
            release();
            await backgroundSettled();
            expect((await sentRows(session))[0]).toMatchObject({ app_result: 'sent' });
            expect(await db().selectFrom('patient_notices').select('status').where('id', '=', row.notice_id!).executeTakeFirstOrThrow()).toEqual({ status: 'sent' });
            expect(fakeAccounts().get('09351120009')!.instructions).toContainEqual({ title: 'مراقبت از براکت', body: 'غذای سفت نخورید.' });
        } finally {
            release();
            spy.mockRestore();
        }
    });

    it('sends only the SMS to a patient without the app, and uses the text the doctor edited for this patient', async () => {
        const extraction = await advice('مراقبت بعد از کشیدن دندان', 'تا دو ساعت چیزی نخورید.', false, true);
        const { patient, session } = await drafted('09351120002', false);
        const view = (await sessionAdviceView(w.clinicId, session))!;
        expect(view).toMatchObject({ can_app: false, items: [{ title: 'مراقبت از براکت', in_app: false, sms: true }] });
        expect(view.choices.map((c) => c.id)).toContain(extraction);
        const owner = await w.user(w.owner);
        const before = (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;
        await saveSessionAdvice(owner, session, { items: [{ advice_id: extraction, title: 'مراقبت بعد از کشیدن دندان', body: 'تا سه ساعت چیزی نخورید؛ مخصوص شما.', in_app: true, sms: true }] });
        expect((await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version).toBe(before + 1);
        await expect(saveSessionAdvice(owner, session, { items: [{ advice_id: 999_999, title: 'x', body: 'y', in_app: false, sms: true }] })).rejects.toMatchObject({ errors: { 'items.0.advice_id': expect.any(String) } });
        await sign(session);
        // The signed wire's own care text is there (patientCare.ts); the advice is not, for a patient without the app.
        expect((await list(patient)).map((x) => x.title)).not.toContain('مراقبت بعد از کشیدن دندان');
        const rows = await sentRows(session);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ in_app: 0, app_result: null, sms: 1, body: 'تا سه ساعت چیزی نخورید؛ مخصوص شما.' });
        const notice = await db().selectFrom('patient_notices').select(['text', 'status']).where('id', '=', rows[0].notice_id!).executeTakeFirstOrThrow();
        expect(notice.text).toContain('مخصوص شما');
        expect(notice.status).toBe('sent');
        const audit = await db().selectFrom('audit_logs').select('data').where('action', 'in', ['clinical_session.advice_saved', 'clinical_session.advice_sent']).execute();
        expect(audit.length).toBeGreaterThan(0);
        expect(audit.every((a) => !String(a.data).includes('نخورید'))).toBe(true);
    });

    it('saves the advice the signature carries before sending it, so unsaved edits are what the patient gets (decisions/0295)', async () => {
        const { session } = await drafted('09351120004', false);
        const { version } = await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow();
        const edited = { advice_id: null, title: 'مراقبت از براکت', body: 'متن تازهٔ پزشک که ذخیره نشده بود.', in_app: false, sms: true };
        // A bad item stops the signature: nothing is signed or sent.
        await expect(signSession(await w.user(w.owner), session, { version, outcome: 'continue', advice: [{ ...edited, title: '' }] })).rejects.toMatchObject({ errors: { 'items.0.title': expect.any(String) } });
        expect((await db().selectFrom('clinical_sessions').select('status').where('id', '=', session).executeTakeFirstOrThrow()).status).toBe('draft');
        await signSession(await w.user(w.owner), session, { version, outcome: 'continue', advice: [edited] });
        const rows = await sentRows(session);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ body: 'متن تازهٔ پزشک که ذخیره نشده بود.', sms: 1 });
        const notice = await db().selectFrom('patient_notices').select('text').where('id', '=', rows[0].notice_id!).executeTakeFirstOrThrow();
        expect(notice.text).toContain('متن تازهٔ پزشک');
        expect(notice.text).not.toContain('غذای سفت');
    });

    it('sends nothing when the doctor removed every advice, and never another clinic\'s session', async () => {
        const { patient, session } = await drafted('09351120003', false);
        await saveSessionAdvice(await w.user(w.owner), session, { items: [] });
        expect((await sessionAdviceView(w.clinicId, session))!.items).toEqual([]);
        await sign(session);
        expect(await sentRows(session)).toEqual([]);
        expect(await db().selectFrom('patient_notices').select('id').where('patient_id', '=', patient).where('kind', '=', 'advice').execute()).toEqual([]);
        expect((await (await w.as(w.otherOwner)).put(`/sessions/${session}/advice`, { items: [] })).status).toBe(404);
    });
});
