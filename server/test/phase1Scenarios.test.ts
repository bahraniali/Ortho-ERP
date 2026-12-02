import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { createPlan, patientPlans } from '../src/domain/payments/plans.js';
import { changeStatus, completeVisit } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { openTasks } from '../src/domain/tasks/tasks.js';
import { callDoctor, doctorQueue, finishCall, startCall } from '../src/domain/visits/queue.js';
import { seatVisit, unitStates } from '../src/domain/visits/units.js';
import { dayVisits, startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/**
 * The acceptance scenarios of the architecture brief (§14) that phase 1 «روز ویزیت» answers
 * (decisions/0056): 2 a move between units, 6 a double call of the doctor, 7 a patient who leaves
 * before the doctor records the visit, 9 an emergency with an unpaid installment. Each runs the way
 * the clinic would, through the same functions and routes the screens use.
 */
describe('phase 1 scenarios', () => {
    let w: World;
    let units: Map<string, number>;
    beforeAll(async () => {
        w = await World.build();
        for (let n = 1; n <= 6; n++) await (await w.as(w.owner)).post('/settings/resources', { kind: 'chair', name: `یونیت ${n}` });
        const rows = await db().selectFrom('resources').select(['id', 'name']).where('clinic_id', '=', w.clinicId).where('name', 'like', 'یونیت %').execute();
        units = new Map(rows.map((r) => [r.name, r.id]));
    });

    const unit = (n: number) => units.get(`یونیت ${n}`)!;
    const walkIn = async (kind: 'walk_in' | 'emergency' = 'walk_in', patient?: number) =>
        startWalkIn(await w.user(w.reception), { patient_id: patient ?? (await w.patient()), kind, reason: kind === 'emergency' ? 'سیم به لثه فرو رفته' : null });

    it('2: moving a patient from unit 3 to unit 5 keeps the same visit, its doctor call and the seating history', async () => {
        const assistant = await w.user(w.assistant);
        const visit = await walkIn();
        await seatVisit(assistant, visit, unit(3));
        const call = await callDoctor(assistant, visit, {});
        await seatVisit(assistant, visit, unit(5));

        const history = await db().selectFrom('unit_assignments').select(['resource_id', 'released_at']).where('visit_id', '=', visit).orderBy('id').execute();
        expect(history.map((h) => [h.resource_id, h.released_at === null])).toEqual([[unit(3), false], [unit(5), true]]);
        const states = await unitStates(w.clinicId);
        expect(states.find((u) => u.id === unit(3))!.visit).toBeNull();
        expect(states.find((u) => u.id === unit(5))!.visit!.id).toBe(visit);
        // The doctor is sent to where the patient is now, on the same call.
        expect((await doctorQueue(w.clinicId)).find((q) => q.id === call)).toMatchObject({ visit_id: visit, unit: 'یونیت 5' });
        // One visit throughout: the move is not a second arrival.
        expect((await dayVisits(w.clinicId, localDate())).filter((v) => v.id === visit)).toMatchObject([{ status: 'open', unit: { id: unit(5) } }]);
    });

    it('6: a double tap on «صدا زدن پزشک» makes one call, from two desks at once too', async () => {
        const assistant = await w.user(w.assistant);
        const visit = await walkIn();
        await seatVisit(assistant, visit, unit(1));
        const results = await Promise.allSettled([callDoctor(assistant, visit, {}), callDoctor(await w.user(w.reception), visit, {})]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
        expect(refused.reason).toBeInstanceOf(ValidationError);
        const again = await (await w.as(w.assistant)).post(`/visits/${visit}/call`, {});
        expect(again.status).toBe(422);
        expect(await db().selectFrom('queue_calls').select('id').where('visit_id', '=', visit).execute()).toHaveLength(1);
    });

    it('7: a patient who leaves before the doctor records the visit closes it without a made-up outcome, and the doctor gets a task', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'نگار');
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
        await seatVisit(await w.user(w.assistant), visit, unit(2));
        await callDoctor(await w.user(w.assistant), visit, {});

        const reception = await w.as(w.reception);
        expect((await reception.post(`/visits/${visit}/checkout`, { outcome: 'continue' })).status).toBe(422);
        expect((await (await w.as(w.finance)).post(`/visits/${visit}/checkout`, {})).status).toBe(403);
        expect((await reception.post(`/visits/${visit}/checkout`, { reason: 'عجله داشت' })).status).toBe(303);

        const closed = await db().selectFrom('visits').select(['status', 'end_reason']).where('id', '=', visit).executeTakeFirstOrThrow();
        expect(closed).toMatchObject({ status: 'done', end_reason: expect.stringContaining('عجله داشت') });
        expect((await unitStates(w.clinicId)).find((u) => u.id === unit(2))!.visit).toBeNull();
        expect((await doctorQueue(w.clinicId)).some((q) => q.visit_id === visit)).toBe(false);
        // Nothing clinical was decided for the doctor: the stage is still open, the appointment still «حاضر».
        expect((await db().selectFrom('stage_instances').select('status').where('id', '=', stage.id).executeTakeFirstOrThrow()).status).toBe('active');
        expect((await db().selectFrom('appointments').select('status').where('id', '=', appointment).executeTakeFirstOrThrow()).status).toBe('checked_in');
        const left = await db().selectFrom('audit_logs').select('action').where('subject_id', '=', visit).where('action', '=', 'visit.left_unsigned').execute();
        expect(left).toHaveLength(1);

        const task = (await openTasks(owner)).find((t) => t.patient_id === patient);
        expect(task).toMatchObject({ title: expect.stringContaining('ثبت نتیجهٔ ویزیت'), assignee_staff_id: w.clinicianStaffId });
        expect((await openTasks(await w.user(w.assistant))).some((t) => t.id === task!.id)).toBe(false);
        expect((await reception.post(`/visits/${visit}/checkout`, {})).status).toBe(422);

        // Later the doctor records it; the stage moves on and the task closes itself.
        await completeVisit(owner, appointment, { outcome: 'continue' });
        expect((await db().selectFrom('stage_instances').select('status').where('id', '=', stage.id).executeTakeFirstOrThrow()).status).toBe('done');
        expect((await db().selectFrom('tasks').select('status').where('id', '=', task!.id).executeTakeFirstOrThrow()).status).toBe('done');
    });

    it('7: a walk-in has nothing for the doctor to record, so «خروج بیمار» closes it without a task', async () => {
        const visit = await walkIn();
        expect((await (await w.as(w.reception)).post(`/visits/${visit}/checkout`, {})).status).toBe(303);
        expect(await db().selectFrom('audit_logs').select('id').where('subject_id', '=', visit).where('action', '=', 'visit.left_unsigned').execute()).toHaveLength(0);
    });

    it('9: an emergency with an overdue installment is admitted and seen first; finance never blocks care', async () => {
        const patient = await w.patient(w.clinicId, 'سارا');
        await createPlan(await w.user(w.finance), patient, { title: 'هزینهٔ درمان', total: 50_000_000, count: 5, first_due_on: addDays(localDate(), -40) });
        expect((await patientPlans(w.clinicId, patient)).some((p) => p.installments.some((i) => i.state === 'overdue'))).toBe(true);

        const assistant = await w.user(w.assistant);
        const routine = await walkIn();
        await seatVisit(assistant, routine, unit(4));
        await callDoctor(assistant, routine, {});
        const urgent = await walkIn('emergency', patient);
        await seatVisit(assistant, urgent, unit(6));
        await callDoctor(assistant, urgent, {});

        const queue = await doctorQueue(w.clinicId);
        expect(queue[0]).toMatchObject({ visit_id: urgent, emergency: true });
        const doctor = await w.user(w.owner);
        await startCall(doctor, queue[0].id);
        await finishCall(doctor, queue[0].id);
        const visit = (await dayVisits(w.clinicId, localDate())).find((v) => v.id === urgent)!;
        expect(visit).toMatchObject({ kind: 'emergency', status: 'open', reason: 'سیم به لثه فرو رفته' });
    });
});
