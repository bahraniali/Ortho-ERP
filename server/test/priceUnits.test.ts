import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { localDate } from '../src/lib/time.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { createService, publishService, startingTreatment, startTreatment } from '../src/domain/services/store.js';
import { pricingSchema } from '../src/domain/services/pricing.js';
import { quote } from '../src/domain/services/quote.js';
import { archesOf, pricedAt, quantityFor, unitPriced } from '../src/domain/services/unitPrice.js';
import { saveCoverage } from '../src/domain/payments/coverage.js';
import { saveInsurer, setInsurance } from '../src/domain/payments/insurance.js';
import { saveTariff } from '../src/domain/payments/levelTariffs.js';
import { coverOutcome, frozenCover } from '../src/domain/payments/patientCover.js';
import { gather } from '../src/domain/patients/generated.js';
import { planPage, previewPlan, savePlan } from '../src/domain/treatments/plans.js';
import { startTreatmentPlan } from '../src/domain/treatments/planStart.js';
import { World } from './world.js';

/**
 * «تعداد × فی» and insurance per unit (decisions/0304, owner's decision 2026-11-10): «سه دندان برای ایمپلنت، یک بار
 * هزینه» is gone — a per-tooth price counts the teeth on the plan, at «درمان جدید», in the quote, the contract and the
 * insurer's share, the yearly limit counts units, and every zero insurer share says why.
 */
describe('price units (pure)', () => {
    const pricing = pricingSchema.parse({ base: 5_000_000, levels: [{ key: 'std', label: 'استاندارد', amount: 20_000_000, unit: 'tooth' }, { key: 'arch', label: 'فک', amount: 9_000_000, unit: 'arch' }] });

    it('reads a level saved before units as «کل درمان», one unit', () => {
        const old = pricingSchema.parse({ base: 7_000_000, levels: [{ key: 'a', label: 'الف', amount: 30_000_000 }] });
        expect(unitPriced(old, 'a', [15, 17, 26])).toMatchObject({ unit: 'treatment', quantity: 1, amount: 30_000_000 });
        expect(unitPriced(pricingSchema.parse({ base: 7_000_000 }), null, [11, 21])).toMatchObject({ unit: 'treatment', amount: 7_000_000 });
    });

    it('counts the teeth for «هر دندان» and the arches for «هر فک»', () => {
        expect(unitPriced(pricing, 'std', [15, 17, 26])).toMatchObject({ unit: 'tooth', unit_price: 20_000_000, quantity: 3, amount: 60_000_000 });
        // The teeth are the record: an asked number never overrides them, but serves a treatment that names none.
        expect(quantityFor('tooth', [15, 17], 5)).toBe(2);
        expect(quantityFor('tooth', [], 4)).toBe(4);
        expect(archesOf([15, 26])).toBe(1);
        expect(archesOf([15, 36, 85])).toBe(2);
        expect(unitPriced(pricing, 'arch', [11, 31])).toMatchObject({ quantity: 2, amount: 18_000_000 });
        expect(pricedAt(pricing, pricing.levels[0], 0).quantity).toBe(1);
    });

    it('quotes the level per unit, with the doctor\'s share on the whole', () => {
        const p = pricingSchema.parse({ base: 0, levels: [{ key: 'std', label: 'استاندارد', amount: 20_000_000, unit: 'tooth', doctor_share: { percent: 10, fixed: 1_000_000 } }] });
        const q = quote(p, { level: 'std', quantity: 3, extras: [], discount: 0 }, () => 0);
        expect(q.lines[0]).toMatchObject({ qty: 3, unit: 20_000_000, amount: 60_000_000 });
        expect(q).toMatchObject({ total: 60_000_000, doctor_share: 9_000_000 });
    });
});

