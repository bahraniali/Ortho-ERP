import { beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db/index.js';
import { addActions, openSession, sessionView, signSession } from '../src/domain/clinical/sessions.js';
import { LabError } from '../src/domain/lab/client.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { backgroundSettled } from '../src/lib/background.js';
import { fakeAccounts } from '../src/domain/lab/fake/patients.js';
import { startTreatment } from '../src/domain/services/store.js';
import { startWalkIn, endVisit } from '../src/domain/visits/visits.js';
import { World } from './world.js';

/** Signed actions into the patient's instructions and the app's reminders (decisions/0063). */
describe('patient care from the signature', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
    });

    const list = (patient: number) => db().selectFrom('patient_instructions').select(['title', 'body', 'source']).where('patient_id', '=', patient).orderBy('position').execute();
    const treated = async (mobile?: string) => {
        const patient = await w.patient();
        if (mobile) await db().updateTable('patients').set({ mobile }).where('id', '=', patient).execute();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        return { patient, treatment };
    };
    /** One walk-in visit with these actions, signed by the doctor with the stage's first outcome (a reason for any prerequisite). */
    const signed = async (patient: number, treatment: number, actions: Array<{ code: string; details: Record<string, unknown> }>) => {
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        const session = await openSession(await w.user(w.assistant), visit, treatment);
        await addActions(await w.user(w.assistant), session, { actions });
        const view = await sessionView(await w.user(w.owner), session);
        await signSession(await w.user(w.owner), session, { version: view.version, outcome: view.outcomes[0]?.key, reason: 'آزمون' });
        // The app hears after the commit without the signature waiting (review 2026-11-15).
        await backgroundSettled();
        await endVisit(await w.user(w.reception), visit, {});
        return session;
    };

    it('writes one instruction per topic, replaces it on the next signature and leaves the staff\'s own alone', async () => {
        const { patient, treatment } = await treated();
        expect((await (await w.as(w.owner)).put(`/patients/${patient}/instructions`, { instructions: [{ title: 'دستور خاص', body: 'فقط برای این بیمار.' }] })).status).toBe(303);
        await signed(patient, treatment, [
            { code: 'bond', details: { jaw: 'both', teeth: [11, 21], bracket: 'metal' } },
            { code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r014' } },
            { code: 'elastic', details: { pattern: 'class_2', side: 'both', hours: 22 } },
        ]);
        let rows = await list(patient);
        expect(rows.map((r) => r.source)).toEqual([null, 'braces', 'wire', 'elastic']);
        expect(rows.find((r) => r.source === 'elastic')!.body).toMatch(/کلاس II.*۲۲|22/);
        // A draft never reaches the patient: only the signature writes.
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        const draft = await openSession(await w.user(w.assistant), visit, treatment);
        await addActions(await w.user(w.assistant), draft, { actions: [{ code: 'elastic', details: { pattern: 'class_3', side: 'right', hours: 12 } }] });
        expect((await list(patient)).find((r) => r.source === 'elastic')!.body).toMatch(/کلاس II/);
        await endVisit(await w.user(w.reception), visit, {});

        await signed(patient, treatment, [{ code: 'elastic', details: { pattern: 'class_3', side: 'right', hours: 12 } }]);
        rows = await list(patient);
        expect(rows.filter((r) => r.source === 'elastic')).toHaveLength(1);
        expect(rows.find((r) => r.source === 'elastic')!.body).toMatch(/کلاس III/);
        expect(rows[0]).toMatchObject({ title: 'دستور خاص', source: null });

        await signed(patient, treatment, [{ code: 'debond', details: { jaw: 'both', retainer: 'clear' } }]);
        expect((await list(patient)).map((r) => r.source)).toEqual([null, 'retainer']);
    });

    it('tells the app: the list, and an aligner patient\'s set and change interval for its reminders', async () => {
        const { patient, treatment } = await treated('09351119001');
        expect((await (await w.as(w.owner)).post(`/patients/${patient}/app`, { treatment_type: 'aligner', aligner_total: 30, aligner_days: 10 })).status).toBe(303);
        await signed(patient, treatment, [{ code: 'aligner', details: { set: 5, sets_given: 2, change_days: 14 } }]);
        const account = fakeAccounts().get('09351119001')!;
        expect(account.instructions!.map((x) => x.title)).toContain('الاینر');
        expect(account.instructions!.find((x) => x.title === 'الاینر')!.body).toMatch(/ست 6|ست ۶/);
        expect(account.plan).toMatchObject({ treatment_type: 'aligner', aligner_total: 30, stage_anchor: 6, aligner_days: 14 });
    });

    it('keeps the signature when the app cannot be reached, and leaves the doctor a task to resend', async () => {
        const { patient, treatment } = await treated('09351119002');
        expect((await (await w.as(w.owner)).post(`/patients/${patient}/app`, { treatment_type: 'fixed' })).status).toBe(303);
        const spy = vi.spyOn(fakeLab, 'handle').mockRejectedValue(new LabError(503, 'unavailable'));
        const session = await signed(patient, treatment, [{ code: 'elastic', details: { pattern: 'class_2', side: 'left', hours: 20 } }]);
        spy.mockRestore();
        expect((await db().selectFrom('clinical_sessions').select('status').where('id', '=', session).executeTakeFirstOrThrow()).status).toBe('signed');
        expect((await list(patient)).some((r) => r.source === 'elastic')).toBe(true);
        const task = await db().selectFrom('tasks').select(['title', 'assignee_staff_id']).where('patient_id', '=', patient).where('title', 'like', 'ارسال دستورها به اپلیکیشن%').executeTakeFirst();
        expect(task).toMatchObject({ assignee_staff_id: w.clinicianStaffId });
    });
});
