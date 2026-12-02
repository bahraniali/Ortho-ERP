import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { daySchedule } from '../src/domain/scheduling/calendar.js';
import { typeBranches, visitBranch } from '../src/domain/scheduling/visitBranches.js';
import { localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** The calendar's branch filter: each visit and doctor with its branch (decisions/0206). */
describe('calendar branches', () => {
    let w: World;
    const today = localDate();
    let minute = 8 * 60;
    const book = async (typeId: number) => {
        minute += 30;
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: await w.patient(), clinician_id: w.clinicianStaffId, appointment_type_id: typeId, day: today, starts_at: zonedInstant(today, minute), ends_at: zonedInstant(today, minute + 20), status: 'confirmed', source: 'staff' })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    };

    beforeAll(async () => {
        w = await World.build();
    });

    it('gives a type the branch of the services that list it, and «عمومی» to a type no service lists', async () => {
        const loose = Number((await db().insertInto('appointment_types').values({ clinic_id: w.clinicId, code: 'loose', name: 'آزاد', duration_min: 15 }).executeTakeFirstOrThrow()).insertId);
        const byType = await typeBranches(w.clinicId);
        expect(byType.get(await w.typeId('adjustment'))).toBe('ortho');
        expect(byType.get(loose)).toBe('general');
    });

    it('prefers the treatment\'s branch over the type\'s', () => {
        expect(visitBranch('endo', 1, new Map([[1, 'ortho']]))).toBe('endo');
        expect(visitBranch(null, 1, new Map([[1, 'ortho']]))).toBe('ortho');
        expect(visitBranch(null, 2, new Map())).toBe('general');
    });

    it('shows each visit\'s branch and only the branches the clinic has', async () => {
        const visit = await book(await w.typeId('adjustment'));
        const day = await daySchedule(w.clinicId, today);
        expect(day.appointments.find((a) => a.id === visit)!.branch).toBe('ortho');
        expect(day.branches.map((b) => b.value)).toContain('ortho');
        expect(new Set(day.branches.map((b) => b.value)).size).toBe(day.branches.length);
    });
});
