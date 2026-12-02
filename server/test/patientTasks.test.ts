import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { patientTasks } from '../src/domain/tasks/patientTasks.js';
import { createTask } from '../src/domain/tasks/tasks.js';
import { World } from './world.js';

/** The patient file's tasks: the patient's own and their leads', once each, this clinic's only (debt review 2026-11-15). */
describe('patientTasks', () => {
    let w: World;
    let patient: number;
    const ids: Record<string, number> = {};

    const lead = async (clinicId: number, patientId: number | null, mobile: string) =>
        Number((await db().insertInto('leads').values({ clinic_id: clinicId, name: 'متقاضی', mobile, source: 'phone', patient_id: patientId }).executeTakeFirstOrThrow()).insertId);

    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        const other = await w.patient(w.clinicId, 'سارا');
        const ownLead = await lead(w.clinicId, patient, '09350000011');
        const strangerLead = await lead(w.clinicId, other, '09350000012');
        const foreignLead = await lead(w.otherClinicId, patient, '09350000013');
        ids.named = await createTask({ clinicId: w.clinicId, title: 'نام بیمار', patientId: patient, role: 'reception' });
        ids.ofLead = await createTask({ clinicId: w.clinicId, title: 'سرنخ بیمار', leadId: ownLead, role: 'reception' });
        ids.both = await createTask({ clinicId: w.clinicId, title: 'هر دو', patientId: patient, leadId: ownLead, role: 'reception' });
        ids.otherPatient = await createTask({ clinicId: w.clinicId, title: 'بیمار دیگر', patientId: other, role: 'reception' });
        ids.otherLead = await createTask({ clinicId: w.clinicId, title: 'سرنخ دیگر', leadId: strangerLead, role: 'reception' });
        ids.foreign = await createTask({ clinicId: w.otherClinicId, title: 'مطب دیگر', leadId: foreignLead, role: 'reception' });
    });

    it('lists the tasks naming the patient and those of the patient\'s leads, each once', async () => {
        const rows = await db().selectFrom(patientTasks(w.clinicId, patient).as('t')).select('t.id').execute();
        expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([ids.named, ids.ofLead, ids.both].sort((a, b) => a - b));
    });

    it('reads only the given clinic\'s tasks and leads', async () => {
        const rows = await db().selectFrom(patientTasks(w.otherClinicId, patient).as('t')).select('t.id').execute();
        expect(rows.map((r) => r.id)).toEqual([ids.foreign]);
    });
});
