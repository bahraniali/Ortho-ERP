import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { addAction, amendSession, openSession, removeAction, signSession } from '../src/domain/clinical/sessions.js';
import { saveItem } from '../src/domain/inventory/items.js';
import { addExtra, planUse, removeExtra, ruleMatches, ruleQty, saveRule, sessionPlan, useByHand } from '../src/domain/inventory/usage.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { localDate } from '../src/lib/time.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { World } from './world.js';

/** Stock taken by signed sessions: action rules, kits and hand entries, never twice (decisions/0096). */
describe('using stock', () => {
    let w: World;
    let bracket: number;
    let wire: number;
    let retractor: number;
    let gloves: number;
    let typeId: number;

    const sessionStock = async (session: number) =>
        Object.fromEntries((await db().selectFrom('stock_moves').select(['item_id', (eb) => eb.fn.sum<number>('qty').as('q')]).where('ref_type', '=', 'session').where('ref_id', '=', session).groupBy('item_id').execute()).map((r) => [r.item_id, Number(r.q)]));
    const version = async (session: number) => (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;

    /** A checked-in adjustment visit with an open session, as the assistant leaves it for the doctor. */
    const drafted = async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        const stage = await w.openStage(patient);
        const start = new Date(Date.now() + 600_000);
        const r = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, stage_instance_id: stage.id, appointment_type_id: typeId, clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1200_000), status: 'confirmed' }).executeTakeFirstOrThrow();
        await changeStatus(await w.user(w.reception), Number(r.insertId), 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).id;
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        return openSession(await w.user(w.assistant), visit, treatment);
    };

    beforeAll(async () => {
        w = await World.build();
        const fin = await w.user(w.finance);
        const item = (name: string, unit: string) => saveItem(fin, null, { name, category: 'other', usage_unit: unit, purchase_unit: 'جعبه', per_purchase: 10 });
        bracket = await item('براکت متال', 'عدد');
        wire = await item('وایر نایتی ۰۱۶', 'عدد');
        retractor = await item('رتراکتور گونه', 'عدد');
        gloves = await item('دستکش', 'جفت');
        typeId = await w.typeId('adjustment');
        await saveRule(fin, null, { source: 'action', action_code: 'bond', conditions: [{ field: 'bracket', value: 'metal' }], item_id: bracket, qty: 1, qty_mode: 'per_tooth' });
        await saveRule(fin, null, { source: 'action', action_code: 'wire', conditions: [{ field: 'material', value: 'niti' }, { field: 'size', value: 'r016' }], item_id: wire, qty: 1, qty_mode: 'per_jaw' });
        await saveRule(fin, null, { source: 'kit', appointment_type_id: typeId, item_id: retractor, qty: 1 });
        // The kit also names the wire: an action that took a wire must not take it twice.
        await saveRule(fin, null, { source: 'kit', appointment_type_id: typeId, item_id: wire, qty: 1 });
        await saveRule(fin, null, { source: 'kit', appointment_type_id: typeId, item_id: gloves, qty: 1 });
    });

    it('matches actions by code and field values, and counts per tooth or per jaw', () => {
        const bond = { code: 'bond', details: { bracket: 'metal', teeth: [11, 12, 21] } };
        expect(ruleMatches({ action_code: 'bond', conditions: [{ field: 'bracket', value: 'metal' }] }, bond)).toBe(true);
        expect(ruleMatches({ action_code: 'bond', conditions: [{ field: 'bracket', value: 'ceramic' }] }, bond)).toBe(false);
        expect(ruleQty({ qty: 1, qty_mode: 'per_tooth' }, bond.details)).toBe(3);
        expect(ruleQty({ qty: 1, qty_mode: 'per_jaw' }, { jaw: 'both' })).toBe(2);
        expect(ruleQty({ qty: 1, qty_mode: 'per_jaw' }, {})).toBe(0);
        const items = new Map([[1, { name: 'x', usage_unit: 'عدد' }], [2, { name: 'y', usage_unit: 'عدد' }]]);
        const rules = [
            { id: 1, source: 'action' as const, action_code: 'bond', conditions: [], appointment_type_id: null, item_id: 1, qty: 1, qty_mode: 'per_tooth' as const, is_active: true, item: { name: 'x', usage_unit: 'عدد' } },
            { id: 2, source: 'kit' as const, action_code: null, conditions: [], appointment_type_id: 7, item_id: 1, qty: 5, qty_mode: 'fixed' as const, is_active: true, item: { name: 'x', usage_unit: 'عدد' } },
        ];
        expect(planUse([bond], rules, 7, [{ item_id: 2, qty: 1 }], items)).toEqual([
            { item_id: 1, name: 'x', usage_unit: 'عدد', qty: 3, source: 'action' },
            { item_id: 2, name: 'y', usage_unit: 'عدد', qty: 1, source: 'manual' },
        ]);
    });

    it('takes nothing while a draft, then at the signature the action\'s, the kit\'s and the hand entries, once', async () => {
        const session = await drafted();
        const assistant = await w.user(w.assistant);
        await addAction(assistant, session, { code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r016' } });
        await addExtra(assistant, session, { item_id: gloves, qty: 1, note: 'پاره شد' });
        expect(await sessionStock(session)).toEqual({});
        const plan = await sessionPlan(w.clinicId, session);
        expect(plan.map((l) => [l.item_id, l.qty, l.source]).sort()).toEqual([[wire, 2, 'action'], [retractor, 1, 'kit'], [gloves, 1, 'kit'], [gloves, 1, 'manual']].sort());
        await signSession(await w.user(w.owner), session, { version: await version(session), outcome: 'continue' });
        expect(await sessionStock(session)).toEqual({ [wire]: -2, [retractor]: -1, [gloves]: -2 });
        // A hand entry after the signature corrects the stock at once, and taking it back returns it.
        const extra = (await db().selectFrom('session_usage_extras').select('id').where('session_id', '=', session).executeTakeFirstOrThrow()).id;
        await removeExtra(assistant, extra);
        expect((await sessionStock(session))[gloves]).toBe(-1);
        expect(await db().selectFrom('stock_moves').select('kind').where('ref_id', '=', session).where('ref_type', '=', 'session').where('kind', '=', 'use_return').execute()).toHaveLength(1);
    });

    it('corrects the stock when an amendment changes what was done', async () => {
        const session = await drafted();
        const assistant = await w.user(w.assistant);
        const action = await addAction(assistant, session, { code: 'bond', details: { jaw: 'upper', teeth: [11, 12, 13, 21], bracket: 'metal' } });
        await signSession(await w.user(w.owner), session, { version: await version(session), outcome: 'continue' });
        expect((await sessionStock(session))[bracket]).toBe(-4);
        await amendSession(await w.user(w.owner), session, { reason: 'دو دندان اشتباه ثبت شد' });
        await removeAction(assistant, action);
        await addAction(assistant, session, { code: 'bond', details: { jaw: 'upper', teeth: [11, 21], bracket: 'metal' } });
        await signSession(await w.user(w.owner), session, { version: await version(session) });
        expect((await sessionStock(session))[bracket]).toBe(-2);
    });

    it('takes stock by hand outside a session with what it was for, and keeps rules to the clinic', async () => {
        const assistant = await w.user(w.assistant);
        const place = (await db().selectFrom('inventory_locations').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await expect(useByHand(assistant, { item_id: gloves, location_id: place, qty: 5 })).rejects.toMatchObject({ errors: { note: expect.any(String) } });
        await useByHand(assistant, { item_id: gloves, location_id: place, qty: 5, note: 'ضدعفونی' });
        expect(await db().selectFrom('stock_moves').select('qty').where('ref_type', '=', 'manual').execute()).toEqual([{ qty: -5 }]);
        const other = await w.user(w.otherOwner, w.otherClinicId);
        await expect(saveRule(other, null, { source: 'action', action_code: 'bond', item_id: bracket, qty: 1 })).rejects.toMatchObject({ errors: { item_id: expect.any(String) } });
        expect((await (await w.as(w.assistant)).post('/inventory/rules', { source: 'action', action_code: 'bond', item_id: bracket, qty: 1 })).status).toBe(403);
    });

    it('adds a pack by its barcode at the unit, and shows the microphone only where the clinic chose dictation', async () => {
        const fin = await w.user(w.finance);
        const kit = await saveItem(fin, null, { name: 'کیت باندینگ', category: 'other', usage_unit: 'عدد', purchase_unit: 'جعبه', per_purchase: 10, barcodes: [{ code: 'BOND-BOX', unit: 'purchase' }, { code: 'BOND-1', unit: 'usage' }] });
        const session = await drafted();
        const assistant = await w.as(w.assistant);
        expect((await assistant.post(`/sessions/${session}/usage`, { barcode: 'BOND-BOX' })).status).toBe(303);
        expect((await assistant.post(`/sessions/${session}/usage`, { barcode: 'BOND-1', qty: 2 })).status).toBe(303);
        const extras = await db().selectFrom('session_usage_extras').select(['item_id', 'qty']).where('session_id', '=', session).orderBy('id').execute();
        // The box's code is ten pieces; a typed quantity wins over the pack size.
        expect(extras.map((e) => [e.item_id, Number(e.qty)])).toEqual([[kit, 10], [kit, 2]]);
        const unknown = await assistant.post(`/sessions/${session}/usage`, { barcode: 'NOPE' });
        expect(unknown.status).toBe(422);
        expect(unknown.body.errors.barcode).toContain('بارکد');
        expect((await (await w.as(w.otherOwner)).post(`/sessions/${session}/usage`, { barcode: 'BOND-BOX' })).status).toBe(404);

        const owner = await w.as(w.owner);
        expect((await owner.page(`/sessions/${session}`)).body.props.dictation).toBe(false);
        await setPolicy(w.clinicId, 'clinic', 0, 'clinical.voice_dictation', 'on', w.owner.id);
        expect((await owner.page(`/sessions/${session}`)).body.props.dictation).toBe(true);
    });
});
