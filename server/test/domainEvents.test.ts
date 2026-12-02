import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { paymentFacts } from '../src/domain/bpms/facts.js';
import { createRule } from '../src/domain/automation/rules.js';
import { runAutomation, sharedRef } from '../src/domain/automation/runner.js';
import { runEventDeliveries, MAX_ATTEMPTS } from '../src/domain/events/dispatch.js';
import { emit, EVENT_TYPES, payloadProblem, type EventType } from '../src/domain/events/events.js';
import { insertPlan, parsePlan } from '../src/domain/payments/plans.js';
import { receivePayment } from '../src/domain/payments/receive.js';
import { policy, policyAt, setPolicy } from '../src/domain/policies/policies.js';
import { bookAppointment, changeStatus } from '../src/domain/scheduling/booking.js';
import { startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { completeTask } from '../src/domain/tasks/tasks.js';
import { runDueTimers } from '../src/domain/bpms/engine.js';
import { addDays, localDate } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

/** The domain events (decisions/0266) and what phase 2 hangs on them (decisions/0267–0271). */
describe('domain events', () => {
    let w: World;
    const tasksOf = (patient: number) => db().selectFrom('tasks').select(['id', 'source', 'source_ref', 'status', 'assignee_role', 'stage_instance_id']).where('patient_id', '=', patient).execute();
    const consult = async (name: string) => {
        const patient = await w.patient(w.clinicId, name);
        const treatment = await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        return { patient, treatment };
    };
    const withPlan = async (patient: number, treatment: number, total = 4_000_000) =>
        transaction((tx) => insertPlan(tx, { clinicId: w.clinicId, patientId: patient, userId: w.owner.id }, parsePlan({ title: 'طرح', treatment_id: treatment, total, count: 2, down_payment: total / 2, first_due_on: addDays(localDate(), 30) })));

    beforeAll(async () => {
        w = await World.build();
    });

    it('keeps an event only when its change commits, and refuses words in a payload', async () => {
        const patient = await w.patient();
        await expect(transaction(async (tx) => {
            await emit(tx, { clinicId: w.clinicId, type: 'lead.converted', subjectId: 99, patientId: patient, payload: { new_patient: true } });
            throw new Error('rolled back');
        })).rejects.toThrow('rolled back');
        expect(await db().selectFrom('domain_events').select('id').where('subject_id', '=', 99).execute()).toEqual([]);
        await expect(transaction((tx) => emit(tx, { clinicId: w.clinicId, type: 'treatment.stopped', subjectId: 1, patientId: patient, payload: { reason: 'x' } as never }))).rejects.toThrow(/not allowed/);
        await expect(transaction((tx) => emit(tx, { clinicId: w.clinicId, type: 'treatment.started', subjectId: 1, patientId: patient, payload: { service_code: 'مینا رضایی' } }))).rejects.toThrow(/not a code/);
    });

    it('hands a delivery over once, retries a failure and gives up after 8', async () => {
        const patient = await w.patient();
        const id = await transaction((tx) => emit(tx, { clinicId: w.clinicId, type: 'treatment.stopped', subjectId: 424242, patientId: patient, payload: { service_id: 1 } }));
        let calls = 0;
        const ok = { 'finance.settle': async () => void calls++ };
        await runEventDeliveries(new Date(), ok);
        await runEventDeliveries(new Date(), ok);
        expect(calls).toBe(1);
        const failing = await transaction((tx) => emit(tx, { clinicId: w.clinicId, type: 'treatment.stopped', subjectId: 434343, patientId: patient, payload: { service_id: 1 } }));
        const broken = { 'finance.settle': async () => { throw new Error('down'); } };
        let at = Date.now();
        for (let i = 0; i < MAX_ATTEMPTS; i++) {
            at += 7 * 3600_000;
            await runEventDeliveries(new Date(at), broken);
        }
        const d = await db().selectFrom('event_deliveries').selectAll().where('event_id', '=', failing).executeTakeFirstOrThrow();
        expect(d).toMatchObject({ status: 'dead', attempts: MAX_ATTEMPTS, last_error: 'down' });
        expect((await db().selectFrom('event_deliveries').select('status').where('event_id', '=', id).executeTakeFirstOrThrow()).status).toBe('done');
    });

    it('has a recorded example of every event type, each a valid payload', () => {
        const dir = new URL('./fixtures/events/', import.meta.url);
        const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
        expect(files.map((f) => f.replace(/\.json$/, '')).sort()).toEqual(Object.keys(EVENT_TYPES).sort());
        for (const f of files) {
            const e = JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as { type: EventType; subject_type: string; payload: Record<string, never> };
            expect(e.subject_type).toBe(EVENT_TYPES[e.type].subject);
            expect(payloadProblem(e.type, e.payload)).toBeNull();
        }
    });

    it('gives a human stage exactly one task, closed only by its outcome, and no second task for its deadline', async () => {
        const { patient } = await consult('پرستو');
        const owner = await w.user(w.owner);
        const visit = await w.openStage(patient);
        expect((await tasksOf(patient)).filter((t) => t.source === 'process')).toEqual([]);
        await completeStage(owner, visit.id, 'records', { reason: 'آزمون' });
        const stage = await w.openStage(patient);
        expect(stage.stage_key).toBe('file_and_advance');
        const own = (await tasksOf(patient)).filter((t) => t.source_ref === `stage:${stage.id}`);
        expect(own).toHaveLength(1);
        expect(own[0]).toMatchObject({ status: 'open', assignee_role: 'reception', stage_instance_id: stage.id });
        await expect(completeTask(owner, own[0].id)).rejects.toMatchObject({ errors: { task: expect.stringContaining('مرحله') } });
        await runDueTimers(new Date(Date.now() + 25 * 3600_000));
        expect((await tasksOf(patient)).filter((t) => t.stage_instance_id === stage.id && t.status === 'open')).toHaveLength(1);
        await completeStage(owner, stage.id, 'done');
        expect((await tasksOf(patient)).find((t) => t.id === own[0].id)?.status).toBe('done');
    });

    it('asks for the advance before a treatment visit when the policy is on, and gives reception the booking once paid', async () => {
        const { patient, treatment } = await consult('رها');
        const plan = await withPlan(patient, treatment);
        const owner = await w.user(w.owner);
        const desk = await w.user(w.reception);
        await setPolicy(w.clinicId, 'clinic', 0, 'treatment.advance_required', 'on', w.owner.id);
        const stage = await w.openStage(patient);
        const input = { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(1, 3), start: '10:00', stage_instance_id: stage.id };
        await expect(bookAppointment(desk, input)).rejects.toMatchObject({ errors: { stage_instance_id: expect.stringContaining('پیش‌پرداخت') } });
        expect((await paymentFacts(db(), treatment))['payment:advance_paid']).toBe(false);
        const first = await db().selectFrom('plan_installments').select(['id', 'amount']).where('plan_id', '=', plan.id).orderBy('seq').executeTakeFirstOrThrow();
        await receivePayment(desk, patient, { amount: first.amount, method: 'cash', installment_id: first.id });
        await runEventDeliveries();
        const booking = (await tasksOf(patient)).find((t) => t.source_ref === `stage:${stage.id}:book`);
        expect(booking).toMatchObject({ status: 'open', assignee_role: 'reception' });
        // The consultation's own OPG prerequisite still asks for a reason; the advance no longer does.
        await bookAppointment(owner, { ...input, override_reason: 'OPG در راه است' });
        expect((await db().selectFrom('tasks').select('status').where('id', '=', booking!.id).executeTakeFirstOrThrow()).status).toBe('done');
        // The value that applied before the change is still known (decisions/0271).
        await setPolicy(w.clinicId, 'clinic', 0, 'treatment.advance_required', 'off', owner.id);
        const on = await db().selectFrom('policy_history').select('id').where('clinic_id', '=', w.clinicId).where('key', '=', 'treatment.advance_required').orderBy('id').executeTakeFirstOrThrow();
        await db().updateTable('policy_history').set({ effective_from: new Date(Date.now() - 600_000) }).where('id', '=', on.id).execute();
        expect(await policy(w.clinicId, 'treatment.advance_required')).toBe('off');
        expect(await policyAt(w.clinicId, 'treatment.advance_required', {}, new Date(Date.now() - 300_000))).toBe('on');
        expect(await policyAt(w.clinicId, 'treatment.advance_required', {}, new Date(Date.now() - 1_200_000))).toBe('off');
    });

    it('makes one follow-up for a missed visit, whether the policy or a rule asks for it', async () => {
        const owner = await w.user(w.owner);
        const desk = await w.user(w.reception);
        await createRule(owner, { name: 'نیامد', definition: { trigger: { kind: 'appointment_missed' }, wait_days: 0, actions: [{ type: 'create_task', title: 'تماس برای نوبت دوباره', role: 'reception', due_days: 0 }] } });
        const patient = await w.patient(w.clinicId, 'کاوه');
        const a = await bookAppointment(desk, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(2, 3), start: '11:00' });
        await db().updateTable('appointments').set({ starts_at: new Date(Date.now() - 3600_000) }).where('id', '=', a.id).execute();
        await changeStatus(desk, a.id, 'no_show');
        await runAutomation(new Date(Date.now() + 60_000));
        const open = (await tasksOf(patient)).filter((t) => t.status === 'open');
        expect(open).toHaveLength(1);
        expect(open[0].source_ref).toBe(`appt:${a.id}:no_show`);
        expect(sharedRef(`missed:${a.id}`, 2)).toBeNull();
    });

    it('gives finance the stopped treatment’s plan at once', async () => {
        const { patient, treatment } = await consult('آرش');
        const plan = await withPlan(patient, treatment);
        await stopTreatment(await w.user(w.owner), treatment, 'انصراف بیمار');
        await runEventDeliveries();
        const task = (await tasksOf(patient)).find((t) => t.source_ref === `data:stopped_plan:${plan.id}`);
        expect(task).toMatchObject({ status: 'open', assignee_role: 'finance', source: 'data' });
    });

    it('never carries a name, mobile or national code in any event', async () => {
        const rows = await db().selectFrom('domain_events').select(['type', 'payload']).where('clinic_id', '=', w.clinicId).execute();
        expect(rows.length).toBeGreaterThan(10);
        const people = await db().selectFrom('patients').select(['first_name', 'last_name', 'mobile']).where('clinic_id', '=', w.clinicId).execute();
        const words = people.flatMap((p) => [p.first_name, p.last_name, p.mobile]).filter((x): x is string => !!x && x.length > 2);
        for (const r of rows) {
            const text = typeof r.payload === 'string' ? r.payload : JSON.stringify(r.payload);
            for (const word of words) expect(text, `${r.type} carries ${word}`).not.toContain(word);
            expect(text).not.toMatch(/[؀-ۿ]/);
            expect(text).not.toMatch(/09\d{9}/);
        }
    });
});
