import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addAction, openSession, removeAction, sessionView } from '../src/domain/clinical/sessions.js';
import { startTreatment } from '../src/domain/services/store.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Clinical sessions and their actions (decisions/0057). */
describe('clinical sessions', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const visitOf = async (patient: number) => startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
    const treated = async () => {
        const patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        return { patient, treatment };
    };
    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };

    it('gives one session per visit and treatment, however many times or at once it is opened (§14 scenario 1)', async () => {
        const { patient, treatment } = await treated();
        const visit = await visitOf(patient);
        const doctor = await w.user(w.owner);
        const assistant = await w.user(w.assistant);
        const ids = await Promise.all([openSession(doctor, visit, treatment), openSession(assistant, visit, treatment), openSession(doctor, visit, treatment)]);
        expect(new Set(ids).size).toBe(1);
        const row = await db().selectFrom('clinical_sessions').selectAll().where('visit_id', '=', visit).execute();
        expect(row).toHaveLength(1);
        expect(row[0]).toMatchObject({ treatment_id: treatment, status: 'draft', version: 1 });
        expect(row[0].stage_instance_id).toBe((await w.openStage(patient)).id);
    });

    it('asks which treatment when the patient has one, and refuses another patient\'s', async () => {
        const { patient } = await treated();
        const other = await treated();
        const visit = await visitOf(patient);
        expect((await errorsOf(openSession(await w.user(w.owner), visit, null))).treatment_id).toBeTruthy();
        expect((await errorsOf(openSession(await w.user(w.owner), visit, other.treatment))).treatment_id).toBeTruthy();
        // A patient without a treatment gets a session of its own (an emergency, a first consultation).
        const bare = await visitOf(await w.patient());
        expect(await openSession(await w.user(w.owner), bare, null)).toBeGreaterThan(0);
    });

    it('writes actions sealed, bumps the version on each change, and hides a removed one', async () => {
        const { patient, treatment } = await treated();
        const session = await openSession(await w.user(w.assistant), await visitOf(patient), treatment);
        const action = await addAction(await w.user(w.assistant), session, { code: 'note', details: { text: 'سیم ۰٫۰۱۶ نایتینول بالا' } });
        await addAction(await w.user(w.owner), session, { code: 'note', details: { text: 'کش کلاس دو' } });
        const stored = await db().selectFrom('clinical_actions').select('details').where('id', '=', action).executeTakeFirstOrThrow();
        expect(stored.details).not.toContain('نایتینول');
        await removeAction(await w.user(w.owner), action);
        const view = await sessionView(await w.user(w.owner), session);
        expect(view.version).toBe(4);
        expect(view.actions.map((a) => a.text)).toEqual(['کش کلاس دو']);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'patient.viewed').where('subject_id', '=', patient).execute()).not.toHaveLength(0);
        expect((await errorsOf(addAction(await w.user(w.owner), session, { code: 'note', details: { text: '' } })))['details.text']).toBeTruthy();
    });

    it('refuses changes to a signed session', async () => {
        const { patient, treatment } = await treated();
        const session = await openSession(await w.user(w.owner), await visitOf(patient), treatment);
        const action = await addAction(await w.user(w.owner), session, { code: 'note', details: { text: 'بستن براکت' } });
        await db().updateTable('clinical_sessions').set({ status: 'signed' }).where('id', '=', session).execute();
        expect((await errorsOf(addAction(await w.user(w.owner), session, { code: 'note', details: { text: 'بعداً' } }))).session).toMatch(/اصلاحیه/);
        expect((await errorsOf(removeAction(await w.user(w.owner), action))).session).toMatch(/اصلاحیه/);
    });

    it('lets the doctor and the assistant in, not reception, and never another clinic', async () => {
        const { patient, treatment } = await treated();
        const visit = await visitOf(patient);
        expect((await (await w.as(w.reception)).post(`/visits/${visit}/session`, { treatment_id: treatment })).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).post(`/visits/${visit}/session`, { treatment_id: treatment })).status).toBe(404);
        const opened = await (await w.as(w.assistant)).post(`/visits/${visit}/session`, { treatment_id: treatment });
        expect(opened.status).toBe(303);
        const session = (await db().selectFrom('clinical_sessions').select('id').where('visit_id', '=', visit).executeTakeFirstOrThrow()).id;
        const page = await (await w.as(w.assistant)).page(`/sessions/${session}`);
        expect(page.body.component).toBe('Sessions/Show');
        expect((await (await w.as(w.otherOwner)).page(`/sessions/${session}`)).status).toBe(404);
        expect((await (await w.as(w.reception)).page(`/sessions/${session}`)).status).toBe(403);
    });
});
