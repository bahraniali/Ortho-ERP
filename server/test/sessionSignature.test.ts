import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { addAction, amendSession, openSession, removeAction, sessionView, signSession } from '../src/domain/clinical/sessions.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { checkOut } from '../src/domain/visits/checkout.js';
import { ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** The assistant's draft, the doctor's signature moving the stage, and amendments (decisions/0061). */
describe('session signature', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    /** A patient checked in for the monthly visit, with that visit's session drafted by the assistant. */
    const drafted = async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        const stage = await w.openStage(patient);
        const start = new Date(Date.now() + 600_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, stage_instance_id: stage.id, appointment_type_id: await w.typeId('adjustment'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1200_000), status: 'confirmed' })
            .executeTakeFirstOrThrow();
        const appointment = Number(r.insertId);
        await changeStatus(await w.user(w.reception), appointment, 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', appointment).executeTakeFirstOrThrow()).id;
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const assistant = await w.user(w.assistant);
        const session = await openSession(assistant, visit, treatment);
        await addAction(assistant, session, { code: 'wire', details: { jaw: 'upper', material: 'niti', size: 'r016' } });
        return { patient, stage: stage.id, appointment, visit, session };
    };
    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    const versionOf = async (session: number) => (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;
    const stageStatus = async (id: number) => (await db().selectFrom('stage_instances').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status;

    it('lets the assistant draft but only the doctor sign, and the signature moves the stage on', async () => {
        const { patient, stage, session } = await drafted();
        const version = await versionOf(session);
        expect((await (await w.as(w.assistant)).post(`/sessions/${session}/sign`, { version, outcome: 'continue' })).status).toBe(403);
        // The stage has several outcomes: the signer chooses one.
        expect((await errorsOf(signSession(await w.user(w.owner), session, { version }))).outcome).toBeTruthy();
        expect((await (await w.as(w.owner)).post(`/sessions/${session}/sign`, { version, outcome: 'continue' })).status).toBe(303);
        expect(await stageStatus(stage)).toBe('done');
        expect((await w.openStage(patient)).id).not.toBe(stage);
        const view = await sessionView(await w.user(w.owner), session);
        expect(view).toMatchObject({ status: 'signed', outcomes: [], signed: { by: expect.any(String), outcome: expect.any(String) } });
        expect((await errorsOf(addAction(await w.user(w.owner), session, { code: 'note', details: { text: 'بعداً' } }))).session).toMatch(/اصلاحیه/);
        expect((await errorsOf(signSession(await w.user(w.owner), session, { version: await versionOf(session) }))).session).toBeTruthy();
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'clinical_session.signed').where('subject_id', '=', session).execute()).toHaveLength(1);
    });

    it('refuses a stale screen and an empty session (§14 scenario 1)', async () => {
        const { session } = await drafted();
        const seen = await versionOf(session);
        // The assistant adds an action after the doctor read the screen: the doctor's signature is refused.
        await addAction(await w.user(w.assistant), session, { code: 'note', details: { text: 'کش کلاس دو' } });
        expect((await errorsOf(signSession(await w.user(w.owner), session, { version: seen, outcome: 'continue' }))).version).toBeTruthy();
        const empty = await drafted();
        const only = (await db().selectFrom('clinical_actions').select('id').where('session_id', '=', empty.session).executeTakeFirstOrThrow()).id;
        await removeAction(await w.user(w.owner), only);
        expect((await errorsOf(signSession(await w.user(w.owner), empty.session, { version: await versionOf(empty.session), outcome: 'continue' }))).session).toMatch(/بدون کار درمانی/);
    });

    it('leaves the outcome to the signature once a session is written, even after the patient left', async () => {
        const { stage, appointment, visit, session } = await drafted();
        const owner = await w.as(w.owner);
        expect((await owner.json(`/appointments/${appointment}/outcomes`)).body).toEqual([]);
        expect((await errorsOf(checkOut(await w.user(w.owner), visit, { outcome: 'continue' }))).outcome).toMatch(/تأیید و بستن جلسه/);
        // The desk lets the patient go; the stage stays open and the doctor gets a task.
        await checkOut(await w.user(w.reception), visit, {});
        expect(await stageStatus(stage)).toBe('active');
        const task = () => db().selectFrom('tasks').select('status').where('stage_instance_id', '=', stage).where('source', '=', 'scheduling').executeTakeFirstOrThrow();
        expect((await task()).status).toBe('open');
        await signSession(await w.user(w.owner), session, { version: await versionOf(session), outcome: 'continue' });
        expect(await stageStatus(stage)).toBe('done');
        expect((await task()).status).toBe('done');
        expect((await db().selectFrom('appointments').select('status').where('id', '=', appointment).executeTakeFirstOrThrow()).status).toBe('completed');
    });

    it('amends a signed session with a reason, keeping the signed text and moving the stage only once', async () => {
        const { patient, session } = await drafted();
        const doctor = await w.user(w.owner);
        await signSession(doctor, session, { version: await versionOf(session), outcome: 'continue' });
        const stagesBefore = await db().selectFrom('stage_instances as s').innerJoin('process_instances as i', 'i.id', 's.instance_id').select('s.id').where('i.patient_id', '=', patient).execute();
        expect((await errorsOf(amendSession(doctor, session, { reason: '' }))).reason).toBeTruthy();
        expect((await (await w.as(w.assistant)).post(`/sessions/${session}/amend`, { reason: 'سیم پایین بود' })).status).toBe(403);
        await amendSession(doctor, session, { reason: 'سیم پایین بود نه بالا' });
        const wire = (await db().selectFrom('clinical_actions').select('id').where('session_id', '=', session).where('code', '=', 'wire').executeTakeFirstOrThrow()).id;
        await removeAction(doctor, wire);
        await addAction(doctor, session, { code: 'wire', details: { jaw: 'lower', material: 'niti', size: 'r016' } });
        expect((await sessionView(doctor, session)).outcomes).toEqual([]);
        await signSession(doctor, session, { version: await versionOf(session) });
        const view = await sessionView(doctor, session);
        expect(view.status).toBe('signed');
        expect(view.actions.map((a) => a.text).join()).toMatch(/فک پایین|پایین/);
        expect(view.amendments).toHaveLength(1);
        expect(view.amendments[0]).toMatchObject({ reason: 'سیم پایین بود نه بالا' });
        expect(view.amendments[0].previous.join()).toMatch(/بالا/);
        const stored = await db().selectFrom('clinical_session_amendments').select(['previous', 'signed_at']).where('session_id', '=', session).executeTakeFirstOrThrow();
        expect(stored.previous).not.toContain('بالا');
        expect(stored.signed_at).not.toBeNull();
        const stagesAfter = await db().selectFrom('stage_instances as s').innerJoin('process_instances as i', 'i.id', 's.instance_id').select('s.id').where('i.patient_id', '=', patient).execute();
        expect(stagesAfter).toHaveLength(stagesBefore.length);
    });
});
