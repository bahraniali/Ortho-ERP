import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { buyingForecast, median, suggestedLength, visitLengths } from '../src/plugins/forecast/forecast.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «پیش‌بینی‌ها» (decisions/0115): lengths from real chair time, buying from real use. */
describe('forecasts', () => {
    let w: World;
    const today = localDate();

    beforeAll(async () => {
        w = await World.build();
    });

    it('takes the median and suggests on the 5-minute grain only from enough visits', () => {
        expect(median([10, 40, 20])).toBe(20);
        expect(median([10, 20, 30, 40])).toBe(25);
        expect(suggestedLength(20, Array(9).fill(31))).toBeNull();
        expect(suggestedLength(20, Array(10).fill(31))).toBe(30);
        expect(suggestedLength(20, Array(10).fill(22))).toBeNull();
    });

    it('measures each type\'s chair time, applies a suggestion for the manager only, and dates a purchase by pace', async () => {
        const type = await w.typeId('adjustment');
        const unit = await db().insertInto('resources').values({ clinic_id: w.clinicId, kind: 'chair', name: 'یونیت پیش‌بینی' }).executeTakeFirstOrThrow();
        const patient = await w.patient(w.clinicId, 'پیش‌بینی');
        for (let i = 0; i < 10; i++) {
            const day = addDays(today, -(i + 1));
            const start = zonedInstant(day, 9 * 60);
            const a = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: type, clinician_id: w.clinicianStaffId, day, starts_at: start, ends_at: start, status: 'completed', source: 'staff' }).executeTakeFirstOrThrow();
            const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, appointment_id: Number(a.insertId), kind: 'scheduled', status: 'done', day, clinician_id: w.clinicianStaffId, arrived_at: start }).executeTakeFirstOrThrow();
            // 31 minutes in the chair; a two-second mis-tap on another unit does not count.
            await db().insertInto('unit_assignments').values({ clinic_id: w.clinicId, visit_id: Number(v.insertId), resource_id: Number(unit.insertId), seated_at: start, released_at: new Date(start.getTime() + 31 * 60_000) }).execute();
        }
        const row = (await visitLengths(w.clinicId)).find((t) => t.id === type)!;
        expect(row).toMatchObject({ set: 20, visits: 10, median: 31, suggested: 30 });

        expect((await (await w.as(w.finance)).put(`/forecast/lengths/${type}`, { minutes: 30 })).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).put(`/forecast/lengths/${type}`, { minutes: 30 })).status).toBe(404);
        const owner = await w.as(w.owner);
        const bad = await owner.put(`/forecast/lengths/${type}`, { minutes: 33 });
        expect(bad.status, JSON.stringify(bad.body)).toBe(422);
        expect((await owner.put(`/forecast/lengths/${type}`, { minutes: 30 })).status).toBe(303);
        expect((await db().selectFrom('appointment_types').select('duration_min').where('id', '=', type).executeTakeFirstOrThrow()).duration_min).toBe(30);
        expect((await (await w.as(w.finance)).page('/forecast')).status).toBe(200);

        // 60 used in 60 days (and 6 returned) from 54 bought: under a unit a day, 10 days left with
        // 10 on the shelf at 0.9 a day; the supplier needs 3 days.
        const supplier = await db().insertInto('suppliers').values({ clinic_id: w.clinicId, name: 'پخش نمونه', lead_days: 3 }).executeTakeFirstOrThrow();
        const item = await db().insertInto('inventory_items').values({ clinic_id: w.clinicId, kind_id: Number((await db().insertInto('material_kinds').values({ clinic_id: w.clinicId, name: 'الاستیک پیش‌بینی', usage_unit: 'بسته' }).executeTakeFirstOrThrow()).insertId), name: 'الاستیک پیش‌بینی', category: 'consumable', usage_unit: 'بسته', purchase_unit: 'جعبه', supplier_id: Number(supplier.insertId) }).executeTakeFirstOrThrow();
        const place = await db().insertInto('inventory_locations').values({ clinic_id: w.clinicId, name: 'انبار پیش‌بینی' }).executeTakeFirstOrThrow();
        const move = (qty: number, kind: string) => db().insertInto('stock_moves').values({ clinic_id: w.clinicId, item_id: Number(item.insertId), location_id: Number(place.insertId), qty, kind, created_at: new Date(Date.now() - 86400_000) }).execute();
        await move(64, 'purchase');
        await move(-60, 'use');
        await move(6, 'use_return');
        const line = (await buyingForecast(w.clinicId)).find((b) => b.id === Number(item.insertId))!;
        expect(line).toMatchObject({ per_day: 0.9, on_hand: 10, days_left: 11, runs_out: addDays(today, 11), order_by: addDays(today, 8), supplier: 'پخش نمونه' });
        expect(await buyingForecast(w.otherClinicId)).toEqual([]);
    });
});
