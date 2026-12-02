import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { recordMoves } from '../src/domain/inventory/ledger.js';
import { earningOf, earningsBoard, saveEarningRule } from '../src/domain/payments/earnings.js';
import { treatmentProfits } from '../src/domain/payments/treatmentProfit.js';
import { startTreatment } from '../src/domain/services/store.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Material costs in doctor earnings and per treatment (decisions/0100). Rials. */
describe('material costs', () => {
    let w: World;
    let treatment: number;

    beforeAll(async () => {
        w = await World.build();
        const fin = await w.user(w.finance);
        const patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'walk_in', day: localDate(), arrived_at: new Date() }).executeTakeFirstOrThrow();
        const s = await db().insertInto('clinical_sessions').values({ clinic_id: w.clinicId, visit_id: Number(v.insertId), patient_id: patient, treatment_id: treatment, clinician_id: w.clinicianStaffId, status: 'signed', signed_at: new Date() }).executeTakeFirstOrThrow();
        const session = Number(s.insertId);
        const bracket = await saveItem(fin, null, { name: 'براکت', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 20 });
        const main = (await clinicLocations(w.clinicId))[0].id;
        // Three brackets out at 50,000 each, one given back by an amendment: 100,000 used.
        await recordMoves(db(), w.clinicId, null, [
            { item_id: bracket, location_id: main, qty: -3, kind: 'use', unit_cost: 50_000, ref_type: 'session', ref_id: session },
            { item_id: bracket, location_id: main, qty: 1, kind: 'use_return', unit_cost: 50_000, ref_type: 'session', ref_id: session },
            { item_id: bracket, location_id: main, qty: -5, kind: 'use', unit_cost: 50_000, ref_type: 'manual', ref_id: null },
        ]);
        const charge = { clinic_id: w.clinicId, patient_id: patient, treatment_id: treatment, occurred_at: new Date() };
        await db().insertInto('patient_ledger').values([{ ...charge, kind: 'charge', amount: 1_000_000, effect: 1_000_000, ref: 'test:c' }, { ...charge, kind: 'payment', amount: 400_000, effect: -400_000, ref: 'test:p' }]).execute();
    });

    it('takes the percent after materials only when the rule says so', () => {
        const work = { billed: 1_000_000, collected: 400_000, materials: 100_000, lab: 0, catalogue: 0, actions: {} };
        const rule = { id: 1, version: 1, basis: 'billed' as const, percent: 30, deduct_materials: false, deduct_lab: true, per_action: {} };
        expect(earningOf(rule, work).share).toBe(300_000);
        expect(earningOf({ ...rule, deduct_materials: true }, work).share).toBe(270_000);
        expect(earningOf({ ...rule, deduct_materials: true }, { ...work, materials: 2_000_000 }).share).toBe(0);
    });

    it('counts the doctor\'s session stock in their earnings, and refuses a deduction without a percent', async () => {
        const fin = await w.user(w.finance);
        await expect(saveEarningRule(fin, { staff_id: w.clinicianStaffId, basis: 'none', deduct_materials: true })).rejects.toMatchObject({ errors: { deduct_materials: expect.any(String) } });
        await saveEarningRule(fin, { staff_id: w.clinicianStaffId, basis: 'billed', percent: 30, deduct_materials: true });
        const board = await earningsBoard(w.clinicId, localDate(), localDate());
        const doctor = board.doctors.find((d) => d.staff_id === w.clinicianStaffId)!;
        expect(doctor.work).toMatchObject({ billed: 1_000_000, collected: 400_000, materials: 100_000 });
        expect(doctor.earning.share).toBe(270_000);
    });

    it('shows each treatment\'s billed, collected, materials and margin', async () => {
        const [row] = (await treatmentProfits(w.clinicId)).filter((t) => t.id === treatment);
        expect(row).toMatchObject({ billed: 1_000_000, collected: 400_000, materials: 100_000, margin: 900_000, status: 'active' });
        expect(await treatmentProfits(w.otherClinicId)).toEqual([]);
    });
});
