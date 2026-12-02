import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { runAutomation } from '../src/domain/automation/runner.js';
import { createRule } from '../src/domain/automation/rules.js';
import { convertLead, createLead, setLeadStatus } from '../src/domain/crm/leads.js';
import { changeStatus, completeVisit } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** The enquiry's path: record → consultation → «مشاوره شد» → won at treatment start (decisions/0137). */
describe('lead path', () => {
    let w: World;
    const DAY = 86_400_000;
    const today = localDate();
    let minute = 8 * 60;
    const lead = (id: number) => db().selectFrom('leads').select(['status', 'patient_id', 'consulted_at']).where('id', '=', id).executeTakeFirstOrThrow();
    const consult = async (patientId: number) => {
        minute += 30;
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patientId, appointment_type_id: await w.typeId('consult'), day: today, starts_at: zonedInstant(today, minute), ends_at: zonedInstant(today, minute + 20), status: 'confirmed', source: 'staff' })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const followUp = { name: 'پیگیری تصمیم بعد از مشاوره', definition: { trigger: { kind: 'lead_consulted' }, wait_days: 3, actions: [{ type: 'create_task', title: 'تماس: تصمیم درمان', role: 'reception' }], follow_up: { until: { fact: 'document:contract', op: 'exists' }, every_days: 14, max_times: 3 } } };
    const ruleTasks = (patientId: number) => db().selectFrom('tasks').select(['title', 'status']).where('patient_id', '=', patientId).where('source', '=', 'rule').execute();

    beforeAll(async () => {
        w = await World.build();
    });

    it('stays open with a light record, becomes «مشاوره شد» after the visit and is won at treatment start', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        await createRule(owner, followUp);
        const id = await createLead(desk, { name: 'نگار صالحی', mobile: '09125550001' });
        const patient = await convertLead(desk, id, {});
        expect(await lead(id)).toMatchObject({ status: 'new', patient_id: patient, consulted_at: null });

        const appt = await consult(patient);
        await changeStatus(desk, appt, 'checked_in');
        await completeVisit(owner, appt);
        expect(await lead(id)).toMatchObject({ status: 'consulted', consulted_at: expect.any(Date) });

        const start = new Date();
        await runAutomation(start);
        await runAutomation(new Date(start.getTime() + 3 * DAY + 60_000));
        expect(await ruleTasks(patient)).toEqual([{ title: 'تماس: تصمیم درمان', status: 'open' }]);

        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        expect((await lead(id)).status).toBe('won');
        await runAutomation(new Date(start.getTime() + 3 * DAY + 120_000));
        expect(await ruleTasks(patient)).toEqual([{ title: 'تماس: تصمیم درمان', status: 'done' }]);
    });

    it('stops following someone who said no, and leaves a patient’s leads alone', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const id = await createLead(desk, { name: 'کاوه', mobile: '09125550002' });
        const patient = await convertLead(desk, id, {});
        await completeVisit(owner, await consult(patient));
        const start = new Date();
        await runAutomation(start);
        await setLeadStatus(desk, id, { status: 'lost', reason: 'price' });
        await runAutomation(new Date(start.getTime() + 3 * DAY + 60_000));
        expect(await ruleTasks(patient)).toEqual([]);
        const run = await db().selectFrom('automation_runs').select('outcome').where('lead_id', '=', id).executeTakeFirstOrThrow();
        expect(run.outcome).toBe('reached');

        // A patient under treatment who calls again: the visit does not reopen anything.
        const p = await w.patient(w.clinicId, 'در درمان');
        await startTreatment(owner, p, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const again = await createLead(desk, { name: 'در درمان', mobile: '09125550003' });
        await db().updateTable('leads').set({ patient_id: p }).where('id', '=', again).execute();
        await completeVisit(owner, await consult(p));
        expect((await lead(again)).status).toBe('new');
    });
});
