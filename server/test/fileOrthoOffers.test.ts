import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { localDate } from '../src/lib/time.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { publishService, startTreatment } from '../src/domain/services/store.js';
import { approveFileDiscount } from '../src/domain/treatments/fileDiscount.js';
import { appFile, chooseFileRow } from '../src/domain/treatments/fileApp.js';
import { setRowState } from '../src/domain/treatments/fileRows.js';
import { planSiblings } from '../src/domain/treatments/planRows.js';
import { planPage, savePlan } from '../src/domain/treatments/plans.js';
import { startTreatmentPlan } from '../src/domain/treatments/planStart.js';
import { withHeldPrice, type FilePriced } from '../src/domain/treatments/fileOptions.js';
import { fingerprint } from '../src/domain/treatments/proposalPrices.js';
import { World } from './world.js';

/**
 * Phase D2 of «پروندهٔ درمان» (decisions/0307, owner's decision 2 of 2026-11-10): orthodontics as a periodic row that
 * starts exactly as «شروع درمان» starts it (its own bundle, contract and instalments), and what offers had, merged into
 * the file: extras, the levels offered as options, a discount waiting for approval, and the patient app's view.
 */
describe('treatment file: orthodontics and offers (decisions/0307)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    const ids: Record<string, number> = {};
    const terms = { down_payment: 0, split: 'count', count: 2, every_months: 1, first_due_on: localDate() };

    /** Change a service's draft and publish it. */
    const publishWith = async (code: string, change: (d: Record<string, any>) => void) => {
        const s = await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
        const draft = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', s.id).where('status', '=', 'draft').executeTakeFirstOrThrow();
        const d = readJson<Record<string, any>>(draft.definition, {});
        change(d);
        await db().updateTable('service_versions').set({ definition: toJson(d) }).where('id', '=', draft.id).execute();
        await publishService(owner, s.id);
        ids[code] = s.id;
    };

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        await addGeneralSet(owner);
        await publishWith('endodontic', (d) => {
            d.pricing.levels = d.pricing.levels.map((l: Record<string, unknown>) => ({ ...l, amount: 40_000_000, unit: 'treatment' }));
        });
        // Two levels at different prices (the A/B options) and one extra with a use included in the first level.
        await publishWith('restorative', (d) => {
            const prices: Record<string, number> = { composite: 30_000_000, amalgam: 20_000_000, glass_ionomer: 10_000_000 };
            d.pricing.extras = [{ key: 'xray', label: 'رادیوگرافی', amount: 1_000_000 }];
            d.pricing.levels = d.pricing.levels.map((l: Record<string, any>) => ({ ...l, amount: prices[l.key], unit: 'treatment', included: l.key === 'composite' ? { xray: 1 } : {} }));
        });
        // The seeded orthodontic treatment has no draft: its published version is priced in place, as a fixture.
        const o = await db().selectFrom('services as s').innerJoin('service_versions as v', 'v.id', 's.current_version_id').select(['s.id', 'v.id as version', 'v.definition']).where('s.clinic_id', '=', w.clinicId).where('s.code', '=', 'ortho_fixed').executeTakeFirstOrThrow();
        const od = readJson<Record<string, any>>(o.definition, {});
        od.pricing.base = 100_000_000;
        await db().updateTable('service_versions').set({ definition: toJson(od) }).where('id', '=', o.version).execute();
        ids.ortho_fixed = o.id;
    });

    const adult = async () => {
        const id = await w.patient();
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', id).execute();
        return id;
    };
    const canal = () => ({ service_id: ids.endodontic, clinician_id: w.clinicianStaffId, teeth: [14] });
    const ortho = () => ({ service_id: ids.ortho_fixed, clinician_id: w.clinicianStaffId });
    const rowsOf = (bundle: number) => db().selectFrom('treatment_plan_rows').select(['id', 'kind', 'state', 'treatment_id', 'amount', 'level']).where('bundle_id', '=', bundle).orderBy('seq').execute();

    it('shows orthodontics as a periodic row in the order and the total, with its own terms beside it', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [canal(), ortho()] });
        expect((await rowsOf(plan)).map((r) => r.kind).sort()).toEqual(['general', 'periodic']);
        const page = await planPage(reception, patient, null);
        expect(page.totals.amount).toBe(140_000_000);
        expect(page.services.find((s) => s.id === ids.ortho_fixed)?.kind).toBe('periodic');
        // «ارتودنسی: X در N قسط، جدا»: the level's own terms (the starter's 30% and ten instalments).
        expect(page.periodic).toEqual([expect.objectContaining({ amount: 100_000_000, installments: 10, down_percent: 30, started: false })]);
        // The file's instalments are the general rows'; orthodontics starts with its own.
        expect(page.activation).toMatchObject({ patient: 40_000_000, payable: 40_000_000, periodic: [expect.objectContaining({ patient: 100_000_000 })] });
        // The package discount is the general rows': it may not pass their part, whatever orthodontics costs.
        await expect(savePlan(owner, patient, { rows: [canal(), ortho()], discount: 50_000_000, discount_reason: 'بسته' })).rejects.toMatchObject({ errors: { discount: expect.any(String) } });
        // One orthodontic row at a time.
        await expect(savePlan(reception, patient, { rows: [canal(), ortho(), ortho()] })).rejects.toMatchObject({ errors: { 'rows.2.service_id': expect.any(String) } });
    });

    it('activates orthodontics in its own bundle, with its own instalment plan and contract, the rest as one file', async () => {
        const patient = await adult();
        const plan = await savePlan(owner, patient, { rows: [canal(), ortho()], discount: 4_000_000, discount_reason: 'بسته' });
        await startTreatmentPlan(owner, plan, { plan: terms, zero_price_ok: true });
        const rows = await rowsOf(plan);
        expect(rows.map((r) => r.state)).toEqual(['started', 'started']);
        const treatments = await db().selectFrom('patient_treatments as t').innerJoin('treatment_bundles as b', 'b.id', 't.bundle_id').select(['t.id', 't.service_id', 'b.kind', 'b.id as bundle']).where('t.patient_id', '=', patient).execute();
        const orthoT = treatments.find((t) => t.service_id === ids.ortho_fixed)!;
        const canalT = treatments.find((t) => t.service_id === ids.endodontic)!;
        expect(orthoT.kind).toBe('periodic');
        expect(canalT.bundle).toBe(plan);
        const plans = await db().selectFrom('payment_plans').select(['treatment_id', 'bundle_id', 'total']).where('patient_id', '=', patient).orderBy('id').execute();
        // The file's plan: the canal less the package discount; orthodontics' own: its whole price, no discount.
        expect(plans).toEqual(expect.arrayContaining([
            { treatment_id: canalT.id, bundle_id: plan, total: 36_000_000 },
            { treatment_id: orthoT.id, bundle_id: null, total: 100_000_000 },
        ]));
        expect(await planSiblings(db(), orthoT.id)).toEqual([]);
        const page = await planPage(owner, patient, plan);
        expect(page.periodic).toEqual([expect.objectContaining({ started: true, installments: expect.any(Number) })]);
    });

    it('lets a single «شروع درمان» of orthodontics take the file\'s proposed orthodontic row, adding none', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [canal(), ortho()] });
        const t = await startTreatment(owner, patient, { service_id: ids.ortho_fixed, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal' } });
        const rows = await rowsOf(plan);
        expect(rows).toHaveLength(2);
        expect(rows.find((r) => r.kind === 'periodic')).toMatchObject({ state: 'started', treatment_id: t });
        // Without an orthodontic row in the file, orthodontics started alone stays out of it, as before.
        const other = await adult();
        const otherPlan = await savePlan(reception, other, { rows: [canal()] });
        await startTreatment(owner, other, { service_id: ids.ortho_fixed, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal' } });
        expect(await rowsOf(otherPlan)).toHaveLength(1);
    });

    it('prices extras and offered levels on a row, and freezes the quote with its extras at activation', async () => {
        const patient = await adult();
        const filling = { service_id: ids.restorative, clinician_id: w.clinicianStaffId, teeth: [36], level: 'amalgam', levels: ['composite'], extras: [{ key: 'xray', qty: 2 }] };
        await expect(savePlan(reception, patient, { rows: [{ ...filling, extras: [{ key: 'nope', qty: 1 }] }] })).rejects.toMatchObject({ errors: { 'rows.0.extras': expect.any(String) } });
        const plan = await savePlan(reception, patient, { rows: [filling] });
        const page = await planPage(reception, patient, null);
        const [row] = page.rows;
        // Amalgam 20M plus two x-rays; composite includes one x-ray, so its option is 30M + 1M.
        expect(row.amount).toBe(22_000_000);
        expect(row.levels.sort()).toEqual(['amalgam', 'composite']);
        expect(row.options.map((o) => [o.level, o.amount, o.chosen])).toEqual([['composite', 31_000_000, false], ['amalgam', 22_000_000, true]]);
        await startTreatmentPlan(owner, plan, { zero_price_ok: true });
        const t = await db().selectFrom('patient_treatments').select(['price']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(readJson<{ total: number; lines: Array<{ kind: string; qty: number }> }>(t.price, null as never)).toMatchObject({ total: 22_000_000, lines: expect.arrayContaining([expect.objectContaining({ kind: 'extra', qty: 2 })]) });
    });

    it('keeps a discount above the editor\'s cap waiting for approval, and refuses to activate until then', async () => {
        const patient = await adult();
        // Reception's cap is 5%: 4,000,000 of 40,000,000 is 10%.
        const plan = await savePlan(reception, patient, { rows: [canal()], discount: 4_000_000, discount_reason: 'آشنا' });
        expect((await planPage(reception, patient, null)).plan?.discount_awaiting).toBe(true);
        expect((await planPage(reception, patient, null)).can.approve_discount).toBe(false);
        await expect(startTreatmentPlan(owner, plan, { zero_price_ok: true })).rejects.toMatchObject({ errors: { discount: expect.any(String) } });
        await expect(approveFileDiscount(reception, plan)).rejects.toMatchObject({ errors: { discount: expect.any(String) } });
        expect((await planPage(owner, patient, null)).can.approve_discount).toBe(true);
        await approveFileDiscount(owner, plan);
        // Saved again with the same amount, it stays approved.
        await savePlan(reception, patient, { rows: [{ ...canal(), id: (await rowsOf(plan))[0].id }], discount: 4_000_000, discount_reason: 'آشنا' });
        expect((await planPage(owner, patient, null)).plan?.discount_awaiting).toBe(false);
        await startTreatmentPlan(owner, plan, { plan: terms, zero_price_ok: true });
        expect((await db().selectFrom('payment_plans').select('total').where('patient_id', '=', patient).executeTakeFirstOrThrow()).total).toBe(36_000_000);
    });

    it('shows the file\'s proposed rows in the patient app and records the patient\'s choice of a level', async () => {
        const patient = await adult();
        const plan = await savePlan(reception, patient, { rows: [{ service_id: ids.restorative, teeth: [36], level: 'amalgam', levels: ['composite'] }, ortho()] });
        const [filling, orthoRow] = await rowsOf(plan);
        await setRowState(reception, plan, orthoRow.id, { state: 'declined', reason: 'price' });
        const file = await appFile(w.clinicId, patient);
        expect(file?.rows.map((r) => r.id)).toEqual([filling.id]);
        expect(file?.rows[0].options.map((o) => [o.level, o.total])).toEqual([['composite', 30_000_000], ['amalgam', 20_000_000]]);
        await expect(chooseFileRow(w.clinicId, patient, filling.id, { level: 'glass_ionomer' })).rejects.toMatchObject({ errors: { level: expect.any(String) } });
        await expect(chooseFileRow(w.clinicId, await adult(), filling.id, { level: 'composite' })).rejects.toMatchObject({ status: 404 });
        await chooseFileRow(w.clinicId, patient, filling.id, { level: 'composite' });
        const after = await appFile(w.clinicId, patient);
        expect(after?.rows[0]).toMatchObject({ level: 'composite', total: 30_000_000, chosen_in_app_at: expect.any(String) });
        expect(await db().selectFrom('audit_logs').select('action').where('action', '=', 'plan.chosen_in_app').executeTakeFirst()).toBeTruthy();
    });

    it('a proposal holds a row with its options and extras; a row without them keeps its 0306 fingerprint', () => {
        const row = { service_id: 7, teeth: [16, 14], level: 'composite', quantity: 2, insurance: null };
        expect(fingerprint(row)).toBe('7|14.16|composite|2|');
        expect(fingerprint({ ...row, levels: ['composite'], extras: [] })).toBe(fingerprint(row));
        const offered = fingerprint({ ...row, levels: ['amalgam', 'composite'], extras: [{ key: 'xray', qty: 2 }] });
        expect(offered).not.toBe(fingerprint(row));
        expect(fingerprint({ ...row, levels: ['composite', 'amalgam'], extras: [{ key: 'xray', qty: 2 }] })).toBe(offered);
        expect(fingerprint({ ...row, levels: ['amalgam'], extras: [{ key: 'xray', qty: 3 }] })).not.toBe(offered);
        const today: FilePriced = { level: { key: 'composite', label: 'کامپوزیت', price: 12_000_000, doctor_share: { percent: 50, fixed: 0 } } as never, unit: 'tooth', unit_price: 12_000_000, quantity: 2, amount: 26_000_000, base_amount: 24_000_000, extras_amount: 2_000_000, doctor_share: 13_000_000, extras_lines: [] };
        const held = withHeldPrice(today, { unit_price: 10_000_000, amount: 22_000_000 });
        expect(held).toMatchObject({ amount: 22_000_000, base_amount: 20_000_000, unit_price: 10_000_000, extras_amount: 2_000_000, doctor_share: 11_000_000 });
    });
});
