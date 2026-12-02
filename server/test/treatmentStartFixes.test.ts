import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { bookingTaskRef } from '../src/domain/bpms/advance.js';
import { tickChecklist } from '../src/domain/bpms/checklist.js';
import { completeStage, instanceView } from '../src/domain/bpms/engine.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { treatmentReadiness } from '../src/domain/services/readiness.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { createTask } from '../src/domain/tasks/tasks.js';
import { patientBundles } from '../src/domain/treatments/bundles.js';
import { nextWeekday, World } from './world.js';

/**
 * Phase 1 of the treatment overhaul (decisions/0295): a free booking joins the stage waiting for it, a zero price
 * is confirmed, the stage checklist is kept, and the bundle card tells a bookable visit from a step before it.
 */
describe('treatment start fixes (decisions/0295)', () => {
    let w: World;
    let fixed: number;
    const form = { jaw: 'both', bracket: 'metal', months: '18' };

    beforeAll(async () => {
        w = await World.build();
        fixed = await w.serviceId('ortho_fixed');
    });

    /** A fixed-braces patient past the contract and the bonding: the monthly visit waits to be booked. */
    const atMonthly = async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: fixed, clinician_id: w.clinicianStaffId, form });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        const stage = await w.openStage(patient);
        expect(stage.stage_key).toBe('adjustment');
        return { patient, stage };
    };
    const linkOf = async (id: number) => (await db().selectFrom('appointments').select('stage_instance_id').where('id', '=', id).executeTakeFirstOrThrow()).stage_instance_id;

    it('links a booking made without a stage to the open stage of the same visit type, closing its booking task', async () => {
        const reception = await w.user(w.reception);
        const { patient, stage } = await atMonthly();
        await createTask({ clinicId: w.clinicId, patientId: patient, stageInstanceId: stage.id, source: 'process', sourceRef: bookingTaskRef(stage.id), title: 'نوبت «ویزیت ماهانه»', role: 'reception' });
        // Another type stays a visit of its own.
        const other = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(0, 28), start: '09:00' });
        expect(await linkOf(other.id)).toBeNull();
        // So does one the desk books apart on purpose.
        const apart = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: nextWeekday(1, 28), start: '10:00', link_stage: false });
        expect(await linkOf(apart.id)).toBeNull();
        const { id } = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: nextWeekday(0, 28), start: '10:00' });
        expect(await linkOf(id)).toBe(stage.id);
        const open = await db().selectFrom('tasks').select('id').where('source_ref', '=', bookingTaskRef(stage.id)).where('status', '=', 'open').execute();
        expect(open).toEqual([]);
        const [bundle] = await patientBundles(w.clinicId, patient);
        expect(bundle.state.code).toBe('next_visit');
        // A second visit of that type finds the stage taken and stays free.
        const again = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: nextWeekday(2, 28), start: '10:00' });
        expect(await linkOf(again.id)).toBeNull();
    });

    it('leaves a booking free when the stage would need a reason (outside its window)', async () => {
        const reception = await w.user(w.reception);
        const { patient } = await atMonthly();
        const { id } = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: nextWeekday(0, 3), start: '11:00' });
        expect(await linkOf(id)).toBeNull();
    });

    it('says the next step before the contract, and offers the booking once a visit can be booked', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: fixed, clinician_id: w.clinicianStaffId, form });
        expect((await patientBundles(w.clinicId, patient))[0].state).toEqual({ code: 'next_step', label: 'امضای طرح درمان و قرارداد' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        const bonding = await w.openStage(patient);
        expect((await patientBundles(w.clinicId, patient))[0].state).toEqual({ code: 'no_visit', stage_instance_id: bonding.id });
    });

    it('keeps the stage checklist ticks with the stage, for this clinic only', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: fixed, clinician_id: w.clinicianStaffId, form });
        const contract = await w.openStage(patient);
        await tickChecklist(owner, contract.id, { line: 1, done: true });
        await tickChecklist(owner, contract.id, { line: 0, done: true });
        await tickChecklist(owner, contract.id, { line: 0, done: false });
        const inst = await db().selectFrom('process_instances').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect((await instanceView(owner, inst.id)).open[0]).toMatchObject({ checklist: expect.any(Array), checked: [1] });
        await expect(tickChecklist(owner, contract.id, { line: 9, done: true })).rejects.toMatchObject({ errors: { line: expect.any(String) } });
        await expect(tickChecklist(await w.user(w.otherOwner, w.otherClinicId), contract.id, { line: 0, done: true })).rejects.toMatchObject({ status: 404 });
        expect((await (await w.as(w.owner)).post(`/stages/${contract.id}/checklist`, { line: 0, done: true })).status).toBe(303);
        await completeStage(owner, contract.id, 'done', { reason: 'آزمون' });
        await expect(tickChecklist(owner, contract.id, { line: 0, done: false })).rejects.toMatchObject({ errors: { line: expect.any(String) } });
    });

    it('starts a treatment priced at nothing from the desk only once confirmed, and calls it not ready', async () => {
        const patient = await w.patient();
        const desk = await w.as(w.owner);
        const body = { service_id: fixed, clinician_id: w.clinicianStaffId, form };
        expect((await desk.post(`/patients/${patient}/treatments`, body)).status).toBe(422);
        expect(await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
        expect((await desk.post(`/patients/${patient}/treatments`, { ...body, zero_price_ok: true })).status).toBe(303);
        // A free consultation needs no confirmation (decided by the development team, to review).
        expect((await desk.post(`/patients/${await w.patient()}/treatments`, { service_id: await w.serviceId('consultation'), clinician_id: w.clinicianStaffId, form: {} })).status).toBe(303);
        const rows = await treatmentReadiness(w.clinicId);
        expect(rows.find((r) => r.id === fixed)?.cells.price).toBe('none');
    });

    it('counts a price as set only when every level has one', async () => {
        const owner = await w.user(w.owner);
        const def = (await serviceDetail(w.clinicId, fixed)).definition;
        const levels = [
            { key: 'metal', label: 'فلزی', amount: 300_000_000, answers: { bracket: 'metal' } },
            { key: 'ceramic', label: 'سرامیکی', amount: 0, answers: { bracket: 'ceramic' } },
        ];
        expect(await saveServiceDraft(owner, fixed, { ...def, pricing: { ...def.pricing, levels, default_level: 'metal' } })).toEqual({});
        await publishService(owner, fixed);
        expect((await treatmentReadiness(w.clinicId)).find((r) => r.id === fixed)?.cells.price).toBe('none');
        const priced = levels.map((l) => ({ ...l, amount: l.amount || 400_000_000 }));
        expect(await saveServiceDraft(owner, fixed, { ...def, pricing: { ...def.pricing, levels: priced, default_level: 'metal' } })).toEqual({});
        await publishService(owner, fixed);
        expect((await treatmentReadiness(w.clinicId)).find((r) => r.id === fixed)?.cells.price).toBe('ok');
    });
});
