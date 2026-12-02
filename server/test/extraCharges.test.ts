import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { addAction, amendSession, openSession, removeAction, signSession } from '../src/domain/clinical/sessions.js';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { recordMoves } from '../src/domain/inventory/ledger.js';
import { sessionPlan } from '../src/domain/inventory/usage.js';
import { earningsBoard, saveEarningRule } from '../src/domain/payments/earnings.js';
import { confirmExtraCharge, dismissExtraCharge, pendingExtraCharges, usesToDraft } from '../src/domain/payments/extraCharges.js';
import { ledgerBalance } from '../src/domain/payments/ledger.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { createOffer } from '../src/domain/services/offers.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Pricing stage 3 (decisions/0185): extras charged from the signature, price materials, the price's shares. */
describe('extras, materials and shares from the treatment\'s price', () => {
    let w: World;
    let serviceId: number;
    let bracketSet: number;
    let screw: number;
    let typeId: number;
    let slot = 0;

    const version = async (session: number) => (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;
    const sessionStock = async (session: number) =>
        Object.fromEntries((await db().selectFrom('stock_moves').select(['item_id', (eb) => eb.fn.sum<number>('qty').as('q')]).where('ref_type', '=', 'session').where('ref_id', '=', session).groupBy('item_id').execute()).map((r) => [r.item_id, Number(r.q)]));

    /** A patient on «ارتودنسی ثابت», past the contract stage, started from an offer when `offer` is given. */
    const treated = async (offer?: { level: string; extras: Array<{ key: string; qty: number }> }) => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const offerId = offer ? (await createOffer(owner, patient, { service_id: serviceId, discount: 0, ...offer })).id : null;
        const treatment = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, offer_id: offerId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        return { patient, treatment };
    };

    /** A checked-in visit on the patient's open stage with a session for the treatment. */
    const session = async (t: { patient: number; treatment: number }) => {
        const stage = await w.openStage(t.patient);
        const start = new Date(Date.now() + 600_000 + slot++ * 1_800_000);
        const r = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: t.patient, stage_instance_id: stage.id, appointment_type_id: typeId, clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1_200_000), status: 'confirmed' }).executeTakeFirstOrThrow();
        await changeStatus(await w.user(w.reception), Number(r.insertId), 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).id;
        return openSession(await w.user(w.assistant), visit, t.treatment);
    };

    const rebond = { code: 'rebond', details: { teeth: [11], reason: 'debonded' } };
    const sign = async (s: number) => signSession(await w.user(w.owner), s, { version: await version(s), outcome: 'continue' });
    const signedWith = async (t: { patient: number; treatment: number }, actions: Array<{ code: string; details: Record<string, unknown> }>) => {
        const s = await session(t);
        for (const a of actions) await addAction(await w.user(w.assistant), s, a);
        await sign(s);
        return s;
    };

    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        typeId = await w.typeId('adjustment');
        serviceId = await w.serviceId('ortho_fixed');
        const item = (name: string) => saveItem(owner, null, { name, category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 5 });
        bracketSet = await item('ست براکت فلزی');
        screw = await item('مینی‌اسکرو');
        const [place] = await clinicLocations(w.clinicId);
        await recordMoves(db(), w.clinicId, w.owner.id, [
            { item_id: bracketSet, location_id: place.id, qty: 20, kind: 'purchase', unit_cost: 10_000_000, ref_type: 'test', ref_id: null },
            { item_id: screw, location_id: place.id, qty: 20, kind: 'purchase', unit_cost: 2_000_000, ref_type: 'test', ref_id: null },
        ]);
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        const pricing = {
            base: 0,
            levels: [{ key: 'metal', label: 'فلزی', amount: 300_000_000, included: { rebond: 2 }, doctor_share: { percent: 30, fixed: 0 }, materials: [{ item_id: bracketSet, qty: 1 }], action: 'bond' }],
            default_level: 'metal',
            extras: [
                { key: 'rebond', label: 'چسباندن دوباره', amount: 5_000_000, action: 'rebond', doctor_share: { percent: 0, fixed: 1_000_000 } },
                { key: 'tad', label: 'مینی‌اسکرو', amount: 30_000_000, action: 'tad', materials: [{ item_id: screw, qty: 1 }], doctor_share: { percent: 50, fixed: 0 } },
            ],
        };
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing })).toEqual({});
        await publishService(owner, serviceId);
    });

    it('drafts only the uses beyond what the price covers and other sessions already drafted', () => {
        const x = { key: 'rebond', label: 'چسباندن دوباره', action: 'rebond', unit: 5, covered: 2, share_percent_bp: 0, share_fixed: 1 };
        expect(usesToDraft([x], new Map([['rebond', 2]]), new Map())[0].qty).toBe(0);
        expect(usesToDraft([x], new Map([['rebond', 4]]), new Map())[0].qty).toBe(2);
        expect(usesToDraft([x], new Map([['rebond', 4]]), new Map([['rebond', 1]]))[0].qty).toBe(1);
    });

    it('charges nothing at the signature: the third re-bond waits for the desk, which posts it', async () => {
        const t = await treated();
        await signedWith(t, [rebond, rebond]);
        expect(await pendingExtraCharges(w.clinicId, t.patient)).toEqual([]);
        await signedWith(t, [rebond]);
        const [draft] = await pendingExtraCharges(w.clinicId, t.patient);
        expect(draft).toMatchObject({ label: 'چسباندن دوباره', qty: 1, amount: 5_000_000 });
        const before = await ledgerBalance(db(), w.clinicId, t.patient);
        const reception = await w.user(w.reception);
        await expect(confirmExtraCharge(reception, draft.id, { amount: 4_000_000 })).rejects.toMatchObject({ errors: { note: expect.any(String) } });
        await confirmExtraCharge(reception, draft.id, { amount: 4_000_000, note: 'تخفیف آشنا' });
        expect(await ledgerBalance(db(), w.clinicId, t.patient)).toBe(before + 4_000_000);
        const row = await db().selectFrom('patient_ledger').select(['treatment_id', 'note']).where('ref', '=', `extra:${draft.id}`).executeTakeFirstOrThrow();
        expect(row).toEqual({ treatment_id: t.treatment, note: 'چسباندن دوباره · تخفیف آشنا' });
        await expect(confirmExtraCharge(reception, draft.id, { amount: 4_000_000 })).rejects.toBeInstanceOf(ValidationError);
    });

    it('counts planned and paid uses from the offer as covered, and keeps a dismissed use counted', async () => {
        const t = await treated({ level: 'metal', extras: [{ key: 'tad', qty: 1 }] });
        const tad = { code: 'tad', details: { teeth: [13, 14] } };
        await signedWith(t, [tad]);
        expect(await pendingExtraCharges(w.clinicId, t.patient)).toEqual([]);
        await signedWith(t, [tad]);
        const [draft] = await pendingExtraCharges(w.clinicId, t.patient);
        expect(draft).toMatchObject({ label: 'مینی‌اسکرو', qty: 1, amount: 30_000_000 });
        await dismissExtraCharge(await w.user(w.reception), draft.id, { reason: 'جایگزین اسکروی شکسته' });
        // The next screw is a new use beyond the dismissed one, not the dismissed one again.
        await signedWith(t, [tad]);
        expect((await pendingExtraCharges(w.clinicId, t.patient)).map((c) => c.qty)).toEqual([1]);
    });

    it('recomputes a draft when an amendment changes the session', async () => {
        const t = await treated();
        await signedWith(t, [rebond, rebond]);
        const s = await signedWith(t, [rebond, rebond]);
        expect((await pendingExtraCharges(w.clinicId, t.patient))[0].qty).toBe(2);
        await amendSession(await w.user(w.owner), s, { reason: 'یکی ریپوزیشن رایگان بود' });
        const [one] = await db().selectFrom('clinical_actions').select('id').where('session_id', '=', s).execute();
        await removeAction(await w.user(w.assistant), one.id);
        await signSession(await w.user(w.owner), s, { version: await version(s) });
        expect((await pendingExtraCharges(w.clinicId, t.patient))[0].qty).toBe(1);
    });

    it('takes the level\'s materials once, at the first session with its action, and an extra\'s per use', async () => {
        const t = await treated();
        const bond = { code: 'bond', details: { jaw: 'upper', teeth: [11, 21], bracket: 'metal' } };
        const first = await signedWith(t, [rebond]);
        expect(await sessionStock(first)).toEqual({});
        const bonded = await signedWith(t, [bond, { code: 'tad', details: { teeth: [13, 14] } }]);
        expect(await sessionStock(bonded)).toEqual({ [bracketSet]: -1, [screw]: -1 });
        const again = await session(t);
        await addAction(await w.user(w.assistant), again, { ...bond, details: { ...bond.details, jaw: 'lower', teeth: [31, 41] } });
        expect((await sessionPlan(w.clinicId, again)).filter((l) => l.source === 'price')).toEqual([]);
    });

    it('pays a doctor without a rule the price\'s share of what is collected; their own rule replaces it', async () => {
        const t = await treated({ level: 'metal', extras: [] });
        await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: t.patient, treatment_id: t.treatment, kind: 'payment', amount: 100_000_000, effect: -100_000_000, ref: 'test:share', occurred_at: new Date() }).execute();
        const today = localDate();
        const mine = async () => (await earningsBoard(w.clinicId, today, today, w.clinicianStaffId)).doctors[0];
        const before = await mine();
        expect(before.rule.basis).toBe('catalogue');
        // 30% of the level's 300M over its 300M: 30% of every rial collected (other tests' treatments add to it).
        expect(before.work.catalogue).toBeGreaterThanOrEqual(30_000_000);
        expect(before.earning.share).toBe(before.work.catalogue);
        await saveEarningRule(await w.user(w.owner), { staff_id: w.clinicianStaffId, basis: 'collected', percent: 10 });
        const after = await mine();
        expect(after.earning.share).toBe(Math.floor(after.work.collected / 10));
        await expect(saveEarningRule(await w.user(w.owner), { staff_id: w.clinicianStaffId, basis: 'catalogue', percent: 10 })).rejects.toMatchObject({ errors: { percent: expect.any(String) } });
    });
});
