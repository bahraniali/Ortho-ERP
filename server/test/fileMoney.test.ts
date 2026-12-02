import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { addDays, localDate } from '../src/lib/time.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { publishService, startTreatment } from '../src/domain/services/store.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { POLICIES } from '../src/domain/policies/registry.js';
import { leadFunnel } from '../src/domain/reports/funnel.js';
import { setRowState } from '../src/domain/treatments/fileRows.js';
import { checkTerms, maxInstalments, minAdvance, paymentOptions, type InstalmentRule } from '../src/domain/treatments/fileTerms.js';
import { unsignedPart } from '../src/domain/treatments/fileContract.js';
import { planTable } from '../src/domain/treatments/planDocument.js';
import { planSiblings } from '../src/domain/treatments/planRows.js';
import { planPage, savePlan } from '../src/domain/treatments/plans.js';
import { startTreatmentPlan } from '../src/domain/treatments/planStart.js';
import { proposalPage, proposalProps, proposalToken, proposePlan } from '../src/domain/treatments/proposals.js';
import { World } from './world.js';

/**
 * The money of «پروندهٔ درمان» (decisions/0306, owner's decision 2 of 2026-11-10): the clinic's file-level instalment
 * policy and its ready options, the priced proposal whose prices hold until its day, its follow-ups and funnel stage,
 * and one contract per file with later activations as its annex.
 */
