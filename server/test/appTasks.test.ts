import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { syncAppTasks } from '../src/domain/app/appTasks.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
// After index.js, which registers every fake file.
import { fakePatientMessage, seedInbox } from '../src/domain/lab/fake/inbox.js';
import { fakeIncidentReport } from '../src/domain/lab/fake/incidents.js';
import { World } from './world.js';

/** The app's reports, unanswered chats and unreviewed photo sets as tasks, once each (decisions/0110, 0320). */
describe('patient-app tasks', () => {
    let w: World;
    const appTasks = () => db().selectFrom('tasks').select(['id', 'title', 'source_ref', 'status', 'patient_id']).where('source', '=', 'app').where('clinic_id', '=', w.clinicId).orderBy('id').execute();

    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        seedInbox();
    });

    it('opens one task per open report, per unanswered chat and per unreviewed photo set, however often it runs', async () => {
        await syncAppTasks(new Date(), { force: true });
        await syncAppTasks(new Date(), { force: true });
        const tasks = await appTasks();
        expect(tasks.map((t) => t.source_ref).sort()).toEqual(['incident:1', 'incident:2', 'messages:101', 'messages:102', 'photos:2', 'photos:3'].sort());
        expect(tasks.find((t) => t.source_ref === 'incident:1')!.title).toContain('سیم آزاردهنده');
    });

    it('gives a photo set to the clinicians and closes it once reviewed (decisions/0320)', async () => {
        const photo = await db().selectFrom('tasks').select(['assignee_role', 'link', 'status']).where('clinic_id', '=', w.clinicId).where('source_ref', '=', 'photos:3').executeTakeFirstOrThrow();
        expect(photo).toEqual({ assignee_role: 'clinician', link: '/app/photos', status: 'open' });
        const me = await w.as(w.owner);
        expect((await me.put('/app/photos/sets/3', { review: 'ok' })).status).toBeLessThan(400);
        await syncAppTasks(new Date(), { force: true });
        expect((await appTasks()).find((t) => t.source_ref === 'photos:3')!.status).toBe('done');
    });

    it('closes the task when the lab no longer lists it, and does not reopen one closed by hand', async () => {
        const me = await w.as(w.owner);
        expect((await me.put('/app/incidents/2', { status: 'closed' })).status).toBeLessThan(400);
        const byHand = (await appTasks()).find((t) => t.source_ref === 'incident:1')!;
        await db().updateTable('tasks').set({ status: 'done', done_at: new Date() }).where('id', '=', byHand.id).execute();
        await syncAppTasks(new Date(), { force: true });
        const tasks = await appTasks();
        expect(tasks.find((t) => t.source_ref === 'incident:2')!.status).toBe('done');
        expect(tasks.filter((t) => t.source_ref === 'incident:1')).toHaveLength(1);

        const fresh = fakeIncidentReport(w.clinicId, 102, 'bracket_loose', 'urgent');
        fakePatientMessage(w.clinicId, 102, 'سلام');
        await syncAppTasks(new Date(), { force: true });
        const refs = (await appTasks()).filter((t) => t.status === 'open').map((t) => t.source_ref);
        expect(refs).toEqual(expect.arrayContaining([`incident:${fresh.id}`, 'messages:102']));
    });

    it('asks the lab only every five minutes', async () => {
        expect(await syncAppTasks(new Date('2026-11-01T10:03:00Z'))).toBe(0);
    });
});
