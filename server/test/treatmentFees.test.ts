import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { earningsBoard, settleEarnings } from '../src/domain/payments/earnings.js';
import { categoryFeeMatrix, clearFeeRule, doctorFeeMatrix, effectiveFeeRule, feeMatrix, feeRulesOf, saveFeeRule, type FeeRule } from '../src/domain/payments/treatmentFees.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/**
 * «دستمزد پزشک برای هر درمان» (decisions/0241): a rule on a treatment or a category replaces the doctor's
 * base rule for that treatment's money; per case is credited at the start, per session per signed session;
 * versions are kept and a settlement names the ones it used. Rials.
 */
describe('treatment fee rules', () => {
    let w: World;
    let fixed: number;
    let aligner: number;
    let ortho: number;
    const today = localDate();
    const noon = (day: string) => zonedInstant(day, 720);

    beforeAll(async () => {
        w = await World.build();
        fixed = await w.serviceId('ortho_fixed');
        aligner = await w.serviceId('ortho_aligner');
        ortho = (await db().selectFrom('service_categories').select('id').where('clinic_id', '=', w.clinicId).where('parent_id', 'is', null).where('branch', '=', 'ortho').executeTakeFirstOrThrow()).id;
        await (await w.as(w.finance)).put('/earnings/rules', { staff_id: w.clinicianStaffId, basis: 'collected', percent: 30 });
    });

    /** A ledger row as the ledger writes it (effect signed by kind). */
    const row = async (patient: number, kind: string, amount: number, at: Date, link: { appointment_id?: number; treatment_id?: number } = {}) => {
        const sign = ['charge', 'penalty', 'refund'].includes(kind) ? 1 : -1;
        await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: patient, kind, amount, effect: sign * amount, ref: `test:${Math.random()}`, occurred_at: at, ...link }).execute();
    };

    /** A session of the doctor on a treatment, signed or still open. */
    const session = async (patient: number, treatment: number, signedAt: Date, status: 'signed' | 'draft' = 'signed', clinician = w.clinicianStaffId) => {
        const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'walk_in', day: localDate(signedAt), arrived_at: signedAt }).executeTakeFirstOrThrow();
        await db().insertInto('clinical_sessions').values({ clinic_id: w.clinicId, visit_id: Number(v.insertId), patient_id: patient, treatment_id: treatment, clinician_id: clinician, status, signed_at: status === 'signed' ? signedAt : null }).execute();
    };

    const start = async (service: number, form: object = { jaw: 'both', bracket: 'metal', months: '18' }, extra: object = {}) => {
        const patient = await w.patient();
        const treatment = await startTreatment(await w.user(w.owner), patient, { service_id: service, clinician_id: w.clinicianStaffId, form, ...extra });
        return { patient, treatment };
    };

    const doctorRow = async (from: string, to = from, staffId = w.clinicianStaffId) => {
        const board = await earningsBoard(w.clinicId, from, to);
        return board.doctors.find((d) => d.staff_id === staffId)!;
    };

    it('resolves the nearest rule: treatment then categories, the doctor\'s own before everyone\'s', () => {
        const rule = (target: FeeRule['target'], target_id: number, staff_id: number | null): FeeRule => ({ id: 0, target, target_id, staff_id, version: 1, mode: 'percent', percent: 10, percent_bp: 1000, amount: 0, basis: 'collected', deduct_materials: false, deduct_lab: true });
        const rules = [rule('service', 1, 7), rule('service', 1, null), rule('category', 20, 7), rule('category', 20, null), rule('category', 30, null)];
        expect(effectiveFeeRule(rules, 1, [20, 30], 7)).toBe(rules[0]);
        expect(effectiveFeeRule(rules, 1, [20, 30], 8)).toBe(rules[1]);
        expect(effectiveFeeRule(rules, 2, [20, 30], 7)).toBe(rules[2]);
        expect(effectiveFeeRule(rules, 2, [20, 30], 8)).toBe(rules[3]);
        expect(effectiveFeeRule(rules, 2, [30], 8)).toBe(rules[4]);
        expect(effectiveFeeRule(rules, 2, [40], 8)).toBeNull();
    });

    it('validates a save and refuses the wrong role or clinic', async () => {
        const finance = await w.as(w.finance);
        expect((await finance.put('/earnings/treatment-rules', { target: 'service', target_id: fixed, mode: 'percent', percent_bp: 0 })).status).toBe(422);
        expect((await finance.put('/earnings/treatment-rules', { target: 'service', target_id: fixed, mode: 'per_case', amount: 0 })).status).toBe(422);
        expect((await finance.put('/earnings/treatment-rules', { target: 'service', target_id: fixed, staff_id: w.reception.id, mode: 'per_case', amount: 1 })).status).toBe(422);
        expect((await (await w.as(w.reception)).put('/earnings/treatment-rules', { target: 'service', target_id: fixed, mode: 'per_case', amount: 1 })).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).put('/earnings/treatment-rules', { target: 'service', target_id: fixed, mode: 'per_case', amount: 1 })).status).toBe(404);
        expect(await feeRulesOf(w.clinicId)).toEqual([]);
    });

    it('takes the treatment\'s percent for the treatment\'s rows and the base rule for the rest', async () => {
        const day = addDays(today, -1);
        const finance = await w.as(w.finance);
        expect((await finance.put('/earnings/treatment-rules', { target: 'service', target_id: fixed, mode: 'percent', percent_bp: 5000, basis: 'collected' })).status).toBe(200);
        const { patient, treatment } = await start(fixed);
        const at = noon(day);
        const a = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day, starts_at: at, ends_at: at, status: 'completed', source: 'staff' }).executeTakeFirstOrThrow();
        await row(patient, 'charge', 20_000_000, at, { treatment_id: treatment });
        await row(patient, 'payment', 10_000_000, at, { treatment_id: treatment });
        await row(patient, 'payment', 4_000_000, at, { appointment_id: Number(a.insertId) });

        const d = await doctorRow(day);
        expect(d.work).toMatchObject({ billed: 0, collected: 4_000_000 });
        expect(d.earning).toMatchObject({ share: 1_200_000, actions: 0, fees: 5_000_000, total: 6_200_000 });
        expect(d.fee_split).toEqual({ base: 1_200_000, treatment: 5_000_000, per_case: 0, per_session: 0 });
        expect(d.fees).toHaveLength(1);
        expect(d.fees[0]).toMatchObject({ mode: 'percent', target: 'service', target_id: fixed, staff_id: null, version: 1, billed: 20_000_000, collected: 10_000_000, amount: 5_000_000 });

        const matrix = await feeMatrix(w.clinicId, fixed);
        expect(matrix.everyone).toMatchObject({ rule: { mode: 'percent', percent: 50 }, from: { level: 'service', name: 'ارتودنسی ثابت' } });
        expect(matrix.all).toEqual(matrix.everyone.rule);
        expect((await categoryFeeMatrix(w.clinicId, ortho)).everyone).toEqual({ rule: null, from: { level: 'clinic', name: expect.any(String) } });
        expect(matrix.doctors.find((x) => x.staff_id === w.clinicianStaffId)).toMatchObject({ rule: { mode: 'percent', percent: 50, staff_id: null }, from: { level: 'service' }, base: { basis: 'collected', percent: 30 } });
    });

    it('credits a per-case fee once, on the start day, to the lead doctor, and nothing on its payments', async () => {
        const finance = await w.as(w.finance);
        expect((await finance.put('/earnings/treatment-rules', { target: 'category', target_id: ortho, staff_id: w.clinicianStaffId, mode: 'per_case', amount: 25_000_000 })).status).toBe(200);
        const before = await doctorRow(today);
        const { patient, treatment } = await start(aligner, { jaw: 'both' });
        await row(patient, 'charge', 80_000_000, new Date(), { treatment_id: treatment });
        await row(patient, 'payment', 30_000_000, new Date(), { treatment_id: treatment });

        const d = await doctorRow(today);
        expect(d.earning.fees - before.earning.fees).toBe(25_000_000);
        expect(d.work.collected).toBe(before.work.collected);
        const item = d.fees.find((f) => f.mode === 'per_case')!;
        expect(item).toMatchObject({ target: 'category', target_id: ortho, staff_id: w.clinicianStaffId, cases: 1, case_ids: [treatment], amount: 25_000_000 });
        // Tomorrow the treatment is still running, yet earns nothing more.
        expect((await doctorRow(addDays(today, 1))).fees.filter((f) => f.mode === 'per_case')).toEqual([]);

        const mine = await doctorFeeMatrix(w.clinicId, w.clinicianStaffId);
        expect(mine.staff.id).toBe(w.clinicianStaffId);
        expect(mine.treatments.find((t) => t.service_id === aligner)).toMatchObject({ rule: { mode: 'per_case', amount: 25_000_000 }, from: { level: 'category', name: 'ارتودنسی' } });
        // Everyone's rule on the treatment itself still beats the doctor's own on the category (the layer order).
        expect(mine.treatments.find((t) => t.service_id === fixed)).toMatchObject({ rule: { mode: 'percent' }, from: { level: 'service' } });
        expect(mine.treatments.find((t) => t.service_id === aligner)!.from.id).toBe(ortho);
        expect((await feeMatrix(w.clinicId, fixed)).everyone).toMatchObject({ rule: { mode: 'percent' }, from: { level: 'service' } });
    });

    it('pays per session for signed sessions only', async () => {
        const day = addDays(today, -2);
        const finance = await w.as(w.finance);
        await clearFeeRule(await w.user(w.finance), { target: 'category', target_id: ortho, staff_id: w.clinicianStaffId });
        expect((await finance.put('/earnings/treatment-rules', { target: 'service', target_id: aligner, mode: 'per_session', amount: 3_000_000 })).status).toBe(200);
        const { patient, treatment } = await start(aligner, { jaw: 'both' });
        await session(patient, treatment, noon(day));
        await session(patient, treatment, noon(day));
        await session(patient, treatment, noon(day), 'draft');
        await row(patient, 'payment', 10_000_000, noon(day), { treatment_id: treatment });

        const d = await doctorRow(day);
        const item = d.fees.find((f) => f.mode === 'per_session')!;
        expect(item).toMatchObject({ target: 'service', target_id: aligner, sessions: 2, amount: 6_000_000 });
        expect(d.earning).toMatchObject({ share: 0, fees: 6_000_000 });
        expect(d.fee_split).toMatchObject({ per_session: 6_000_000, per_case: 0 });
    });

    it('keeps every version, retires the replaced one, and a clear falls back to the layer above', async () => {
        const finance = await w.as(w.finance);
        expect((await finance.put('/earnings/treatment-rules', { target: 'service', target_id: fixed, mode: 'percent', percent_bp: 4000, basis: 'billed' })).status).toBe(200);
        const all = await db().selectFrom('treatment_fee_rules').selectAll().where('clinic_id', '=', w.clinicId).where('target', '=', 'service').where('target_id', '=', fixed).where('staff_id', 'is', null).orderBy('version').execute();
        expect(all.map((r) => [r.version, r.percent_bp, r.retired_at === null])).toEqual([[1, 5000, false], [2, 4000, true]]);
        expect((await feeMatrix(w.clinicId, fixed)).everyone.rule).toMatchObject({ version: 2, percent: 40, basis: 'billed' });

        expect((await finance.put('/earnings/treatment-rules', { target: 'category', target_id: ortho, mode: 'percent', percent_bp: 2000 })).status).toBe(200);
        expect((await finance.delete('/earnings/treatment-rules', { target: 'service', target_id: fixed })).status).toBe(200);
        const matrix = await feeMatrix(w.clinicId, fixed);
        expect(matrix.everyone).toMatchObject({ rule: { target: 'category', percent: 20 }, from: { level: 'category', name: 'ارتودنسی' } });
        expect((await finance.delete('/earnings/treatment-rules', { target: 'category', target_id: ortho })).status).toBe(200);
        expect((await feeMatrix(w.clinicId, fixed)).everyone).toEqual({ rule: null, from: { level: 'clinic', name: expect.any(String) } });
        expect((await db().selectFrom('treatment_fee_rules').select((e) => e.fn.countAll<number>().as('n')).where('clinic_id', '=', w.clinicId).where('retired_at', 'is', null).executeTakeFirstOrThrow()).n).toBe(1); // the aligner's per-session rule
        expect((await (await w.as(w.finance)).json(`/services/${fixed}/fees.json`)).status).toBe(200);
        expect((await (await w.as(w.owner)).json(`/doctors/${w.clinicianStaffId}/fees.json`)).status).toBe(200);
        expect((await (await w.as(w.finance)).json(`/services/categories/${ortho}/fees.json`)).status).toBe(200);
        expect((await (await w.as(w.reception)).json(`/services/${fixed}/fees.json`)).status).toBe(403);
        // A doctor reads their own matrix; the desk reads nobody's.
        expect((await (await w.as(w.reception)).json(`/doctors/${w.clinicianStaffId}/fees.json`)).status).toBe(403);
    });

    it('records the fee rule versions a settlement used, and a later version leaves it alone', async () => {
        const day = addDays(today, -2);
        const id = await settleEarnings(await w.user(w.finance), { staff_id: w.clinicianStaffId, from: day, to: day });
        const s = await db().selectFrom('earning_settlements').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
        expect(s.amount).toBe(6_000_000);
        expect(readJson<Array<{ mode: string; version: number; amount: number }>>(s.fee_rules, [])).toMatchObject([{ mode: 'per_session', version: 1, amount: 6_000_000 }]);
        expect((await (await w.as(w.finance)).put('/earnings/treatment-rules', { target: 'service', target_id: aligner, mode: 'per_session', amount: 9_000_000 })).status).toBe(200);
        expect((await db().selectFrom('earning_settlements').select('fee_rules').where('id', '=', id).executeTakeFirstOrThrow()).fee_rules).toBe(s.fee_rules);
    });

    it('splits a team treatment by the roles first, then applies each person\'s rule', async () => {
        const day = addDays(today, -3);
        const owner = await w.user(w.owner);
        await addStaff(owner, { name: 'دکتر نیما پروتز', mobile: '09120000078', role: 'clinician' });
        const u = await db().selectFrom('users').select('id').where('mobile', '=', '09120000078').executeTakeFirstOrThrow();
        const prostho = (await db().selectFrom('staff').select('id').where('user_id', '=', u.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await db().updateTable('staff').set({ is_clinician: 1 }).where('id', '=', prostho).execute();
        const def = (await serviceDetail(w.clinicId, fixed)).definition;
        expect(await saveServiceDraft(owner, fixed, { ...def, team: [{ code: 'surgeon', label: 'جراح', split: 60 }, { code: 'prostho', label: 'پروتز', split: 40 }] })).toEqual({});
        await publishService(owner, fixed);
        await saveFeeRule(await w.user(w.finance), { target: 'service', target_id: fixed, staff_id: prostho, mode: 'percent', percent_bp: 5000, basis: 'collected' });

        const { patient, treatment } = await start(fixed, undefined, { team: { prostho } });
        await row(patient, 'payment', 10_000_000, noon(day), { treatment_id: treatment });
        const lead = await doctorRow(day);
        const second = await doctorRow(day, day, prostho);
        // The lead has no treatment rule: 30% of their 60% share; the prosthodontist's rule: 50% of their 40%.
        expect(lead.work.collected).toBe(6_000_000);
        expect(lead.earning).toMatchObject({ share: 1_800_000, fees: 0 });
        expect(second.work.collected).toBe(0);
        expect(second.fees[0]).toMatchObject({ collected: 4_000_000, amount: 2_000_000, staff_id: prostho });
        expect(second.earning.total).toBe(2_000_000);
    });
});