describe('file money (decisions/0306)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    const ids: Record<string, number> = {};
    const PRICES: Record<string, number> = { restorative: 30_000_000, endodontic: 40_000_000, scaling: 10_000_000 };

    /** Publish a new catalogue price for one treatment, one price for the whole treatment. */
    const setPrice = async (code: string, amount: number) => {
        const s = await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
        const draft = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', s.id).where('status', '=', 'draft').executeTakeFirst();
        const source = draft ?? (await db().selectFrom('services as x').innerJoin('service_versions as v', 'v.id', 'x.current_version_id').select(['v.id', 'v.definition']).where('x.id', '=', s.id).executeTakeFirstOrThrow());
        const d = readJson<{ pricing: { base: number; levels: Array<{ amount: number; unit?: string }> } }>(source.definition, null as never);
        d.pricing.base = amount;
        d.pricing.levels = d.pricing.levels.map((l) => ({ ...l, amount, unit: 'treatment' }));
        if (draft) await db().updateTable('service_versions').set({ definition: toJson(d) }).where('id', '=', draft.id).execute();
        else {
            const last = await db().selectFrom('service_versions').select((eb) => eb.fn.max('version_no').as('v')).where('service_id', '=', s.id).executeTakeFirstOrThrow();
            await db().insertInto('service_versions').values({ clinic_id: w.clinicId, service_id: s.id, version_no: Number(last.v) + 1, status: 'draft', definition: toJson(d) }).execute();
        }
        await publishService(owner, s.id);
        ids[code] = s.id;
    };

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        await addGeneralSet(owner);
        for (const [code, amount] of Object.entries(PRICES)) await setPrice(code, amount);
    });

    const adult = async () => {
        const id = await w.patient();
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', id).execute();
        return id;
    };
    const rowsOf = (bundle: number) => db().selectFrom('treatment_plan_rows').select(['id', 'service_id', 'state', 'treatment_id', 'contract_part']).where('bundle_id', '=', bundle).orderBy('seq').execute();
    const canal = () => ({ service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] });
    const filling = (tooth = 36) => ({ service_id: ids.restorative, clinician_id: w.clinicianStaffId, teeth: [tooth], level: 'amalgam' });
    const scaling = () => ({ service_id: ids.scaling, clinician_id: w.clinicianStaffId, teeth: [] });
    const rule = structuredClone(POLICIES['plan.instalments'].default) as unknown as InstalmentRule;

    it('offers the policy\'s ready options within the band of the amount (pure)', () => {
        expect(minAdvance(100_000_000, rule)).toBe(20_000_000);
        expect(maxInstalments(100_000_000, rule)).toBe(3);
        expect(maxInstalments(500_000_000, rule)).toBe(6);
        // 10 M tomans: cash and 3; the 6 instalments are above the band.
        expect(paymentOptions(100_000_000, rule).map((o) => [o.label, o.down_payment, o.each])).toEqual([['نقدی', 0, 100_000_000], ['۳ قسط', 20_000_000, 26_660_000]]);
        const cash = paymentOptions(100_000_000, { ...rule, options: [{ count: 1, discount_percent: 5 }] });
        expect(cash[0]).toMatchObject({ label: 'نقدی با ۵٪ تخفیف', discount: 5_000_000, total: 95_000_000 });
        expect(paymentOptions(0, rule)).toEqual([]);
        expect(() => checkTerms({ total: 100_000_000, down: 10_000_000, count: 3 }, rule)).toThrow();
        expect(() => checkTerms({ total: 100_000_000, down: 20_000_000, count: 6 }, rule)).toThrow();
        expect(() => checkTerms({ total: 100_000_000, down: 0, count: 1 }, rule)).not.toThrow();
    });

    it('checks the desk\'s terms against the clinic\'s policy and takes an option\'s discount from it, apart from the package discount', async () => {
        await setPolicy(w.clinicId, 'clinic', 0, 'plan.instalments', { ...rule, options: [{ count: 1, discount_percent: 5 }, { count: 3, discount_percent: 0 }] }, null);
        const patient = await adult();
        const plan = await savePlan(owner, patient, { rows: [canal()], discount: 2_000_000 });
        // Reception may not go below the least advance (20% of 38 M) nor above the band's three instalments.
        await expect(startTreatmentPlan(reception, plan, { plan: { down_payment: 0, split: 'count', count: 2, first_due_on: localDate() } })).rejects.toMatchObject({ errors: { 'plan.down_payment': expect.any(String) } });
        await expect(startTreatmentPlan(reception, plan, { plan: { down_payment: 10_000_000, split: 'count', count: 5, first_due_on: localDate() } })).rejects.toMatchObject({ errors: { 'plan.count': expect.any(String) } });
        // «نقدی با ۵٪ تخفیف»: the server's discount (1.9 M of the 38 M payable), whatever the client says.
        await startTreatmentPlan(reception, plan, { plan: { down_payment: 0, split: 'count', count: 1, first_due_on: localDate() }, option: 1 });
        const p = await db().selectFrom('payment_plans').select(['total', 'cash_discount']).where('bundle_id', '=', plan).executeTakeFirstOrThrow();
        expect(p).toEqual({ total: 36_100_000, cash_discount: 1_900_000 });
        // The package discount was given; the option's discount did not use any of what is left of it.
        await setPolicy(w.clinicId, 'clinic', 0, 'plan.instalments', rule, null);
    });

    it('proposes the file: the priced page in the documents, its link, follow-ups at 3 and 7 days, and the prices held', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [canal(), filling()] });
        const made = await proposePlan(reception, plan, { send: false });
        expect(made.link).toContain(`/tp/${proposalToken(made.id)}`);
        const p = await db().selectFrom('plan_proposals').selectAll().where('id', '=', made.id).executeTakeFirstOrThrow();
        expect(p).toMatchObject({ status: 'open', amount: 70_000_000, payable: 70_000_000, valid_until: addDays(localDate(), 30) });
        const doc = await db().selectFrom('documents').select(['kind', 'title', 'template']).where('id', '=', p.document_id!).executeTakeFirstOrThrow();
        expect(doc).toMatchObject({ kind: 'invoice', template: 'treatment_proposal@1' });
        const page = (await proposalPage(proposalToken(made.id))).body.toString('utf8');
        expect(page).toContain('اعتبار قیمت‌ها تا');
        expect(page).toContain('گزینهٔ پرداخت');
        await expect(proposalPage(`${made.id}.bad`)).rejects.toMatchObject({ status: 404 });
        const tasks = await db().selectFrom('tasks').select(['source_ref', 'status', 'due_at']).where('source_ref', 'like', `proposal:${made.id}:%`).orderBy('source_ref').execute();
        expect(tasks.map((t) => [t.source_ref, t.status])).toEqual([[`proposal:${made.id}:3`, 'open'], [`proposal:${made.id}:7`, 'open']]);

        // The catalogue goes up: the proposed rows keep their price on the page and at «شروع».
        await setPrice('endodontic', 50_000_000);
        const after = await planPage(reception, patient, null);
        expect(after.rows.map((r) => r.amount)).toEqual([40_000_000, 30_000_000]);
        const props = await proposalProps(w.clinicId, plan, after.activation.payable);
        expect(props.proposal).toMatchObject({ id: made.id, expired: false, rows: 2 });
        // A row changed since the proposal is priced again, like a new one.
        await savePlan(reception, patient, { rows: [{ ...canal(), id: (await rowsOf(plan))[0].id, teeth: [15] }, { ...filling(), id: (await rowsOf(plan))[1].id }] });
        expect((await planPage(reception, patient, null)).rows.map((r) => r.amount)).toEqual([50_000_000, 30_000_000]);
        await savePlan(reception, patient, { rows: [{ ...canal(), id: (await rowsOf(plan))[0].id }, { ...filling(), id: (await rowsOf(plan))[1].id }] });
        await startTreatmentPlan(owner, plan, {});
        const started = await db().selectFrom('patient_treatments as t').innerJoin('treatment_plan_rows as r', 'r.treatment_id', 't.id').select(['r.amount']).where('r.bundle_id', '=', plan).orderBy('r.seq').execute();
        expect(started.map((r) => Number(r.amount))).toEqual([40_000_000, 30_000_000]);
        // Starting answered the proposal: accepted, its follow-ups closed.
        expect((await db().selectFrom('plan_proposals').select('status').where('id', '=', made.id).executeTakeFirstOrThrow()).status).toBe('accepted');
        expect((await db().selectFrom('tasks').select('status').where('source_ref', 'like', `proposal:${made.id}:%`).execute()).map((t) => t.status)).toEqual(['done', 'done']);
        await setPrice('endodontic', 40_000_000);
    });

    it('needs a new proposal to start at a moved price once the proposal\'s day has passed', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [scaling()] });
        const made = await proposePlan(reception, plan, {});
        await db().updateTable('plan_proposals').set({ valid_until: addDays(localDate(), -1) }).where('id', '=', made.id).execute();
        await setPrice('scaling', 12_000_000);
        // The page prices it today once the day passed, and «شروع» asks for a new proposal.
        expect((await planPage(reception, patient, null)).rows[0].amount).toBe(12_000_000);
        await expect(startTreatmentPlan(owner, plan, { zero_price_ok: true })).rejects.toMatchObject({ errors: { 'rows.0': expect.stringContaining('دوباره ارائه') } });
        const again = await proposePlan(reception, plan, {});
        expect((await db().selectFrom('plan_proposals').select('status').where('id', '=', made.id).executeTakeFirstOrThrow()).status).toBe('superseded');
        // The replaced page's link no longer opens.
        await expect(proposalPage(proposalToken(made.id))).rejects.toMatchObject({ status: 404 });
        expect(again.id).toBeGreaterThan(made.id);
        await startTreatmentPlan(owner, plan, {});
        await setPrice('scaling', 10_000_000);
    });

    it('settles a proposal declined row by row, and counts it in the funnel\'s «طرح ارائه شد» stage', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [canal(), scaling()] });
        const made = await proposePlan(reception, plan, {});
        const [a, b] = await rowsOf(plan);
        await setRowState(reception, plan, a.id, { state: 'declined', reason: 'price' });
        expect((await db().selectFrom('plan_proposals').select('status').where('id', '=', made.id).executeTakeFirstOrThrow()).status).toBe('open');
        await setRowState(reception, plan, b.id, { state: 'later', follow_up_on: addDays(localDate(), 10) });
        expect((await db().selectFrom('plan_proposals').select('status').where('id', '=', made.id).executeTakeFirstOrThrow()).status).toBe('declined');
        expect((await db().selectFrom('tasks').select('status').where('source_ref', 'like', `proposal:${made.id}:%`).execute()).every((t) => t.status === 'done')).toBe(true);
        const funnel = await leadFunnel(w.clinicId, localDate(), localDate());
        expect(funnel.proposals.proposed).toBeGreaterThanOrEqual(3);
        expect(funnel.proposals.declined).toBeGreaterThanOrEqual(1);
        expect(funnel.proposals.accepted).toBeGreaterThanOrEqual(2);
        expect(funnel.proposals.amount).toBeGreaterThan(0);
    });

    it('keeps one contract per file: a single start joins it, and an activation after it is signed is its annex', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [canal(), filling(), scaling()] });
        const [r1, , r3] = await rowsOf(plan);
        await startTreatmentPlan(owner, plan, { rows: [r1.id] });
        // A single start of the file's filling joins the same contract part.
        const single = await startTreatment(owner, patient, { service_id: ids.restorative, clinician_id: w.clinicianStaffId, form: { teeth: '۳۶', material: 'amalgam' } });
        const rows = await rowsOf(plan);
        expect(rows.map((r) => r.contract_part)).toEqual([1, 1, null]);
        const first = rows[0].treatment_id!;
        expect(await planSiblings(db(), first)).toEqual([single]);
        expect(await unsignedPart(plan)).toEqual({ treatment_id: first, annex: false });
        expect((await planTable(db(), w.clinicId, single))?.rows.length).toBe(2);
        // The contract is signed (a signed page is the only way a contract is issued).
        await db().insertInto('documents').values({ clinic_id: w.clinicId, patient_id: patient, treatment_id: first, kind: 'contract', title: 'قرارداد طرح درمان', taken_on: localDate(), source: 'system', template: 'treatment_contract@6' }).execute();
        expect(await unsignedPart(plan)).toBeNull();
        await startTreatmentPlan(owner, plan, { rows: [r3.id] });
        const last = (await rowsOf(plan))[2];
        expect(last.contract_part).toBe(2);
        expect(await planSiblings(db(), last.treatment_id!)).toEqual([]);
        expect(await unsignedPart(plan)).toEqual({ treatment_id: last.treatment_id, annex: true });
        const annex = await planTable(db(), w.clinicId, last.treatment_id!);
        expect(annex?.annex).toEqual({ number: 1, contract: { title: 'قرارداد طرح درمان', taken_on: localDate() } });
        expect(annex?.rows.map((r) => r.amount)).toEqual([10_000_000]);
    });
});
