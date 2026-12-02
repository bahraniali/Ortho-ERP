import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { myGaps } from '../src/domain/completion/gaps.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World, type Person } from './world.js';

/** «تکمیل پرونده»: gaps from rules, given to their owners, answered or filled (decisions/0082). */
describe('the record completion engine', () => {
    let w: World;
    let patient: number;
    let treatment: number;
    let visit: number;
    const yesterday = addDays(localDate(), -1);
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'walk_in', status: 'done', day: yesterday, clinician_id: w.clinicianStaffId, arrived_at: zonedInstant(yesterday, 600) }).executeTakeFirstOrThrow();
        visit = Number(v.insertId);
        const plan = await db().insertInto('payment_plans').values({ clinic_id: w.clinicId, patient_id: patient, treatment_id: treatment, title: 'اقساط ارتودنسی', total: 30_000_000 }).executeTakeFirstOrThrow();
        await db().insertInto('plan_installments').values([
            { clinic_id: w.clinicId, plan_id: Number(plan.insertId), seq: 1, due_on: addDays(localDate(), -10), amount: 10_000_000 },
            { clinic_id: w.clinicId, plan_id: Number(plan.insertId), seq: 2, due_on: addDays(localDate(), 20), amount: 20_000_000 },
        ]).execute();
    });

    /** The gap types this person owns on the test patient, each once. */
    const typesOf = async (p: Person) => [...new Set((await myGaps(await w.user(p))).gaps.filter((g) => g.patient.id === patient).map((g) => g.type))].sort();

    it('gives each gap to whoever can fill it', async () => {
        expect(await typesOf(w.owner)).toEqual(['contract_unsigned', 'document_missing', 'installment_overdue', 'patient_details', 'visit_unrecorded']);
        expect(await typesOf(w.reception)).toEqual(['contract_unsigned', 'document_missing', 'installment_overdue', 'patient_details']); // the ortho service asks for its records
        expect(await typesOf(w.assistant)).toEqual(['visit_unrecorded']); // drafts for the doctors
        expect(await typesOf(w.finance)).toEqual(['installment_overdue']);
        expect((await (await w.as(w.reception)).get('/completion')).status).toBe(200);
    });

    it('drops a gap once the record is filled, wherever it was filled', async () => {
        const s = await db().insertInto('clinical_sessions').values({ clinic_id: w.clinicId, visit_id: visit, patient_id: patient, treatment_id: treatment, clinician_id: w.clinicianStaffId }).executeTakeFirstOrThrow();
        await db().insertInto('clinical_actions').values({ clinic_id: w.clinicId, session_id: Number(s.insertId), code: 'note' }).execute();
        const owner = await typesOf(w.owner);
        expect(owner).not.toContain('visit_unrecorded');
        expect(owner).toContain('session_unsigned'); // written yesterday, not signed
        expect(await typesOf(w.assistant)).toEqual([]); // the signature is the doctor's
        await db().updateTable('patients').set({ national_code: 'sealed', national_code_hash: 'h' }).where('id', '=', patient).execute();
        expect(await typesOf(w.reception)).not.toContain('patient_details');
    });

    it('takes «مورد ندارد» with a reason and «بعداً» until a day, only on the person\'s own gaps', async () => {
        const reception = await w.as(w.reception);
        const contract = `contract_unsigned:treatment:${treatment}`;
        expect((await reception.post('/completion/marks', { key: contract, mark: 'not_applicable' })).status).toBe(422);
        expect((await reception.post('/completion/marks', { key: contract, mark: 'later', until: localDate() })).status).toBe(422);
        expect((await (await w.as(w.finance)).post('/completion/marks', { key: contract, mark: 'not_applicable', reason: 'x' })).status).toBe(404);
        expect((await reception.post('/completion/marks', { key: contract, mark: 'later', until: addDays(localDate(), 3) })).status).toBe(303);
        expect(await typesOf(w.reception)).toEqual(['document_missing', 'installment_overdue']);
        expect(await typesOf(w.owner)).not.toContain('contract_unsigned');
        // On that day it comes back.
        const back = (await myGaps(await w.user(w.reception), addDays(localDate(), 3))).gaps.filter((g) => g.patient.id === patient).map((g) => g.type);
        expect(back).toContain('contract_unsigned');
    });

    it('runs only the rules the clinic switched on', async () => {
        await setPolicy(w.clinicId, 'clinic', 0, 'completion.gaps', ['visit_unrecorded'], w.owner.id);
        expect(await typesOf(w.reception)).toEqual([]);
        expect(await typesOf(w.finance)).toEqual([]);
    });
});
