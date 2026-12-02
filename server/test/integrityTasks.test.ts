import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { insertPlan, parsePlan } from '../src/domain/payments/plans.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { runDataTasks } from '../src/domain/tasks/fromData.js';
import { closeTasks, createTask } from '../src/domain/tasks/tasks.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** One open task per reason, and no task left open for a stage that is over (decisions/0260). */
describe('tasks of the process', () => {
    let w: World;
    const statusOf = async (id: number) => (await db().selectFrom('tasks').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status;
    const consult = async (name: string) => {
        const patient = await w.patient(w.clinicId, name);
        const treatment = await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        return { patient, treatment };
    };

    beforeAll(async () => {
        w = await World.build();
    });

    it('keeps one open task per reference and allows a new one once it is done', async () => {
        const patient = await w.patient();
        const first = await createTask({ clinicId: w.clinicId, patientId: patient, title: 'پیگیری', sourceRef: 'appt:1:no_show', source: 'scheduling' });
        expect(await createTask({ clinicId: w.clinicId, patientId: patient, title: 'پیگیری دوباره', sourceRef: 'appt:1:no_show', source: 'scheduling' })).toBe(first);
        // Another clinic's reference is its own.
        expect(await createTask({ clinicId: w.otherClinicId, title: 'جدا', sourceRef: 'appt:1:no_show' })).not.toBe(first);
        await closeTasks(db(), { clinicId: w.clinicId, sourceRef: 'appt:1:no_show' });
        const again = await createTask({ clinicId: w.clinicId, patientId: patient, title: 'بار دوم', sourceRef: 'appt:1:no_show', source: 'scheduling' });
        expect(again).not.toBe(first);
        await expect(db().updateTable('tasks').set({ status: 'open' }).where('id', '=', first).execute()).rejects.toThrow(/Duplicate/);
    });

    it('closes the work of a stage when the stage finishes, and keeps its outcome’s follow-up', async () => {
        const { patient } = await consult('پریا');
        const stage = await w.openStage(patient);
        const work = await createTask({ clinicId: w.clinicId, patientId: patient, stageInstanceId: stage.id, title: 'کار مرحله', source: 'process', sourceRef: `stage:${stage.id}:enter:0` });
        await completeStage(await w.user(w.owner), stage.id, 'not_yet', { reason: 'آزمون' });
        expect(await statusOf(work)).toBe('done');
        const done = await db().selectFrom('tasks').select('done_by').where('id', '=', work).executeTakeFirstOrThrow();
        expect(done.done_by).toBe(w.owner.id);
    });

    it('closes every open task of the process when the treatment stops', async () => {
        const { patient, treatment } = await consult('ترانه');
        const stage = await w.openStage(patient);
        const work = await createTask({ clinicId: w.clinicId, patientId: patient, stageInstanceId: stage.id, title: 'ثبت سفارش در لابراتوار', source: 'process', sourceRef: `stage:${stage.id}:enter:0` });
        const unrelated = await createTask({ clinicId: w.clinicId, patientId: patient, title: 'تماس دستی' });
        await stopTreatment(await w.user(w.owner), treatment, 'انصراف بیمار');
        expect(await statusOf(work)).toBe('done');
        expect(await statusOf(unrelated)).toBe('open');
    });
});

/** The reconciliation's findings become data tasks and close once the records agree (decisions/0265). */
describe('reconciliation', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('tells finance about the plan of a stopped treatment, and closes the task when the plan is cancelled', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'سینا');
        const treatment = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const plan = await transaction((tx) => insertPlan(tx, { clinicId: w.clinicId, patientId: patient, userId: w.owner.id }, parsePlan({ title: 'ارتودنسی', treatment_id: treatment, total: 40_000_000, count: 4, first_due_on: addDays(localDate(), 30) })));
        await stopTreatment(owner, treatment, 'انصراف بیمار');
        await runDataTasks(new Date(), { force: true });
        const task = await db().selectFrom('tasks').select(['id', 'assignee_role', 'status', 'patient_id']).where('source_ref', '=', `data:stopped_plan:${plan.id}`).executeTakeFirstOrThrow();
        expect(task).toMatchObject({ assignee_role: 'finance', status: 'open', patient_id: patient });
        await db().updateTable('payment_plans').set({ status: 'cancelled' }).where('id', '=', plan.id).execute();
        await runDataTasks(new Date(), { force: true });
        expect((await db().selectFrom('tasks').select('status').where('id', '=', task.id).executeTakeFirstOrThrow()).status).toBe('done');
        // Nothing else in this clinic disagrees.
        const others = await db().selectFrom('tasks').select('source_ref').where('clinic_id', '=', w.clinicId).where('source', '=', 'data').where('status', '=', 'open').execute();
        expect(others.filter((t) => /^data:(plan_uncharged|treatment_unprocessed|stage_task_left|won_lead_untreated):/.test(t.source_ref ?? ''))).toEqual([]);
    });
});
