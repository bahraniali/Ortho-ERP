import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { convertLead, createLead, startConsultation } from '../src/domain/crm/leads.js';
import { adjustLedger } from '../src/domain/payments/ledger.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** A request made once per form (decisions/0261), and a lead linked to a patient only by id (decisions/0264). */
describe('request keys and lead links', () => {
    let w: World;
    const count = async (table: 'patients' | 'patient_treatments' | 'patient_ledger', column: 'clinic_id' | 'patient_id', id: number) =>
        Number((await db().selectFrom(table).select((e) => e.fn.countAll<number>().as('n')).where(column, '=', id).executeTakeFirstOrThrow()).n);

    beforeAll(async () => {
        w = await World.build();
    });

    it('converts a lead once: the same request returns the same record, another one is refused', async () => {
        const desk = await w.user(w.reception);
        const lead = await createLead(desk, { name: 'سارا محمدی', mobile: '09127770001' });
        const before = await count('patients', 'clinic_id', w.clinicId);
        const key = randomUUID();
        const [a, b] = await Promise.all([convertLead(desk, lead, { request_key: key }), convertLead(desk, lead, { request_key: key })]);
        expect(a).toBe(b);
        expect(await count('patients', 'clinic_id', w.clinicId)).toBe(before + 1);
        await expect(convertLead(desk, lead, { request_key: randomUUID() })).rejects.toMatchObject({ errors: { patient_id: expect.any(String) } });
    });

    it('starts a treatment and writes a ledger row once per request key', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'نیما');
        const key = randomUUID();
        const input = { service_id: await w.serviceId('consultation'), form: {}, request_key: key };
        expect(await startTreatment(owner, patient, input)).toBe(await startTreatment(owner, patient, input));
        expect(await count('patient_treatments', 'patient_id', patient)).toBe(1);
        const finance = await w.user(w.finance);
        const row = { kind: 'charge', amount: 500_000, note: 'هزینهٔ عکس', request_key: randomUUID() };
        expect(await adjustLedger(finance, patient, row)).toBe(await adjustLedger(finance, patient, row));
        expect(await count('patient_ledger', 'patient_id', patient)).toBe(1);
    });

    it('never closes or takes over a lead only because the mobile matches', async () => {
        const desk = await w.user(w.reception);
        const lead = await createLead(desk, { name: 'خواهر بیمار', mobile: '09127770002' });
        const patient = await w.patient(w.clinicId, 'برادر');
        await db().updateTable('patients').set({ mobile: '09127770002' }).where('id', '=', patient).execute();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const after = await db().selectFrom('leads').select(['status', 'patient_id']).where('id', '=', lead).executeTakeFirstOrThrow();
        expect(after).toEqual({ status: 'new', patient_id: null });
        // The desk is told about the lead with the same mobile instead of getting a second open one.
        await expect(startConsultation(desk, patient, {})).rejects.toMatchObject({ errors: { patient: expect.stringContaining('خواهر بیمار') } });
    });
});
