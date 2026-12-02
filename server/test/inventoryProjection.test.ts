import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { clinicLocations, itemOf, saveItem } from '../src/domain/inventory/items.js';
import { mergeKinds, saveKind } from '../src/domain/inventory/kinds.js';
import { recordMoves } from '../src/domain/inventory/ledger.js';
import { projectedStock } from '../src/domain/inventory/projection.js';
import { saveRule } from '../src/domain/inventory/usage.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

/** Booked visits reserve their kit; a critical shortage stops a booking, any other warns (decisions/0098). */
describe('stock at booking', () => {
    let w: World;
    let gloves: number;
    let bonding: number;
    let type: number;
    const day = nextWeekday(0);
    const later = addDays(day, 7);

    const errorOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };

    beforeAll(async () => {
        w = await World.build();
        const fin = await w.user(w.finance);
        const main = (await clinicLocations(w.clinicId))[0].id;
        gloves = await saveItem(fin, null, { name: 'دستکش', category: 'other', usage_unit: 'جفت', purchase_unit: 'جعبه', per_purchase: 50 });
        bonding = await saveItem(fin, null, { name: 'باندینگ', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 5 });
        // «حیاتی» belongs to the kind, all its brands together (decisions/0217).
        const kind = (await itemOf(w.clinicId, bonding)).kind;
        await saveKind(await w.user(w.owner), kind.id, { name: kind.name, is_critical: true });
        type = await w.typeId('consult');
        await saveRule(fin, null, { source: 'kit', appointment_type_id: type, item_id: gloves, qty: 1 });
        await saveRule(fin, null, { source: 'kit', appointment_type_id: type, item_id: bonding, qty: 1 });
        await recordMoves(db(), w.clinicId, null, [
            { item_id: gloves, location_id: main, qty: 1, kind: 'purchase', unit_cost: 1000, ref_type: 'purchase', ref_id: null },
            { item_id: bonding, location_id: main, qty: 2, kind: 'purchase', unit_cost: 9000, ref_type: 'purchase', ref_id: null },
        ]);
    });

    it('warns on an ordinary shortage and stops a critical one unless an allowed role gives a reason', async () => {
        const reception = await w.user(w.reception);
        const book = async (start: string, extra: object = {}, user = reception) => bookAppointment(user, { patient_id: await w.patient(), appointment_type_id: type, day: later, start, ...extra });

        expect((await book('09:00')).warnings).toEqual([]);
        const second = await book('10:00');
        expect(second.warnings[0]).toMatch(/دستکش/);

        expect((await errorOf(book('11:00'))).override_reason).toMatch(/باندینگ/);
        // Reception may not pass a stock rule by default: the doctor and the owner decide.
        expect((await errorOf(book('11:00', { override_reason: 'باندینگ امانی از مطب کناری' }))).override_reason).toMatch(/اجازه/);
        const { id } = await book('11:00', { override_reason: 'باندینگ امانی از مطب کناری' }, await w.user(w.owner));
        const logged = await db().selectFrom('audit_logs').select('data').where('action', '=', 'appointment.override').where('subject_id', '=', id).executeTakeFirstOrThrow();
        expect(readJson<{ kinds: string[] }>(logged.data, { kinds: [] }).kinds).toContain('stock');

        expect((await projectedStock(w.clinicId)).get(gloves)).toEqual({ item_id: gloves, on_hand: 1, reserved: 3, projected: -2 });
    });

    it('counts only the visits up to the new one\'s day, and frees a cancelled visit\'s kit', async () => {
        const reception = await w.user(w.reception);
        // An earlier visit is not short: the bookings above come a week after it.
        const early = await bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: type, day, start: '09:00' });
        expect(early.warnings).toEqual([]);
        await db().updateTable('appointments').set({ status: 'cancelled_by_clinic' }).where('id', '=', early.id).execute();
        expect((await projectedStock(w.clinicId)).get(bonding)).toMatchObject({ reserved: 3, projected: -1 });
    });

    it('stops nothing while another brand of a critical kind is on the shelf', async () => {
        const fin = await w.user(w.finance);
        const other = await saveItem(fin, null, { name: 'باندینگ دوم', category: 'other', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 5 });
        await mergeKinds(await w.user(w.owner), (await itemOf(w.clinicId, bonding)).kind.id, { kind_ids: [(await itemOf(w.clinicId, other)).kind.id] });
        await recordMoves(db(), w.clinicId, null, [{ item_id: other, location_id: (await clinicLocations(w.clinicId))[0].id, qty: 10, kind: 'purchase', unit_cost: 9000, ref_type: 'purchase', ref_id: null }]);
        const booked = await bookAppointment(await w.user(w.reception), { patient_id: await w.patient(), appointment_type_id: type, day: later, start: '12:00' });
        expect(booked.warnings.join(' ')).not.toMatch(/باندینگ/);
    });
});
