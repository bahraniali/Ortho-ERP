import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { addDays, localDate } from '../src/lib/time.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { publishService, startTreatment } from '../src/domain/services/store.js';
import { createLead, convertLead } from '../src/domain/crm/leads.js';
import { takeDeposit } from '../src/domain/payments/consultDeposit.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { bookAppointment, completeVisit } from '../src/domain/scheduling/booking.js';
import { closeBundle, patientBundles } from '../src/domain/treatments/bundles.js';
import { rowsToActivate, setRowState } from '../src/domain/treatments/fileRows.js';
import { planPage, previewPlan, savePlan } from '../src/domain/treatments/plans.js';
import { startTreatmentPlan } from '../src/domain/treatments/planStart.js';
import { nextWeekday, World } from './world.js';

/**
 * «پروندهٔ درمان» (decisions/0305, owner's decision 2 of 2026-11-10): rows are proposed treatments the patient
 * accepts, puts off (with a follow-up task) or declines (with a reason, kept); «شروع» activates the accepted rows only;
 * a single start is a one-row activation; the package discount is given once; a paid consultation fee is credited
 * when the clinic says so; nothing is a treatment before it is activated.
 */
describe('treatment file (decisions/0305)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    const ids: Record<string, number> = {};
    const PRICES: Record<string, number> = { restorative: 30_000_000, endodontic: 40_000_000, scaling: 10_000_000 };
    const terms = { down_payment: 0, split: 'count', count: 2, every_months: 1, first_due_on: localDate() };

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        await addGeneralSet(owner);
        for (const code of Object.keys(PRICES)) {
            const s = await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirst();
            if (!s) continue;
            const draft = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', s.id).where('status', '=', 'draft').executeTakeFirstOrThrow();
            const d = readJson<{ pricing: { base: number; levels: Array<{ amount: number; unit?: string }> } }>(draft.definition, null as never);
            d.pricing.base = PRICES[code];
            // One price for the whole treatment, so the sums below read plainly.
            d.pricing.levels = d.pricing.levels.map((l) => ({ ...l, amount: PRICES[code], unit: 'treatment' }));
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
    const twoRows = () => [
        { service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] },
        { service_id: ids.restorative, clinician_id: w.clinicianStaffId, teeth: [36], level: 'amalgam' },
    ];
    const rowsOf = (bundle: number) => db().selectFrom('treatment_plan_rows').select(['id', 'service_id', 'state', 'treatment_id', 'follow_up_on', 'decline_reason']).where('bundle_id', '=', bundle).orderBy('seq').execute();
    const treatmentsOf = (patient: number) => db().selectFrom('patient_treatments').select(['id', 'service_id', 'status']).where('patient_id', '=', patient).orderBy('id').execute();

    it('writes rows as proposed treatments: priced from their treatment, with no treatment record until activated', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: twoRows() });
        expect((await rowsOf(plan)).map((r) => r.state)).toEqual(['proposed', 'proposed']);
        expect(await treatmentsOf(patient)).toEqual([]);
        const page = await planPage(reception, patient, null);
        expect(page.rows.map((r) => [r.state, r.amount])).toEqual([['proposed', 40_000_000], ['proposed', 30_000_000]]);
        expect((await planPage(owner, patient, null)).can.start).toBe(true);
        expect(page.reasons.length).toBeGreaterThan(1);
        // The bundle card counts the open rows, and no treatment is listed as running.
        const [b] = await patientBundles(w.clinicId, patient);
        expect(b.plan).toMatchObject({ rows: 2, planned: 2 });
    });

    it('records «بعداً» with a follow-up task, «رد» with a reason kept through saves, and leaves both out of the total', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: twoRows() });
        const [canal, filling] = await rowsOf(plan);
        const day = addDays(localDate(), 14);
        await expect(setRowState(reception, plan, canal.id, { state: 'later' })).rejects.toMatchObject({ errors: { follow_up_on: expect.any(String) } });
        await setRowState(reception, plan, canal.id, { state: 'later', follow_up_on: day });
        const task = await db().selectFrom('tasks').select(['title', 'status', 'category', 'link']).where('source_ref', '=', `plan_row:${canal.id}`).executeTakeFirstOrThrow();
        expect(task).toMatchObject({ status: 'open', category: 'call', title: expect.stringContaining('درمان ریشه') });
        await expect(setRowState(reception, plan, filling.id, { state: 'declined' })).rejects.toMatchObject({ errors: { reason: expect.any(String) } });
        await setRowState(reception, plan, filling.id, { state: 'declined', reason: 'price' });
        // A save that leaves them out does not delete them: a declined row is evidence (sales.md, owner 2026-11-10).
        await savePlan(reception, patient, { rows: [] });
        const rows = await rowsOf(plan);
        expect(rows.map((r) => r.state)).toEqual(['later', 'declined']);
        expect(String(rows[0].follow_up_on).slice(0, 10)).toBe(day);
        const page = await planPage(reception, patient, null);
        expect(page.totals.amount).toBe(0);
        expect(page.rows.find((r) => r.id === filling.id)?.decline_reason).toBe('هزینه زیاد است');
        // Nothing open holds the file: it can close with a row put off and a row declined.
        await setRowState(reception, plan, canal.id, { state: 'proposed' });
        expect((await db().selectFrom('tasks').select('status').where('source_ref', '=', `plan_row:${canal.id}`).executeTakeFirstOrThrow()).status).toBe('done');
        await expect(closeBundle(owner, plan, {})).rejects.toMatchObject({ errors: { bundle: expect.any(String) } });
        await setRowState(reception, plan, canal.id, { state: 'later', follow_up_on: day });
        await closeBundle(owner, plan, {});
    });

    it('activates only the accepted rows, with one instalment plan for them, and keeps the rest proposed', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: twoRows() });
        const [canal, filling] = await rowsOf(plan);
        await setRowState(reception, plan, filling.id, { state: 'accepted' });
        await startTreatmentPlan(owner, plan, { plan: terms, zero_price_ok: true });
        const rows = await rowsOf(plan);
        expect(rows.map((r) => r.state)).toEqual(['proposed', 'started']);
        expect((await treatmentsOf(patient)).map((t) => t.service_id)).toEqual([ids.restorative]);
        const plans = await db().selectFrom('payment_plans').select(['total']).where('patient_id', '=', patient).execute();
        expect(plans).toEqual([{ total: 30_000_000 }]);
        // The proposed root canal is still waiting; the next «شروع» with nothing accepted takes it.
        const page = await planPage(reception, patient, null);
        expect(page.rows.map((r) => r.state)).toEqual(['proposed', 'active']);
        await startTreatmentPlan(owner, plan, {});
        expect((await rowsOf(plan)).map((r) => r.state)).toEqual(['started', 'started']);
        expect(canal.id).toBeGreaterThan(0);
    });

    it('starts a row put off only when chosen, closes its follow-up, and never starts a declined row', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: twoRows() });
        const [canal, filling] = await rowsOf(plan);
        await setRowState(reception, plan, canal.id, { state: 'later', follow_up_on: addDays(localDate(), 3) });
        await setRowState(reception, plan, filling.id, { state: 'declined', reason: 'other', note: 'به شهر دیگری می‌رود' });
        await expect(startTreatmentPlan(owner, plan, {})).rejects.toMatchObject({ errors: { plan: expect.any(String) } });
        await expect(startTreatmentPlan(owner, plan, { rows: [filling.id] })).rejects.toMatchObject({ errors: { rows: expect.any(String) } });
        await startTreatmentPlan(owner, plan, { rows: [canal.id] });
        expect((await rowsOf(plan)).map((r) => r.state)).toEqual(['started', 'declined']);
        expect((await db().selectFrom('tasks').select('status').where('source_ref', '=', `plan_row:${canal.id}`).executeTakeFirstOrThrow()).status).toBe('done');
    });

    it('picks the rows to activate: chosen, else accepted, else proposed (pure)', () => {
        const rows = [
            { id: 1, treatment_id: null, state: 'proposed' },
            { id: 2, treatment_id: null, state: 'accepted' },
            { id: 3, treatment_id: null, state: 'later' },
            { id: 4, treatment_id: null, state: 'declined' },
            { id: 5, treatment_id: 9, state: 'started' },
        ];
        expect(rowsToActivate(rows, null).map((r) => r.id)).toEqual([2]);
        expect(rowsToActivate(rows.filter((r) => r.id !== 2), null).map((r) => r.id)).toEqual([1]);
        expect(rowsToActivate(rows, [3, 5]).map((r) => r.id)).toEqual([3]);
        expect(() => rowsToActivate(rows, [4])).toThrow();
    });

    it('turns an accepted row back to proposed when its price may have changed', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: twoRows() });
        const [canal, filling] = await rowsOf(plan);
        await setRowState(reception, plan, canal.id, { state: 'accepted' });
        await setRowState(reception, plan, filling.id, { state: 'accepted' });
        await savePlan(reception, patient, { rows: [{ ...twoRows()[0], id: canal.id }, { ...twoRows()[1], id: filling.id, teeth: [36, 37] }] });
        expect((await rowsOf(plan)).map((r) => r.state)).toEqual(['accepted', 'proposed']);
    });

    it('lets a single start take the accepted row of the file (a one-row activation), never a declined one', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [twoRows()[1], twoRows()[1]] });
        const [first, second] = await rowsOf(plan);
        await setRowState(reception, plan, first.id, { state: 'declined', reason: 'price' });
        await setRowState(reception, plan, second.id, { state: 'accepted' });
        const t = await startTreatment(owner, patient, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, form: { teeth: '۳۶', material: 'amalgam' } });
        const rows = await rowsOf(plan);
        expect(rows).toEqual([expect.objectContaining({ id: first.id, state: 'declined', treatment_id: null }), expect.objectContaining({ id: second.id, state: 'started', treatment_id: t })]);
    });

    it('gives the package discount once over the file\'s activations', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: twoRows(), discount: 3_000_000 });
        const [canal, filling] = await rowsOf(plan);
        await startTreatmentPlan(owner, plan, { rows: [filling.id], plan: terms });
        await startTreatmentPlan(owner, plan, { rows: [canal.id], plan: terms });
        const totals = (await db().selectFrom('payment_plans').select('total').where('patient_id', '=', patient).orderBy('id').execute()).map((p) => p.total);
        expect(totals).toEqual([27_000_000, 40_000_000]);
    });

    it('takes a paid consultation fee off the activation once when `consult.fee_credit` is on', async () => {
        const lead = await createLead(reception, { name: 'متقاضی پرونده', mobile: '09125557001' });
        const patient = await convertLead(reception, lead, {});
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', patient).execute();
        const consult = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', 'consult').executeTakeFirstOrThrow();
        await db().updateTable('appointment_types').set({ fee: 2_000_000 }).where('id', '=', consult.id).execute();
        const a = await bookAppointment(reception, { patient_id: patient, appointment_type_id: consult.id, day: nextWeekday(6, 3), start: '09:00' });
        await takeDeposit(reception, a.id, { choice: 'now', method: 'cash', amount: 2_000_000 });
        await completeVisit(reception, a.id);
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.fee_credit', 'on', w.owner.id);
        try {
            const plan = await savePlan(reception, patient, { rows: twoRows() });
            await startTreatmentPlan(owner, plan, { plan: terms });
            const credits = await db().selectFrom('patient_ledger').select(['kind', 'amount']).where('ref', '=', `consult_credit:${a.id}`).execute();
            expect(credits).toEqual([{ kind: 'discount', amount: 2_000_000 }]);
        } finally {
            await setPolicy(w.clinicId, 'clinic', 0, 'consult.fee_credit', 'off', w.owner.id);
        }
    });

    it('prices a preview with the rows put off or declined kept as they are', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: twoRows() });
        const [canal] = await rowsOf(plan);
        await setRowState(reception, plan, canal.id, { state: 'declined', reason: 'fear' });
        const p = await previewPlan(reception, patient, { rows: [twoRows()[1]], discount: 0 });
        expect(p.rows.map((r) => [r.state, r.index])).toEqual([['declined', -1], ['proposed', 0]]);
        expect(p.totals.amount).toBe(30_000_000);
    });
});