describe('price units and insurance per unit (decisions/0304)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    let implant: number;
    let insurer: number;
    const UNIT = 20_000_000;

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        await addGeneralSet(owner);
        const start = await startingTreatment(w.clinicId, 'ایمپلنت', null);
        const fields = [{ key: 'teeth', label: 'دندان‌ها', type: 'text', required: true, options: [] }];
        const pricing = { base: 0, levels: [{ key: 'std', label: 'استاندارد', amount: UNIT, unit: 'tooth', doctor_share: { percent: 10, fixed: 0 } }], default_level: 'std' };
        implant = await createService(owner, { code: 'implant', name: 'ایمپلنت', category: 'implant', summary: 'ایمپلنت دندان.' }, { ...start, definition: { ...start.definition, fields, pricing } as never });
        const draft = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', implant).where('status', '=', 'draft').executeTakeFirst();
        if (draft) {
            const d = readJson<Record<string, unknown>>(draft.definition, {});
            await db().updateTable('service_versions').set({ definition: toJson({ ...d, pricing }) }).where('id', '=', draft.id).execute();
            await publishService(owner, implant);
        }
        insurer = await saveInsurer(owner, { name: 'بیمهٔ تکمیلی' });
    });

    const adult = async () => {
        const id = await w.patient();
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', id).execute();
        return id;
    };
    const threeImplants = () => ({ rows: [{ service_id: implant, clinician_id: w.clinicianStaffId, teeth: [15, 17, 26] }] });

    it('prices a three-tooth implant row as three units, and says why the insurer pays nothing', async () => {
        const patient = await adult();
        await savePlan(reception, patient, threeImplants());
        const page = await planPage(reception, patient, null);
        expect(page.rows[0]).toMatchObject({ quantity: 3, unit: 'tooth', unit_price: UNIT, amount: 3 * UNIT, insurance_share: 0, patient_share: 3 * UNIT, insurance_note: 'بیمه‌ای در پرونده ثبت نشده است.' });
        expect(page.rows[0].quantity_label).toContain('۳ دندان');
        expect(page.rows[0].doctor_share).toBe(6_000_000);
        expect(page.totals).toMatchObject({ amount: 3 * UNIT, payable: 3 * UNIT });
        expect(page.insurance).toMatchObject({ policies: [], can_add: true });
        expect(page.insurance.insurers.map((i) => i.id)).toContain(insurer);
    });

    it('covers each tooth by the insurer\'s per-unit tariff and freezes units, treatment and contract at start', async () => {
        const patient = await adult();
        await setInsurance(owner, patient, { insurer_id: insurer });
        await saveTariff(owner, implant, { insurer_id: insurer, level_key: 'std', insurer_pays: 8_000_000, patient_share: 2_000_000, over_tariff: 'consent' });
        const plan = await savePlan(reception, patient, threeImplants());
        const row = (await planPage(reception, patient, null)).rows[0];
        // Three teeth: the tariff three times, not once.
        expect(row).toMatchObject({ insurance_share: 24_000_000, patient_share: 36_000_000, insurer: 'بیمهٔ تکمیلی' });
        await startTreatmentPlan(owner, plan, { plan: null, request_key: crypto.randomUUID() });
        const t = await db().selectFrom('patient_treatments').select(['id', 'quantity']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(t.quantity).toBe(3);
        expect((await frozenCover(db(), w.clinicId, t.id))).toMatchObject({ split: { insurer: 24_000_000 }, units: { quantity: 3, covered: 3, limit: null } });
        const claim = await db().selectFrom('insurance_claims').select('amount').where('treatment_id', '=', t.id).executeTakeFirstOrThrow();
        expect(Number(claim.amount)).toBe(24_000_000);
        await db().deleteFrom('insurance_level_tariffs').where('service_id', '=', implant).execute();
    });

    it('applies the yearly limit to units, in the plan\'s order, and marks the rest «خارج از سقف امسال»', async () => {
        const patient = await adult();
        await setInsurance(owner, patient, { insurer_id: insurer });
        await saveCoverage(owner, insurer, { target: 'service', target_id: implant, covered: true, ceiling_percent: 50, franchise_percent: 0, yearly_limit: 1 });
        await savePlan(reception, patient, { rows: [{ service_id: implant, clinician_id: w.clinicianStaffId, teeth: [15, 17] }, { service_id: implant, clinician_id: w.clinicianStaffId, teeth: [26] }] });
        const [first, second] = (await planPage(reception, patient, null)).rows;
        // One tooth a year: half of one unit's price, the other tooth and the second row the patient's.
        expect(first).toMatchObject({ amount: 2 * UNIT, insurance_share: UNIT / 2, patient_share: UNIT * 1.5 });
        expect(first.insurance_note).toContain('خارج از سقف امسال');
        expect(second).toMatchObject({ insurance_share: 0, patient_share: UNIT });
        expect(second.insurance_note).toContain('سقف سالانهٔ بیمهٔ تکمیلی');
        const bar = (await planPage(reception, patient, null)).insurance.policies[0];
        expect(bar).toMatchObject({ insurer: 'بیمهٔ تکمیلی', valid: true, limits: [{ service: 'ایمپلنت', limit: 1, used: 0 }] });

        // Once one implant started this year with the insurer, a new plan's implants are out of the limit.
        await startTreatment(owner, patient, { service_id: implant, clinician_id: w.clinicianStaffId, form: { teeth: '۳۶' } });
        const out = await coverOutcome(db(), w.clinicId, patient, implant, UNIT, 'std');
        expect(out.cover).toBeNull();
        expect(out.reason).toContain('خارج از سقف امسال');
        await saveCoverage(owner, insurer, { target: 'service', target_id: implant, covered: false });
    });

    it('opens a «تأیید بیمه» task when the insurer approves before treatment', async () => {
        const patient = await adult();
        await setInsurance(owner, patient, { insurer_id: insurer });
        await saveCoverage(owner, insurer, { target: 'service', target_id: implant, covered: true, ceiling_percent: 50, needs_approval: true });
        await savePlan(reception, patient, threeImplants());
        expect((await planPage(reception, patient, null)).rows[0]).toMatchObject({ needs_approval: true, insurance_note: expect.stringContaining('تأیید بیمه') });
        const t = await startTreatment(owner, patient, { service_id: implant, clinician_id: w.clinicianStaffId, form: { teeth: '۱۱ و ۲۱' } });
        const task = await db().selectFrom('tasks').select(['title', 'patient_id', 'assignee_role', 'status']).where('source_ref', '=', `insurance_approval:${t}`).executeTakeFirstOrThrow();
        expect(task).toMatchObject({ patient_id: patient, assignee_role: 'reception', status: 'open' });
        expect(task.title).toContain('تأیید بیمهٔ تکمیلی');
        await saveCoverage(owner, insurer, { target: 'service', target_id: implant, covered: false });
    });

    it('prices «درمان جدید» per tooth and prints «تعداد × فی» on its contract', async () => {
        const patient = await adult();
        const t = await startTreatment(owner, patient, { service_id: implant, clinician_id: w.clinicianStaffId, form: { teeth: '۱۴، ۱۵' }, plan: { down_payment: 0, split: 'count', count: 1, every_months: 1, first_due_on: localDate() } });
        expect((await db().selectFrom('patient_treatments').select('quantity').where('id', '=', t).executeTakeFirstOrThrow()).quantity).toBe(2);
        const plan = await db().selectFrom('payment_plans').select('total').where('treatment_id', '=', t).executeTakeFirstOrThrow();
        expect(Number(plan.total)).toBe(2 * UNIT);
        const page = await gather(owner, patient, { template: 'treatment_contract', source_id: t });
        expect(page.content.rows.map(([k]) => k)).toEqual(expect.arrayContaining([expect.stringContaining('۲ دندان')]));
    });

    it('previews the plan with its insurer\'s share before it is saved, writing nothing', async () => {
        const patient = await adult();
        const before = await db().selectFrom('treatment_plan_rows').select((e) => e.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
        const preview = await previewPlan(reception, patient, { rows: [{ service_id: null }, { service_id: implant, teeth: [15, 17, 26] }], discount: 0 });
        expect(preview.rows).toEqual([expect.objectContaining({ index: 1, amount: 3 * UNIT, quantity: 3, insurance_note: 'بیمه‌ای در پرونده ثبت نشده است.' })]);
        expect(preview.totals.payable).toBe(3 * UNIT);
        const after = await db().selectFrom('treatment_plan_rows').select((e) => e.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
        expect(Number(after.n)).toBe(Number(before.n));
        const bundles = await db().selectFrom('treatment_bundles').select('id').where('patient_id', '=', patient).execute();
        expect(bundles).toEqual([]);
    });

    it('keeps a three-tooth row of a «کل درمان» treatment at one price, as before', async () => {
        const patient = await adult();
        // The general set's restoration is per tooth now; a clinic's own treatment keeps «کل درمان».
        const restorative = await w.serviceId('restorative');
        const v = await db().selectFrom('service_versions').select('definition').where('service_id', '=', restorative).orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(readJson<{ pricing: { levels: Array<{ unit?: string }> } }>(v.definition, { pricing: { levels: [] } }).pricing.levels.map((l) => l.unit)).toEqual(['tooth', 'tooth', 'tooth']);
        const crown = await createService(owner, { code: 'crown_whole', name: 'روکش کل', category: 'prostho', summary: 'روکش.' }, { ...(await startingTreatment(w.clinicId, 'روکش', null)), definition: { ...(await startingTreatment(w.clinicId, 'روکش', null)).definition, pricing: { base: 50_000_000 } } as never });
        const draft = await db().selectFrom('service_versions').select('id').where('service_id', '=', crown).where('status', '=', 'draft').executeTakeFirst();
        if (draft) await publishService(owner, crown);
        await savePlan(reception, patient, { rows: [{ service_id: crown, teeth: [11, 21, 22] }] });
        expect((await planPage(reception, patient, null)).rows[0]).toMatchObject({ unit: 'treatment', quantity: 1, amount: 50_000_000, quantity_label: '' });
    });
});
