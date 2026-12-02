import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { createLead, convertLead, setLeadStatus } from '../src/domain/crm/leads.js';
import { advancesWithin } from '../src/domain/payments/advances.js';
import { receiveAdvance } from '../src/domain/payments/receive.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { bookAppointment, completeVisit } from '../src/domain/scheduling/booking.js';
import { lockAppointment, setStatus } from '../src/domain/scheduling/transitions.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { publishService, startTreatment } from '../src/domain/services/store.js';
import { dataHealth } from '../src/domain/system/dataHealth.js';
import { recordManualCall } from '../src/domain/telephony/calls.js';
import { planPage, savePlan } from '../src/domain/treatments/plans.js';
import { startTreatmentPlan } from '../src/domain/treatments/planStart.js';
import { sameTeeth } from '../src/domain/treatments/planRows.js';
import { addDays, localDate } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

/**
 * Phase A of the owner's review of 2026-11-10 (decisions/0303): the money and logic bugs. A single start takes the
 * plan's row, «شروع طرح» keeps the doctor rule, the plan's discount stays under every row's cap, a visit owes its fee
 * however it is closed, advances apply across the plan, and a lead is «نوبت گرفت» only from a booked visit.
 */
describe('money and logic fixes (decisions/0303)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    const ids: Record<string, number> = {};
    const PRICES: Record<string, number> = { restorative: 30_000_000, endodontic: 40_000_000 };
    const terms = { down_payment: 0, split: 'count', count: 2, every_months: 1, first_due_on: localDate() };

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        await addGeneralSet(owner);
        for (const code of ['restorative', 'endodontic']) {
            const s = await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
            const draft = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', s.id).where('status', '=', 'draft').executeTakeFirstOrThrow();
            const d = readJson<{ pricing: { base: number; levels: Array<{ amount: number }> } }>(draft.definition, null as never);
            d.pricing.base = PRICES[code];
            d.pricing.levels = d.pricing.levels.map((l) => ({ ...l, amount: PRICES[code] }));
            await db().updateTable('service_versions').set({ definition: toJson(d) }).where('id', '=', draft.id).execute();
            await publishService(owner, s.id);
            ids[code] = s.id;
        }
    });

    const adult = async () => {
        const id = await w.patient();
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', id).execute();
        return id;
    };
    const rowsOf = (patient: number) =>
        db().selectFrom('treatment_plan_rows as r').innerJoin('treatment_bundles as b', 'b.id', 'r.bundle_id').select(['r.id', 'r.service_id', 'r.treatment_id', 'r.origin', 'r.seq']).where('b.patient_id', '=', patient).orderBy('r.seq').execute();

    it('tells the same teeth: equal sets, or either naming none', () => {
        expect(sameTeeth([36, 14], [14, 36])).toBe(true);
        expect(sameTeeth([], [14])).toBe(true);
        expect(sameTeeth([14], [15])).toBe(false);
        expect(sameTeeth([14, 15], [14])).toBe(false);
    });

    it('a treatment started alone takes the plan\'s unstarted row of the same teeth, so «شروع طرح» never starts it again', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [{ service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] }, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, teeth: [36] }] });
        const t = await startTreatment(owner, patient, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, form: { teeth: '۳۶', material: 'composite' } });
        const rows = await rowsOf(patient);
        expect(rows).toHaveLength(2);
        expect(rows[1]).toMatchObject({ service_id: ids.restorative, treatment_id: t, origin: 'single', seq: 2 });
        expect((await planPage(reception, patient, null)).totals.amount).toBe(70_000_000);
        // Another tooth is another treatment: a row of its own.
        const other = await startTreatment(owner, patient, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, form: { teeth: '۴۶', material: 'composite' } });
        expect((await rowsOf(patient)).map((r) => r.treatment_id)).toEqual([null, t, other]);
        await startTreatmentPlan(owner, plan, {});
        const restorations = await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).where('service_id', '=', ids.restorative).execute();
        expect(restorations).toHaveLength(2);
    });

    it('lists a row doubled before the fix on «سلامت داده», and removes nothing itself', async () => {
        const patient = await adult();
        await savePlan(reception, patient, { rows: [{ service_id: ids.restorative, clinician_id: w.clinicianStaffId, teeth: [26] }] });
        const [planned] = await rowsOf(patient);
        // The old start added its own row: make one as it did.
        await db().updateTable('treatment_plan_rows').set({ service_id: ids.endodontic }).where('id', '=', planned.id).execute();
        await startTreatment(owner, patient, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, form: { teeth: '۲۶', material: 'composite' } });
        await db().updateTable('treatment_plan_rows').set({ service_id: ids.restorative }).where('id', '=', planned.id).execute();
        const found = (await dataHealth(w.clinicId)).find((f) => f.key === 'plan_row_twice');
        expect(found?.items).toEqual([expect.objectContaining({ link: `/patients/${patient}/plan` })]);
        expect(await rowsOf(patient)).toHaveLength(2);
    });

    it('«شروع طرح» keeps the doctor rule of «شروع درمان»: a row left «بعداً» stops the start', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [{ service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] }, { service_id: ids.restorative, clinician_id: null, teeth: [36] }] });
        await expect(startTreatmentPlan(owner, plan, {})).rejects.toMatchObject({ errors: { 'rows.1': expect.stringContaining('پزشک') } });
        expect(await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
    });

    it('keeps the plan\'s discount under the lowest cap among its rows, not the first row\'s', async () => {
        await setPolicy(w.clinicId, 'clinic', 0, 'pricing.discount_caps', { clinician: 10, reception: 10, finance: 10, assistant: 0 }, w.owner.id);
        await setPolicy(w.clinicId, 'service', ids.restorative, 'pricing.discount_caps', { clinician: 2, reception: 2, finance: 2, assistant: 0 }, w.owner.id);
        const patient = await adult();
        const rows = [{ service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] }, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, teeth: [36] }];
        // 5% of 70 000 000 passes the root canal's 10% but not the filling's 2%: it waits for approval (decisions/0307).
        const plan = await savePlan(reception, patient, { rows, discount: 3_500_000 });
        expect((await db().selectFrom('treatment_bundles').select('discount_awaiting').where('id', '=', plan).executeTakeFirstOrThrow()).discount_awaiting).toBe(1);
        await savePlan(reception, patient, { rows: [], discount: 0 });
        expect(await savePlan(reception, patient, { rows, discount: 1_400_000 })).toBe(plan);
        expect((await db().selectFrom('treatment_bundles').select('discount_awaiting').where('id', '=', plan).executeTakeFirstOrThrow()).discount_awaiting).toBe(0);
    });

    it('applies an advance for any row\'s treatment, and one equal to the total pays the whole plan', async () => {
        const patient = await adult();
        // The filling is the plan's second row; its advance used to stay unapplied.
        const paid = await receiveAdvance(reception, patient, { amount: 10_000_000, method: 'cash', service_id: ids.restorative, consent: true });
        const plan = await savePlan(reception, patient, { rows: [{ service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] }, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, teeth: [36] }] });
        await startTreatmentPlan(owner, plan, { plan: terms });
        const pay = await db().selectFrom('payments').select('installment_id').where('id', '=', paid).executeTakeFirstOrThrow();
        expect(pay.installment_id).not.toBeNull();

        const whole = await adult();
        const all = await receiveAdvance(reception, whole, { amount: 30_000_000, method: 'cash', service_id: ids.restorative, consent: true });
        const single = await startTreatment(owner, whole, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, form: { teeth: '۳۶', material: 'composite' }, plan: terms });
        const p = await db().selectFrom('payment_plans').select(['id', 'total']).where('treatment_id', '=', single).executeTakeFirstOrThrow();
        const inst = await db().selectFrom('plan_installments').select(['id', 'amount']).where('plan_id', '=', p.id).execute();
        expect(inst).toEqual([expect.objectContaining({ amount: 30_000_000 })]);
        expect((await db().selectFrom('payments').select('installment_id').where('id', '=', all).executeTakeFirstOrThrow()).installment_id).toBe(inst[0].id);
    });

    it('fits advances oldest first without splitting a payment', () => {
        expect(advancesWithin([{ id: 1, amount: 60 }, { id: 2, amount: 50 }, { id: 3, amount: 40 }], 100)).toEqual({ ids: [1, 3], total: 100 });
        expect(advancesWithin([{ id: 1, amount: 120 }], 100)).toEqual({ ids: [], total: 0 });
    });

    it('charges a visit\'s fee on every move to «انجام‌شده», once', async () => {
        const type = await w.typeId('consult');
        await db().updateTable('appointment_types').set({ fee: 5_000_000 }).where('id', '=', type).execute();
        const charges = async (id: number) => db().selectFrom('patient_ledger').select('amount').where('ref', '=', `appointment:${id}`).execute();
        // The signature's way: checked in, then completed without «انجام شد».
        const signed = await w.patient();
        const a = await bookAppointment(reception, { patient_id: signed, appointment_type_id: type, day: nextWeekday(1, 3), start: '09:00', override_reason: 'آزمون' });
        // Booked by the desk the visit is confirmed (or waits for its fee); either way it is in the clinic now.
        await db().updateTable('appointments').set({ status: 'confirmed' }).where('id', '=', a.id).execute();
        await transaction(async (tx) => setStatus(tx, await lockAppointment(tx, w.clinicId, a.id), 'checked_in', null, w.owner.id));
        await transaction(async (tx) => setStatus(tx, await lockAppointment(tx, w.clinicId, a.id), 'completed', null, w.owner.id));
        expect((await charges(a.id)).map((c) => Number(c.amount))).toEqual([5_000_000]);
        // The calendar's «انجام شد» charges once too.
        const desk = await w.patient();
        const b = await bookAppointment(reception, { patient_id: desk, appointment_type_id: type, day: nextWeekday(2, 3), start: '09:00', override_reason: 'آزمون' });
        await completeVisit(reception, b.id);
        expect((await charges(b.id)).map((c) => Number(c.amount))).toEqual([5_000_000]);
        await db().updateTable('appointment_types').set({ fee: 0 }).where('id', '=', type).execute();
    });

    it('lists a visit left at «حاضر در مطب» after its day on «سلامت داده»', async () => {
        const patient = await w.patient();
        const a = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(3, 3), start: '11:00', override_reason: 'آزمون' });
        await db().updateTable('appointments').set({ status: 'checked_in' }).where('id', '=', a.id).execute();
        const day = (await db().selectFrom('appointments').select('day').where('id', '=', a.id).executeTakeFirstOrThrow()).day;
        const iso = typeof day === 'string' ? day : localDate(day);
        expect((await dataHealth(w.clinicId, iso)).find((f) => f.key === 'visit_left_checked_in')).toBeUndefined();
        const later = (await dataHealth(w.clinicId, addDays(iso, 1))).find((f) => f.key === 'visit_left_checked_in');
        expect(later?.items).toEqual(expect.arrayContaining([expect.objectContaining({ link: `/calendar?day=${iso}` })]));
    });

    it('moves a lead to «نوبت گرفت» only from a booked visit, and lists the old ones without a visit', async () => {
        const lead = await createLead(reception, { name: 'سرنخ آزمون', mobile: '09127778801', source: 'phone' });
        await expect(setLeadStatus(reception, lead, { status: 'booked' })).rejects.toMatchObject({ errors: { status: expect.any(String) } });
        await expect(setLeadStatus(reception, lead, { status: 'consulted' })).rejects.toMatchObject({ errors: { status: expect.any(String) } });
        // The call's result is kept in the log, and the lead is only «تماس گرفته شد».
        await recordManualCall(reception, { number: '09127778801', lead_id: lead, result: 'booked' });
        const status = async () => (await db().selectFrom('leads').select('status').where('id', '=', lead).executeTakeFirstOrThrow()).status;
        expect(await status()).toBe('contacted');
        const notes = await db().selectFrom('lead_notes').select('kind').where('lead_id', '=', lead).where('kind', '=', 'call').execute();
        expect(notes).toHaveLength(1);
        // A real booking moves it.
        const patient = await convertLead(reception, lead, {});
        await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(0, 5), start: '12:00', override_reason: 'آزمون' });
        expect(await status()).toBe('booked');
        // An old «نوبت گرفت» without a visit is listed, never moved back by itself.
        const old = await createLead(reception, { name: 'سرنخ قدیمی', mobile: '09127778802', source: 'phone' });
        await db().updateTable('leads').set({ status: 'booked' }).where('id', '=', old).execute();
        const found = (await dataHealth(w.clinicId)).find((f) => f.key === 'lead_booked_without_visit');
        expect(found?.items.map((i) => i.link)).toEqual([`/leads/${old}`]);
        expect((await db().selectFrom('leads').select('status').where('id', '=', old).executeTakeFirstOrThrow()).status).toBe('booked');
    });
});
