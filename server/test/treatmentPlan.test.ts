import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { addDays, localDate } from '../src/lib/time.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { createService, publishService, startingTreatment, startTreatment } from '../src/domain/services/store.js';
import { completeTreatment } from '../src/domain/services/treatmentStatus.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { onContractSigned } from '../src/domain/payments/contractCharge.js';
import { gather } from '../src/domain/patients/generated.js';
import { mouthState } from '../src/domain/clinical/defaults.js';
import { planPage, savePlan } from '../src/domain/treatments/plans.js';
import { startTreatmentPlan } from '../src/domain/treatments/planStart.js';
import { planTemplatesPage, savePlanTemplate, suggestionsFor } from '../src/domain/treatments/planTemplates.js';
import { patientBundles } from '../src/domain/treatments/bundles.js';
import { nextWeekday, World } from './world.js';

/**
 * «طرح درمان» (decisions/0298): rows of tooth + treatment + doctor with their own price, insurer's and doctor's
 * shares, ordered by the treatments' rules, started in one transaction with one instalment plan and one contract;
 * a row waiting for its predecessor cannot be booked until it is done and its days have passed.
 */
describe('treatment plan (decisions/0298)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    let doctorB: number;
    const ids: Record<string, number> = {};
    const PRICES: Record<string, number> = { restorative: 30_000_000, endodontic: 40_000_000, crown: 90_000_000 };

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        await addGeneralSet(owner);
        const start = await startingTreatment(w.clinicId, 'روکش', null);
        const fields = [{ key: 'teeth', label: 'دندان‌ها', type: 'text', required: true, options: [] }];
        // «روکش: بعد از عصب‌کشی همان دندان، دست‌کم ۷ روز» (owner 2026-11-09).
        await createService(owner, { code: 'crown', name: 'روکش', category: 'prostho', summary: 'روکش دندان.' }, { ...start, definition: { ...start.definition, fields, order: [{ after: 'endodontic', same_tooth: true, min_days: 7 }] } as never });
        for (const code of ['restorative', 'endodontic', 'crown']) {
            const s = await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
            const draft = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', s.id).where('status', '=', 'draft').executeTakeFirstOrThrow();
            const d = readJson<{ pricing: { base: number; levels: Array<{ amount: number }> } }>(draft.definition, null as never);
            d.pricing.base = PRICES[code];
            d.pricing.levels = d.pricing.levels.map((l) => ({ ...l, amount: PRICES[code] }));
            await db().updateTable('service_versions').set({ definition: toJson(d) }).where('id', '=', draft.id).execute();
            await publishService(owner, s.id);
            ids[code] = s.id;
        }
        await addStaff(owner, { name: 'دکتر ب', mobile: '09120000077', role: 'clinician', is_clinician: true });
        doctorB = (await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('s.id').where('u.mobile', '=', '09120000077').executeTakeFirstOrThrow()).id;
    });

    /** An adult patient (no guardian consent in the way). */
    const adult = async () => {
        const id = await w.patient();
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', id).execute();
        return id;
    };
    const threeRows = (crownFirst = true) => {
        const rows = [
            { service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] },
            { service_id: ids.crown, clinician_id: w.clinicianStaffId, teeth: [14] },
            { service_id: ids.restorative, clinician_id: doctorB, teeth: [36], level: 'amalgam' },
        ];
        return crownFirst ? [rows[1], rows[0], rows[2]] : rows;
    };
    const stageOf = async (treatmentId: number) =>
        db().selectFrom('stage_instances as s').innerJoin('process_instances as p', 'p.id', 's.instance_id').select(['s.id', 's.stage_key']).where('p.treatment_id', '=', treatmentId).where('s.status', '=', 'active').orderBy('s.id', 'desc').executeTakeFirstOrThrow();
    const terms = { down_payment: 0, split: 'count', count: 3, every_months: 1, first_due_on: localDate() };

    it('orders the rows by the treatments\' rules and prices each from its own level', async () => {
        const patient = await adult();
        await savePlan(reception, patient, { rows: threeRows(), discount: 5_000_000 });
        const page = await planPage(reception, patient, null);
        expect(page.rows.map((r) => r.service)).toEqual(['درمان ریشه', 'روکش', 'ترمیم']);
        expect(page.rows.map((r) => r.amount)).toEqual([40_000_000, 90_000_000, 30_000_000]);
        expect(page.rows[1].waits).toEqual(['بعد از درمان ریشه (۱۴)، دست‌کم ۷ روز']);
        expect(page.rows[2].clinician_id).toBe(doctorB);
        expect(page.totals).toMatchObject({ amount: 160_000_000, discount: 5_000_000, payable: 155_000_000 });
        // A crown on another tooth does not wait for this root canal.
        expect(page.rows[2].waits).toEqual([]);
    });

    it('never takes the consultation as a row, and asks for the teeth a treatment needs', async () => {
        const patient = await adult();
        // Orthodontics is a periodic row since decisions/0307 (fileOrthoOffers.test.ts); the consultation never is.
        await expect(savePlan(reception, patient, { rows: [{ service_id: await w.serviceId('consultation') }] })).rejects.toMatchObject({ errors: { 'rows.0.service_id': expect.any(String) } });
        await expect(savePlan(reception, patient, { rows: [{ service_id: ids.crown, teeth: [] }] })).rejects.toMatchObject({ errors: { 'rows.0.teeth': expect.any(String) } });
        await expect(savePlan(reception, patient, { rows: [{ service_id: ids.crown, teeth: [99] }] })).rejects.toMatchObject({ errors: { 'rows.0.teeth': expect.any(String) } });
    });

    it('starts every row in one transaction, once per request key, with one instalment plan charged row by row on the contract', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: threeRows(), discount: 5_000_000 });
        const key = crypto.randomUUID();
        expect(await startTreatmentPlan(owner, plan, { plan: terms, request_key: key })).toBe(plan);
        expect(await startTreatmentPlan(owner, plan, { plan: terms, request_key: key })).toBe(plan);
        const treatments = await db().selectFrom('patient_treatments').select(['id', 'service_id', 'clinician_id', 'teeth', 'bundle_id']).where('patient_id', '=', patient).orderBy('id').execute();
        expect(treatments.map((t) => t.service_id)).toEqual([ids.endodontic, ids.crown, ids.restorative]);
        expect(treatments.every((t) => t.bundle_id === plan)).toBe(true);
        expect(readJson(treatments[2].teeth, [])).toEqual([36]);
        expect(treatments[2].clinician_id).toBe(doctorB);
        const plans = await db().selectFrom('payment_plans').select(['id', 'total', 'status', 'treatment_id', 'bundle_id']).where('patient_id', '=', patient).execute();
        expect(plans).toEqual([expect.objectContaining({ total: 155_000_000, bundle_id: plan, treatment_id: treatments[0].id })]);
        // The contract comes first (contract.before_charge): nothing is owed until it is signed.
        expect(plans[0].status).toBe('awaiting_contract');
        await transaction((tx) => onContractSigned(tx, w.clinicId, treatments[0].id, w.owner.id));
        const ledger = await db().selectFrom('patient_ledger').select(['kind', 'amount', 'treatment_id']).where('patient_id', '=', patient).orderBy('id').execute();
        const on = (id: number, kind: string) => ledger.filter((l) => l.treatment_id === id && l.kind === kind).reduce((s, l) => s + Number(l.amount), 0);
        expect(on(treatments[2].id, 'charge')).toBe(30_000_000);
        expect(on(treatments[1].id, 'charge')).toBe(90_000_000);
        expect(ledger.filter((l) => l.kind === 'discount').reduce((s, l) => s + Number(l.amount), 0)).toBe(5_000_000);
        expect(ledger.reduce((s, l) => s + (l.kind === 'charge' ? 1 : -1) * Number(l.amount), 0)).toBe(155_000_000);
        // One contract for the whole plan: it lists every row with its price.
        const page = await gather(owner, patient, { template: 'treatment_contract', source_id: treatments[0].id });
        expect(page.content.title).toContain('قرارداد طرح درمان');
        expect(page.content.rows.map(([label]) => label)).toEqual(expect.arrayContaining([expect.stringContaining('روکش'), expect.stringContaining('ترمیم'), 'تخفیف طرح درمان', 'جمع پرداختی بیمار']));
        const [bundle] = await patientBundles(w.clinicId, patient);
        expect(bundle.plan).toMatchObject({ rows: 3, planned: 0 });
    });

    it('keeps the crown from being booked until the root canal of that tooth is done and its days have passed', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: threeRows(false) });
        await startTreatmentPlan(owner, plan, {});
        const [canal, crown] = await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).orderBy('id').execute();
        const crownStage = await stageOf(crown.id);
        const type = (await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', w.clinicId).where('code', 'like', 'crown%').executeTakeFirstOrThrow()).id;
        const book = (day: string, reason?: string) => bookAppointment(reception, { patient_id: patient, appointment_type_id: type, day, start: '10:00', clinician_id: w.clinicianStaffId, stage_instance_id: crownStage.id, override_reason: reason ?? null });
        await expect(book(nextWeekday(0, 20))).rejects.toMatchObject({ errors: { stage_instance_id: expect.stringContaining('درمان ریشه') } });
        const [b] = await patientBundles(w.clinicId, patient);
        expect(b.state.code).toBe('no_visit');
        await transaction((tx) => completeTreatment(tx, canal.id));
        // Its booking task is due the first day the rule allows.
        const task = await db().selectFrom('tasks').select(['title', 'due_at', 'status']).where('stage_instance_id', '=', crownStage.id).executeTakeFirstOrThrow();
        expect(task).toMatchObject({ title: expect.stringContaining('نوبت'), status: 'open' });
        await expect(book(addDays(localDate(), 2))).rejects.toMatchObject({ errors: { day: expect.stringContaining('ترتیب طرح درمان') } });
        const ok = await book(nextWeekday(0, 8));
        expect(ok.id).toBeGreaterThan(0);
    });

    it('puts the treatment\'s teeth into its session actions, and a treatment started alone joins the open plan', async () => {
        const patient = await adult();
        const t = await startTreatment(owner, patient, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, form: { teeth: '۱۶ و ۲۶', material: 'composite' } });
        expect(readJson(( await db().selectFrom('patient_treatments').select('teeth').where('id', '=', t).executeTakeFirstOrThrow()).teeth, [])).toEqual([16, 26]);
        expect((await mouthState(w.clinicId, patient, t)).teeth).toEqual([16, 26]);
        const page = await planPage(reception, patient, null);
        // The general set's restoration is per tooth (decisions/0304): two teeth, twice the price.
        expect(page.rows).toEqual([expect.objectContaining({ treatment_id: t, origin: 'single', amount: 60_000_000, quantity: 2, teeth: [16, 26], state: 'active' })]);
    });

    it('keeps the discount within the editor\'s cap and the patient\'s part', async () => {
        const patient = await adult();
        await expect(savePlan(reception, patient, { rows: threeRows(), discount: 200_000_000 })).rejects.toMatchObject({ errors: { discount: expect.any(String) } });
        await expect(savePlan(await w.user(w.assistant), patient, { rows: threeRows(), discount: 1_000_000 })).rejects.toMatchObject({ errors: { discount: expect.any(String) } });
    });

    it('offers ready-made plans only from the clinic\'s own treatments, and saves one', async () => {
        expect(suggestionsFor([{ id: 1, name: 'درمان ریشه' }, { id: 2, name: 'روکش' }], [])).toEqual([{ name: 'درمان ریشه و روکش', service_ids: [1, 2] }]);
        expect(suggestionsFor([{ id: 1, name: 'درمان ریشه' }], [])).toEqual([]);
        const page = await planTemplatesPage(w.clinicId);
        expect(page.suggestions.map((s) => s.name)).toContain('درمان ریشه و روکش');
        const id = await savePlanTemplate(owner, null, { name: 'درمان ریشه و روکش', service_ids: [ids.endodontic, ids.crown] });
        expect((await planTemplatesPage(w.clinicId)).templates).toEqual([expect.objectContaining({ id, service_ids: [ids.endodontic, ids.crown], is_active: true })]);
        await expect(savePlanTemplate(owner, null, { name: 'غلط', service_ids: [ids.endodontic, await w.serviceId('consultation')] })).rejects.toMatchObject({ errors: { 'service_ids.1': expect.any(String) } });
    });
});
