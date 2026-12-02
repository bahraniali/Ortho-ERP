import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { completeStage, runDueTimers } from '../src/domain/bpms/engine.js';
import { processDetail, publishDraft, saveDraft } from '../src/domain/bpms/store.js';
import { reviewHistory, saveHistory } from '../src/domain/medical/medical.js';
import { recordDocument as addDocument } from '../src/domain/patients/documents.js';
import { bookAppointment, completeVisit } from '../src/domain/scheduling/booking.js';
import { startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { migrateInstance } from '../src/domain/bpms/engine.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

let w: World;
beforeAll(async () => {
    w = await World.build();
});

const rejects = async (p: Promise<unknown>, field: string, text?: RegExp) => {
    const e = await p.then(() => null, (x) => x);
    expect(e, 'expected a validation error').toBeInstanceOf(ValidationError);
    expect(Object.keys((e as ValidationError).errors)).toContain(field);
    if (text) expect((e as ValidationError).errors[field]).toMatch(text);
};

describe('a fixed-appliance treatment from contract to monthly visits', () => {
    it('runs on its pinned process, gates stages on documents, and opens the visit window from the completed visit', async () => {
        const owner = await w.user(w.owner);
        const reception = await w.user(w.reception);
        const patient = await w.patient();
        await rejects(startTreatment(reception, patient, { service_id: await w.serviceId('ortho_fixed'), form: { jaw: 'both' } }), 'form.bracket');
        const treatmentId = await startTreatment(reception, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const t = await db().selectFrom('patient_treatments').selectAll().where('id', '=', treatmentId).executeTakeFirstOrThrow();
        expect(readJson(t.form_data, {})).toEqual({ jaw: 'both', bracket: 'metal', months: 18 });

        // Contract: blocked until the signed contract is on file; reception may pass with a reason (clinic default).
        let stage = await w.openStage(patient);
        expect(stage.stage_key).toBe('contract');
        await rejects(completeStage(reception, stage.id, 'done'), 'reason', /قرارداد/);
        await completeStage(reception, stage.id, 'done', { reason: 'قرارداد کاغذی امضا شد، اسکن فردا' });
        const override = await db().selectFrom('audit_logs').select('action').where('action', '=', 'stage.override').executeTakeFirst();
        expect(override).toBeTruthy();

        // Bonding needs an OPG (a clinical rule): reception cannot book past it, even with a reason.
        stage = await w.openStage(patient);
        expect(stage.stage_key).toBe('bonding');
        const day = nextWeekday(6);
        const bonding = { patient_id: patient, appointment_type_id: await w.typeId('bonding'), day, start: '09:00', stage_instance_id: stage.id };
        await rejects(bookAppointment(reception, bonding), 'stage_instance_id', /OPG/);
        await rejects(bookAppointment(reception, { ...bonding, override_reason: 'بیمار OPG را می‌آورد' }), 'override_reason');
        await addDocument(reception, patient, { kind: 'opg' });
        // …and a medical history the clinician has reviewed: recorded by reception, reviewed by the orthodontist.
        await rejects(bookAppointment(reception, bonding), 'stage_instance_id', /سابقه پزشکی/);
        await saveHistory(reception, patient, { answers: { nickel_allergy: { yes: true } } });
        await expect(reviewHistory(reception, patient)).rejects.toMatchObject({ status: 403 });
        await reviewHistory(owner, patient);
        const { id: apptId } = await bookAppointment(reception, bonding);

        // The visit is done: the stage completes with it and the monthly visit opens 28–42 days after today.
        await completeVisit(owner, apptId);
        const appt = await db().selectFrom('appointments').select('status').where('id', '=', apptId).executeTakeFirstOrThrow();
        expect(appt.status).toBe('completed');
        stage = await w.openStage(patient);
        expect(stage.stage_key).toBe('adjustment');
        expect(stage.window_from).toBe(addDays(localDate(), 28));
        expect(stage.window_to).toBe(addDays(localDate(), 42));
        // Booking outside the window is a clinical exception: reception cannot, the orthodontist can with a reason.
        // A week after the bonding visit, so never the same day as it.
        // Booking outside the window is a clinical exception: reception cannot, the orthodontist can with a reason.
        const early = { patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: addDays(day, 7), start: '10:00', stage_instance_id: stage.id };
        await rejects(bookAppointment(reception, early), 'day', /پنجره/);
        await rejects(bookAppointment(reception, { ...early, override_reason: 'سفر بیمار' }), 'override_reason');
        const { id: earlyId } = await bookAppointment(owner, { ...early, override_reason: 'سفر بیمار' });
        const row = await db().selectFrom('appointments').select(['override_reason']).where('id', '=', earlyId).executeTakeFirstOrThrow();
        expect(row.override_reason).toBe('سفر بیمار');

        // A visit with several outcomes needs the clinician's choice.
        await rejects(completeVisit(owner, earlyId), 'outcome');
        await completeVisit(owner, earlyId, { outcome: 'continue' });
        stage = await w.openStage(patient);
        expect(stage.stage_key).toBe('adjustment');
        expect(stage.iteration).toBe(2);

        // Stopping the treatment cancels its upcoming visits, each with an event.
        const next = await bookAppointment(owner, { patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: nextWeekday(0, 7), start: '10:00', stage_instance_id: stage.id, override_reason: 'تست' });
        await rejects(stopTreatment(reception, treatmentId, ''), 'reason');
        await stopTreatment(reception, treatmentId, 'انصراف بیمار');
        const cancelled = await db().selectFrom('appointments').select('status').where('id', '=', next.id).executeTakeFirstOrThrow();
        expect(cancelled.status).toBe('cancelled_by_clinic');
        const ev = await db().selectFrom('appointment_events').select(['to_status', 'reason']).where('appointment_id', '=', next.id).orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(ev).toMatchObject({ to_status: 'cancelled_by_clinic', reason: 'توقف درمان: انصراف بیمار' });
        const inst = await db().selectFrom('process_instances').select('status').where('treatment_id', '=', treatmentId).executeTakeFirstOrThrow();
        expect(inst.status).toBe('cancelled');
    });
});

describe('aligner treatment: lab approval, waiting and versions', () => {
    it('waits for production on a timer, then asks reception to book delivery', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'نگار');
        await addDocument(owner, patient, { kind: 'treatment_plan' });
        await addDocument(owner, patient, { kind: 'contract' });
        // The patient is under 18: the contract stage also waits for the guardian's consent (decisions/0297).
        await addDocument(owner, patient, { kind: 'guardian_consent' });
        await saveHistory(owner, patient, { answers: {} });
        await reviewHistory(owner, patient);
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_aligner'), form: { jaw: 'both' } });
        await completeStage(owner, (await w.openStage(patient)).id, 'done');
        const scan = await w.openStage(patient);
        expect(scan.stage_key).toBe('scan');
        await completeStage(owner, scan.id, 'done');
        const approval = await w.openStage(patient);
        expect(approval.stage_key).toBe('lab_order');
        const labTask = await db().selectFrom('tasks').select('title').where('patient_id', '=', patient).where('title', 'like', '%لابراتوار%').executeTakeFirst();
        expect(labTask).toBeTruthy();
        // Only the clinician approves.
        await expect(completeStage(await w.user(w.assistant), approval.id, 'approved')).rejects.toThrow();
        await completeStage(owner, approval.id, 'approved');
        expect((await w.openStage(patient)).stage_key).toBe('production');
        await runDueTimers(new Date(Date.now() + 22 * 86400_000));
        const delivery = await w.openStage(patient);
        expect(delivery.stage_key).toBe('delivery');
        const task = await db().selectFrom('tasks').select(['assignee_role']).where('patient_id', '=', patient).where('title', 'like', '%تحویل الاینر%').executeTakeFirstOrThrow();
        expect(task.assignee_role).toBe('reception');
    });

    it('keeps running instances on their version until someone moves them', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'آرش');
        await startTreatment(owner, patient, { service_id: await w.serviceId('consultation'), form: {} });
        const proc = await db().selectFrom('process_definitions').select(['id', 'current_version_id']).where('clinic_id', '=', w.clinicId).where('code', '=', 'consultation').executeTakeFirstOrThrow();
        const detail = await processDetail(w.clinicId, proc.id);
        const graph = structuredClone(detail.graph);
        graph.stages[0].key = 'first_visit';
        graph.start = 'first_visit';
        const errors = await saveDraft(owner, proc.id, graph);
        expect(errors).toEqual({});
        const v2 = await publishDraft(owner, proc.id);
        const inst = await db().selectFrom('process_instances').select(['id', 'process_version_id']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(inst.process_version_id).toBe(proc.current_version_id);
        await rejects(migrateInstance(owner, inst.id, v2), 'mapping.consult_visit');
        await migrateInstance(owner, inst.id, v2, { consult_visit: 'first_visit' });
        const moved = await w.openStage(patient);
        expect(moved.stage_key).toBe('first_visit');
        const old = await db().selectFrom('process_versions').select('status').where('id', '=', proc.current_version_id!).executeTakeFirstOrThrow();
        expect(old.status).toBe('retired');
    });
});
