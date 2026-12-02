import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { earningsBoard } from '../src/domain/payments/earnings.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «کارکرد پزشک»: rules per doctor, the live board and period settlements (decisions/0081). Rials. */
describe('doctor earnings', () => {
    let w: World;
    const yesterday = addDays(localDate(), -1);
    const noon = (day: string) => zonedInstant(day, 720);
    beforeAll(async () => {
        w = await World.build();
    });

    /** A ledger row as the ledger writes it (effect signed by kind). */
    const row = async (patient: number, kind: string, amount: number, at: Date, link: { appointment_id?: number; treatment_id?: number; reverses_id?: number } = {}) => {
        const sign = ['charge', 'penalty', 'refund'].includes(kind) ? 1 : -1;
        const r = await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: patient, kind, amount, effect: kind === 'reversal' ? -amount : sign * amount, ref: `test:${Math.random()}`, occurred_at: at, ...link }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };

    /** A signed session of the clinic's doctor with these actions; `firstSigned` when it was amended since. */
    const session = async (patient: number, codes: string[], signedAt: Date, firstSigned?: Date) => {
        const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'walk_in', day: yesterday, arrived_at: signedAt }).executeTakeFirstOrThrow();
        const s = await db().insertInto('clinical_sessions').values({ clinic_id: w.clinicId, visit_id: Number(v.insertId), patient_id: patient, clinician_id: w.clinicianStaffId, status: 'signed', signed_at: signedAt }).executeTakeFirstOrThrow();
        const id = Number(s.insertId);
        for (const code of codes) await db().insertInto('clinical_actions').values({ clinic_id: w.clinicId, session_id: id, code }).execute();
        if (firstSigned) await db().insertInto('clinical_session_amendments').values({ clinic_id: w.clinicId, session_id: id, reason: 'اصلاح', previous: '', previous_signed_at: firstSigned }).execute();
    };

    it('credits each row to the visit\'s or the treatment\'s doctor, nets reversals, and prices signed actions once', async () => {
        const finance = await w.as(w.finance);
        expect((await finance.put('/earnings/rules', { staff_id: w.clinicianStaffId, basis: 'collected', percent: 30, per_action: { bond: 1_000_000 } })).status).toBe(303);
        expect((await finance.put('/earnings/rules', { staff_id: w.clinicianStaffId, basis: 'collected', percent: 0 })).status).toBe(422);
        expect((await finance.put('/earnings/rules', { staff_id: w.clinicianStaffId, basis: 'none', per_action: { nothing_like_this: 5 } })).status).toBe(422);
        expect((await (await w.as(w.reception)).put('/earnings/rules', { staff_id: w.clinicianStaffId, basis: 'none' })).status).toBe(403);
        // Another clinic's owner cannot name this clinic's doctor.
        expect((await (await w.as(w.otherOwner)).put('/earnings/rules', { staff_id: w.clinicianStaffId, basis: 'none', per_action: { bond: 1 } })).status).toBe(422);

        const patient = await w.patient();
        const at = noon(yesterday);
        const a = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), clinician_id: w.clinicianStaffId, day: yesterday, starts_at: at, ends_at: at, status: 'completed', source: 'staff' }).executeTakeFirstOrThrow();
        const appointment = Number(a.insertId);
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        await row(patient, 'charge', 10_000_000, at, { appointment_id: appointment });
        await row(patient, 'payment', 6_000_000, at, { appointment_id: appointment });
        const wrong = await row(patient, 'charge', 4_000_000, at, { treatment_id: treatment });
        await row(patient, 'reversal', 4_000_000, at, { reverses_id: wrong });
        await row(patient, 'refund', 1_000_000, at, { appointment_id: appointment });
        await row(patient, 'charge', 2_000_000, at);
        await session(patient, ['bond', 'bond', 'note'], at);
        await session(patient, ['bond'], at, noon(addDays(yesterday, -40))); // amended: paid in its first period

        const board = await earningsBoard(w.clinicId, yesterday, yesterday);
        const doctor = board.doctors.find((d) => d.staff_id === w.clinicianStaffId)!;
        expect(doctor.work).toEqual({ billed: 10_000_000, collected: 5_000_000, materials: 0, lab: 0, catalogue: 0, actions: { bond: 2, note: 1 } });
        expect(doctor.earning).toEqual({ share: 1_500_000, actions: 2_000_000, fees: 0, total: 3_500_000 });
        expect(board.unassigned).toEqual({ billed: 2_000_000, collected: 0, catalogue: 0 });
    });

    it('settles a period once, keeps its figures, and starts the next one the day after', async () => {
        const finance = await w.as(w.finance);
        expect((await finance.post('/earnings/settlements', { staff_id: w.clinicianStaffId, to: yesterday })).status).toBe(422); // a first period needs its start
        expect((await finance.post('/earnings/settlements', { staff_id: w.clinicianStaffId, to: localDate(), from: yesterday })).status).toBe(422); // today is not over
        expect((await finance.post('/earnings/settlements', { staff_id: w.clinicianStaffId, from: yesterday, to: yesterday, note: '' })).status).toBe(303); // the form's empty note
        expect((await finance.post('/earnings/settlements', { staff_id: w.clinicianStaffId, from: yesterday, to: yesterday })).status).toBe(422); // a retried click
        const settled = await db().selectFrom('earning_settlements').selectAll().where('staff_id', '=', w.clinicianStaffId).execute();
        expect(settled).toHaveLength(1);
        expect(settled[0]).toMatchObject({ period_from: yesterday, period_to: yesterday, amount: 3_500_000, billed: 10_000_000, collected: 5_000_000 });
        // A later rule changes the live board, never a settled period.
        expect((await finance.put('/earnings/rules', { staff_id: w.clinicianStaffId, basis: 'billed', percent: 10 })).status).toBe(303);
        expect((await db().selectFrom('earning_settlements').select('amount').where('id', '=', settled[0].id).executeTakeFirstOrThrow()).amount).toBe(3_500_000);
        const board = await earningsBoard(w.clinicId, yesterday, yesterday);
        expect(board.doctors.find((d) => d.staff_id === w.clinicianStaffId)).toMatchObject({ earning: { total: 1_000_000 }, next_from: localDate() });
    });

    it('shows a doctor only their own earnings, and nobody else that page', async () => {
        expect((await (await w.as(w.owner)).get('/earnings/mine')).status).toBe(200);
        expect((await (await w.as(w.reception)).get('/earnings/mine')).status).toBe(403);
        expect((await (await w.as(w.reception)).get('/earnings')).status).toBe(403);
        expect((await (await w.as(w.finance)).get('/earnings')).status).toBe(200);
    });
});
