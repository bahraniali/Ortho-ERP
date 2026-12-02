import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { checksOf, dueChecks } from '../src/domain/clinical/retention.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { runNotificationWatch } from '../src/domain/notifications/watch.js';
import { addDays, addMonths, localDate } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** «نگهدارنده و فراخوان بلندمدت» (decisions/0108). */
describe('retention', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        const core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(config.core as { url: string; clientId: string; clientSecret: string }, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
    });

    it('counts months to the calendar day, and the last day of a shorter month', () => {
        expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
        expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
        expect(checksOf('2026-01-10', [6, 1], new Map([[0, { status: 'done', done_on: '2026-02-11' }]])).map((c) => [c.months, c.due_on, c.status])).toEqual([[1, '2026-02-10', 'done'], [6, '2026-07-10', 'due']]);
    });

    it('starts a plan with the clinic schedule, reminds a week ahead once, and stops after the check', async () => {
        const patient = await w.patient(w.clinicId, 'رها');
        await db().updateTable('patients').set({ mobile: '09351119001' }).where('id', '=', patient).execute();
        const owner = await w.as(w.owner);
        // Started a month less five days ago: the 1-month check is five days ahead.
        const started = addDays(addMonths(localDate(), -1), 5);
        expect((await owner.post(`/patients/${patient}/retention`, { upper_kind: 'removable', lower_kind: 'fixed', started_on: started })).status).toBe(303);
        const plan = (await owner.page(`/patients/${patient}`)).body.props.retention.plan;
        expect(plan.months).toEqual([1, 3, 6, 12, 24]);

        await runNotificationWatch();
        await runNotificationWatch();
        const recalls = () => db().selectFrom('notifications').select('dedupe_key').where('event', '=', 'retention.recall').where('recipient', '=', `p:${patient}`).execute();
        expect(await recalls()).toEqual([{ dedupe_key: `retention:${plan.id}:0` }]);
        expect((await dueChecks(w.clinicId, addDays(localDate(), 14))).map((c) => c.patient_id)).toContain(patient);

        expect((await owner.post(`/retention/${plan.id}/checks`, { seq: 0, status: 'done' })).status).toBe(303);
        expect((await owner.post(`/retention/${plan.id}/checks`, { seq: 0, status: 'done' })).status).toBe(422);
        expect((await dueChecks(w.clinicId, addDays(localDate(), 14))).map((c) => c.patient_id)).not.toContain(patient);

        expect((await owner.post(`/retention/${plan.id}/end`)).status).toBe(303);
        expect((await owner.page(`/patients/${patient}`)).body.props.retention.plan).toBeNull();
    });
});
