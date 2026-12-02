import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { addAction, openSession, signSession } from '../src/domain/clinical/sessions.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { chooseBrands, defaultOrder, saveDefaultBrand, targetKinds } from '../src/domain/inventory/brands.js';
import { clinicLocations, itemOf, saveItem } from '../src/domain/inventory/items.js';
import { mergeKinds } from '../src/domain/inventory/kinds.js';
import { recordMoves } from '../src/domain/inventory/ledger.js';
import { saveRule, sessionPlan } from '../src/domain/inventory/usage.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Default brands of a «نوع ماده» in five levels, and the brand a session takes (decisions/0216). */
describe('default brands', () => {
    let w: World;
    let owner: AuthUser;
    let kind: number;
    let a: number;
    let b: number;
    let c: number;
    let service: number;
    let typeId: number;

    const stock = async (item: number, qty: number, expires: string | null) => {
        const place = (await clinicLocations(w.clinicId))[0].id;
        await recordMoves(db(), w.clinicId, null, [{ item_id: item, location_id: place, qty, kind: 'purchase', unit_cost: 1000, expires_on: expires, ref_type: 'manual', ref_id: null }]);
    };
    const choose = async (staffId: number | null) => (await chooseBrands(db(), w.clinicId, { staffId, serviceId: service }, [kind])).get(kind)!;
    const sessionStock = async (session: number) => Object.fromEntries((await db().selectFrom('stock_moves').select(['item_id', 'qty']).where('ref_type', '=', 'session').where('ref_id', '=', session).execute()).map((r) => [r.item_id, Number(r.qty)]));

    /** A checked-in adjustment visit with an open session of an orthodontic treatment. */
    const drafted = async () => {
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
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
        owner = await w.user(w.owner);
        service = await w.serviceId('ortho_fixed');
        typeId = await w.typeId('adjustment');
        const item = (name: string) => saveItem(owner, null, { name, category: 'bonding', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 1 });
        [a, b, c] = [await item('باندینگ الف'), await item('باندینگ ب'), await item('باندینگ ج')];
        kind = (await itemOf(w.clinicId, a)).kind.id;
        await mergeKinds(owner, kind, { kind_ids: [(await itemOf(w.clinicId, b)).kind.id, (await itemOf(w.clinicId, c)).kind.id], name: 'باندینگ' });
        await stock(a, 10, '2027-06-01');
        await stock(b, 10, '2027-01-01');
        await stock(c, 10, null);
        // The adjustment visit's kit names brand «الف»: it stands for the kind.
        await saveRule(owner, null, { source: 'kit', appointment_type_id: typeId, item_id: a, qty: 1 });
    });

    it('orders the levels: doctor + treatment, doctor, treatment and its categories, clinic', () => {
        const rows = [
            { kind_id: 1, staff_id: 0, target: 'category' as const, target_id: 7, item_id: 30 },
            { kind_id: 1, staff_id: 5, target: 'all' as const, target_id: 0, item_id: 20 },
            { kind_id: 1, staff_id: 5, target: 'service' as const, target_id: 9, item_id: 10 },
            { kind_id: 1, staff_id: 0, target: 'service' as const, target_id: 9, item_id: 25 },
        ];
        expect(defaultOrder(rows, 40, { staffId: 5, serviceId: 9 }, [7])).toEqual([10, 20, 25, 30, 40]);
        expect(defaultOrder(rows, 40, { staffId: 6, serviceId: 9 }, [7])).toEqual([25, 30, 40]);
        expect(defaultOrder(rows, null, { staffId: null, serviceId: null }, [])).toEqual([]);
    });

    it('takes the first default in stock, else the brand that expires first, and says which default was missing', async () => {
        // No default: the brand in stock that expires first.
        expect(await choose(w.clinicianStaffId)).toMatchObject({ item_id: b, missing_default: null });
        await saveDefaultBrand(owner, { kind_id: kind, item_id: c });
        expect((await choose(w.clinicianStaffId)).item_id).toBe(c);
        await saveDefaultBrand(owner, { kind_id: kind, target: 'service', target_id: service, item_id: a });
        expect((await choose(w.clinicianStaffId)).item_id).toBe(a);
        await saveDefaultBrand(owner, { kind_id: kind, staff_id: w.clinicianStaffId, item_id: b });
        expect((await choose(w.clinicianStaffId)).item_id).toBe(b);
        expect((await choose(null)).item_id).toBe(a);
        await saveDefaultBrand(owner, { kind_id: kind, staff_id: w.clinicianStaffId, target: 'service', target_id: service, item_id: c });
        expect((await choose(w.clinicianStaffId)).item_id).toBe(c);

        // A default with no stock passes to the next one in stock and says so.
        await stock(c, -10, null);
        expect(await choose(w.clinicianStaffId)).toMatchObject({ item_id: b, missing_default: 'باندینگ ج' });
        await stock(c, 10, null);

        // The treatment's «مواد» tab shows what is set there and what it would inherit.
        const [row] = await targetKinds(w.clinicId, 'service', service, [a]);
        expect(row).toMatchObject({ kind: { id: kind, name: 'باندینگ' }, own: { 0: a, [w.clinicianStaffId]: c }, inherited: { item_id: c, from: { level: 'clinic' } } });
        expect(row.brands.map((x) => x.id).sort()).toEqual([a, b, c].sort());
        await expect(saveDefaultBrand(owner, { kind_id: kind, item_id: 999_999 })).rejects.toMatchObject({ errors: { item_id: expect.any(String) } });
    });

    it('freezes a session\'s brand at its signature, and lets the chair pick another one', async () => {
        const session = await drafted();
        const [line] = (await sessionPlan(w.clinicId, session)).filter((l) => l.source === 'kit' && l.kind_id === kind);
        expect(line).toMatchObject({ item_id: c, brand: { kind: 'باندینگ', picked: false } });
        // The chair picks «الف» before the signature.
        const assistant = await w.as(w.assistant);
        expect((await assistant.post(`/sessions/${session}/brands`, { item_id: a })).status).toBe(303);
        await addAction(await w.user(w.assistant), session, { code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r016' } });
        await signSession(owner, session, { version: (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version, outcome: 'continue' });
        expect((await sessionStock(session))[a]).toBe(-1);
        // A later change of defaults never switches a signed session's brand; a pick after it moves the stock.
        await saveDefaultBrand(owner, { kind_id: kind, staff_id: w.clinicianStaffId, target: 'service', target_id: service, item_id: b });
        expect((await sessionPlan(w.clinicId, session)).find((l) => l.kind_id === kind)?.item_id).toBe(a);
        expect((await assistant.post(`/sessions/${session}/brands`, { item_id: b })).status).toBe(303);
        const moves = await sessionStock(session);
        expect([moves[a], moves[b]]).toEqual([1, -1]);
    });

    it('keeps another clinic out', async () => {
        const other = await w.user(w.otherOwner, w.otherClinicId);
        await expect(saveDefaultBrand(other, { kind_id: kind, item_id: a })).rejects.toMatchObject({ errors: { kind_id: expect.any(String) } });
        const session = await drafted();
        expect((await (await w.as(w.otherOwner)).post(`/sessions/${session}/brands`, { item_id: a })).status).toBe(404);
    });
});
