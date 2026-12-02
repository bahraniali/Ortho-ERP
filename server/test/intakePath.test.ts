import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage, runDueTimers } from '../src/domain/bpms/engine.js';
import { recordDocument as addDocument } from '../src/domain/patients/documents.js';
import { startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/**
 * The starter consultation follows the owner's intake flowchart (decisions/0175): OPG before the
 * first visit, the down payment, the records chased at 7 days and 3 weeks, and the prerequisite
 * treatments chased every month until the referrals come back.
 */
describe('the orthodontic intake path', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });
    const DAY = 86_400_000;
    let clock = Date.now();
    /** Let `days` pass for the process's waiting stages. */
    const pass = async (days: number) => {
        clock += days * DAY;
        await runDueTimers(new Date(clock));
    };
    const at = async (patient: number) => (await w.openStage(patient)).stage_key;
    const finish = async (patient: number, outcome: string) => completeStage(await w.user(w.owner), (await w.openStage(patient)).id, outcome);

    it('holds the consult visit for the OPG, then chases the records at 7 days and 3 weeks', async () => {
        const patient = await w.patient(w.clinicId, 'سارا');
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        expect(await at(patient)).toBe('consult_visit');
        const e = await finish(patient, 'records').then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        expect((e as ValidationError).errors.reason).toMatch(/OPG/);

        await addDocument(await w.user(w.owner), patient, { kind: 'opg' });
        await finish(patient, 'records');
        expect(await at(patient)).toBe('file_and_advance');
        await finish(patient, 'done');
        expect(await at(patient)).toBe('records_visit');
        await finish(patient, 'done');
        expect(await at(patient)).toBe('records_wait');

        await pass(8);
        expect(await at(patient)).toBe('records_call');
        await finish(patient, 'done');
        await pass(15);
        expect(await at(patient)).toBe('records_decide');
        await finish(patient, 'again');

        await addDocument(await w.user(w.owner), patient, { kind: 'ceph' });
        await pass(15);
        expect(await at(patient)).toBe('treatment_plan');
    });

    it('chases the prerequisite treatments every month until the referrals come back', async () => {
        const patient = await w.patient(w.clinicId, 'نیما');
        await addDocument(await w.user(w.owner), patient, { kind: 'opg' });
        await addDocument(await w.user(w.owner), patient, { kind: 'ceph' });
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        for (const outcome of ['records', 'done', 'done']) await finish(patient, outcome);
        await pass(8);
        expect(await at(patient)).toBe('treatment_plan');
        await finish(patient, 'prerequisites');
        expect(await at(patient)).toBe('prereq_refer');
        const letter = await db()
            .insertInto('letters')
            .values({ clinic_id: w.clinicId, patient_id: patient, template_code: 'x', template_version: 1, purpose: 'referral', recipient_kind: 'external', recipient_name: 'دکتر عمومی', subject: 'ترمیم', body: '-', attachments: '[]', request: JSON.stringify([{ code: 'restoration', details: { teeth: [16] } }]), reply_kind: 'report', status: 'sent', clinician_id: w.clinicianStaffId, created_by: w.owner.id, sent_at: new Date() })
            .executeTakeFirstOrThrow();
        await finish(patient, 'done');

        await pass(31);
        expect(await at(patient)).toBe('prereq_call');
        await finish(patient, 'later');
        await db().updateTable('letters').set({ status: 'answered' }).where('id', '=', Number(letter.insertId)).execute();
        await pass(31);
        expect(await at(patient)).toBe('bond_booking');
    });
});
