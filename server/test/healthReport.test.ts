import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { clinicHealthMetrics, reportClinicHealth } from '../src/domain/system/healthReport.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** The clinic's daily counts to Core's «سلامت مشتری‌ها» (decisions/0114): counts only, once a day. */
describe('clinic health report', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const today = localDate();

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(config.core as { url: string; clientId: string; clientSecret: string }, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
    });

    it('counts the clinic\'s work and sends it once a day, for clinics with a wallet only', async () => {
        const patient = await w.patient(w.clinicId, 'سلامت');
        await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'walk_in', status: 'done', day: addDays(today, -2), arrived_at: zonedInstant(addDays(today, -2), 600) }).execute();
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: addDays(today, 3), starts_at: zonedInstant(addDays(today, 3), 600), ends_at: zonedInstant(addDays(today, 3), 620), status: 'confirmed', source: 'staff' }).execute();
        await db().insertInto('tasks').values({ clinic_id: w.clinicId, title: 'کار دیروز', due_at: new Date(Date.now() - 86400_000) }).execute();

        const m = await clinicHealthMetrics(w.clinicId);
        expect(m).toMatchObject({ days_since_activity: 0, visits_7d: 1, appointments_next_7d: 1, tasks_overdue: 1 });
        expect(Object.values(m).every((v) => Number.isInteger(v) && v >= 0)).toBe(true);

        expect(await reportClinicHealth()).toBe(1);
        expect(core.api.health).toHaveLength(1);
        expect(core.api.health[0].metrics.visits_7d).toBe(1);
        // Nothing but counts: no name of the patient anywhere in what was sent.
        expect(JSON.stringify(core.api.health)).not.toContain('سلامت');
        // The second tick that day sends nothing; the other clinic (no wallet) never did.
        expect(await reportClinicHealth()).toBe(0);
        expect(core.api.health).toHaveLength(1);
    });
});
