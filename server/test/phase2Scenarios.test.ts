import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addAction, amendSession, openSession, removeAction, sessionView, signSession } from '../src/domain/clinical/sessions.js';
import { startTreatment } from '../src/domain/services/store.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/**
 * The architecture brief's §14 scenarios that phase 2 «جلسهٔ بالینی و کارهای درمانی» answers
 * (decisions/0057–0063): 1 one session wherever it is opened, 3 the assistant drafts and only the
 * doctor signs, 4 a signed session changes only by an amendment, 5 two people writing at once lose
 * nothing, 8 two treatments at once keep their own actions. Each runs through the routes and functions
 * the screens use.
 */
describe('phase 2 scenarios', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    const start = async (patient: number, service: string) => {
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId(service), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        return (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    };
    const inClinic = async () => {
        const patient = await w.patient();
        const treatment = await start(patient, 'ortho_fixed');
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        return { patient, treatment, visit };
    };
    const version = async (session: number) => (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;

    it('1: the unit, the doctor\'s queue and the chart open the same session', async () => {
        const { treatment, visit } = await inClinic();
        // «امروز» (the desk's assistant), «روز من» (the doctor) and the patient file all post the same route.
        const [a, b] = [await w.as(w.assistant), await w.as(w.owner)];
        const c = b;
        const answers = await Promise.all([a.post(`/visits/${visit}/session`, { treatment_id: treatment }), b.post(`/visits/${visit}/session`, { treatment_id: treatment }), c.post(`/visits/${visit}/session`, { treatment_id: treatment })]);
        expect(new Set(answers.map((r) => r.headers.location)).size).toBe(1);
        expect(await db().selectFrom('clinical_sessions').select('id').where('visit_id', '=', visit).execute()).toHaveLength(1);
    });

    it('3: the assistant drafts with their name on it; only the doctor signs', async () => {
        const { treatment, visit } = await inClinic();
        const session = await openSession(await w.user(w.assistant), visit, treatment);
        await addAction(await w.user(w.assistant), session, { code: 'wire', details: { jaw: 'upper', material: 'niti', size: 'r014' } });
        const view = await sessionView(await w.user(w.owner), session);
        expect(view.actions[0].author).toBe((await w.user(w.assistant)).name);
        expect((await (await w.as(w.assistant)).post(`/sessions/${session}/sign`, { version: view.version, outcome: view.outcomes[0]?.key })).status).toBe(403);
        expect((await db().selectFrom('clinical_sessions').select('status').where('id', '=', session).executeTakeFirstOrThrow()).status).toBe('draft');
    });

    it('4: after the signature a change needs an amendment with a reason, and both are audited', async () => {
        const { treatment, visit } = await inClinic();
        const doctor = await w.user(w.owner);
        const session = await openSession(doctor, visit, treatment);
        await addAction(doctor, session, { code: 'note', details: { text: 'بستن براکت‌ها' } });
        const view = await sessionView(doctor, session);
        await signSession(doctor, session, { version: view.version, outcome: view.outcomes[0]?.key, reason: 'آزمون' });
        expect((await errorsOf(addAction(doctor, session, { code: 'note', details: { text: 'بعداً' } }))).session).toMatch(/اصلاحیه/);
        await amendSession(doctor, session, { reason: 'فک پایین جا افتاده بود' });
        await addAction(doctor, session, { code: 'note', details: { text: 'فک پایین هم بسته شد' } });
        await signSession(doctor, session, { version: await version(session) });
        const audits = await db().selectFrom('audit_logs').select('action').where('subject_type', '=', 'clinical_session').where('subject_id', '=', session).orderBy('id').execute();
        expect(audits.map((a) => a.action)).toEqual(['clinical_session.signed', 'clinical_session.amended', 'clinical_session.signed']);
        expect((await sessionView(doctor, session)).amendments[0].previous).toEqual(['بستن براکت‌ها']);
    });

    it('5: two people writing the same session at once lose nothing, and a stale signature is refused', async () => {
        const { treatment, visit } = await inClinic();
        const [doctor, assistant] = [await w.user(w.owner), await w.user(w.assistant)];
        const session = await openSession(doctor, visit, treatment);
        const seen = await version(session);
        await Promise.all([
            addAction(doctor, session, { code: 'note', details: { text: 'از طرف پزشک' } }),
            addAction(assistant, session, { code: 'note', details: { text: 'از طرف دستیار' } }),
        ]);
        const texts = (await sessionView(doctor, session)).actions.map((a) => a.text);
        expect(texts).toHaveLength(2);
        expect(texts).toEqual(expect.arrayContaining(['از طرف پزشک', 'از طرف دستیار']));
        // Both remove the same action: one hides it, the other is told it is gone; the row itself stays.
        const action = (await db().selectFrom('clinical_actions').select('id').where('session_id', '=', session).orderBy('id').executeTakeFirstOrThrow()).id;
        const results = await Promise.allSettled([removeAction(doctor, action), removeAction(assistant, action)]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(await db().selectFrom('clinical_actions').select('removed_at').where('id', '=', action).executeTakeFirstOrThrow()).toMatchObject({ removed_at: expect.any(Date) });
        expect((await errorsOf(signSession(doctor, session, { version: seen, reason: 'آزمون' }))).version).toBeTruthy();
    });

    it('8: two treatments at once keep their own sessions and actions', async () => {
        const { patient, treatment: fixed, visit } = await inClinic();
        const aligner = await start(patient, 'ortho_aligner');
        const doctor = await w.user(w.owner);
        // With two treatments the session must name one.
        expect((await errorsOf(openSession(doctor, visit, null))).treatment_id).toBeTruthy();
        const sFixed = await openSession(doctor, visit, fixed);
        const sAligner = await openSession(doctor, visit, aligner);
        expect(sFixed).not.toBe(sAligner);
        await addAction(doctor, sFixed, { code: 'wire', details: { jaw: 'lower', material: 'niti', size: 'r016' } });
        await addAction(doctor, sAligner, { code: 'aligner', details: { set: 3, change_days: 10 } });
        const rows = await db().selectFrom('clinical_actions as a').innerJoin('clinical_sessions as s', 's.id', 'a.session_id').select(['a.code', 's.treatment_id', 's.visit_id']).where('s.visit_id', '=', visit).execute();
        expect(rows).toEqual(expect.arrayContaining([{ code: 'wire', treatment_id: fixed, visit_id: visit }, { code: 'aligner', treatment_id: aligner, visit_id: visit }]));
        expect(rows).toHaveLength(2);
        // Each session's stage is its own treatment's.
        const stages = await db().selectFrom('clinical_sessions as s').innerJoin('stage_instances as si', 'si.id', 's.stage_instance_id').innerJoin('process_instances as i', 'i.id', 'si.instance_id').select(['s.treatment_id', 'i.treatment_id as stage_treatment']).where('s.visit_id', '=', visit).execute();
        for (const s of stages) expect(s.stage_treatment).toBe(s.treatment_id);
    });
});
