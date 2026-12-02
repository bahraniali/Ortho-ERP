import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { writtenLate } from '../src/domain/clinical/sessions.js';
import { doctorCompleteness } from '../src/domain/completion/completeness.js';
import { runCompletionNudges } from '../src/domain/completion/nudges.js';
import { recordVisit } from '../src/domain/completion/visitWizard.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** The end-of-day reminder, the escalation, «ثبت با تأخیر» and completeness per doctor (decisions/0085). */
describe('completion reminders and completeness', () => {
    let w: World;
    const today = localDate();
    const at = (day: string, hour: number) => zonedInstant(day, hour * 60);
    const tasks = () => db().selectFrom('tasks').select(['id', 'title', 'assignee_staff_id', 'assignee_role', 'status']).where('clinic_id', '=', w.clinicId).where('source', '=', 'completion').orderBy('id').execute();
    let old: number;

    beforeAll(async () => {
        w = await World.build();
        const p = await w.patient();
        const visit = async (day: string) => Number((await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: p, kind: 'walk_in', status: 'done', day, clinician_id: w.clinicianStaffId, arrived_at: at(day, 10) }).executeTakeFirstOrThrow()).insertId);
        await visit(today);
        old = await visit(addDays(today, -10));
    });

    it('reminds each doctor once after the clinic hour, and the manager once about old gaps', async () => {
        expect(await runCompletionNudges(at(today, 12))).toBe(0); // before 20:00
        expect(await runCompletionNudges(at(today, 21))).toBe(2);
        expect(await runCompletionNudges(at(today, 22))).toBe(0); // once
        const [day, escalation] = await tasks();
        expect(day).toMatchObject({ assignee_staff_id: w.clinicianStaffId, title: expect.stringContaining('۱ ویزیت بدون کار درمانی') });
        expect(escalation).toMatchObject({ assignee_role: 'owner', title: expect.stringContaining('۷ روز') });
        // Both also reach the bell of the owner, who is this clinic's doctor (decisions/0101).
        const bell = await db().selectFrom('notifications').select(['event', 'title']).where('staff_id', '=', w.clinicianStaffId).orderBy('id').execute();
        expect(bell.map((n) => n.event)).toEqual(['completion.day_end', 'completion.escalation']);
        expect(bell[0].title).toContain('۱ ویزیت بدون کار درمانی');
        // The next day the old gap is still there, but the manager's task is still open: no repeat.
        expect(await runCompletionNudges(at(addDays(today, 1), 21))).toBe(0);
        await db().updateTable('tasks').set({ status: 'done' }).where('id', '=', escalation.id).execute();
        expect(await runCompletionNudges(at(addDays(today, 2), 21))).toBe(1);
    });

    it('stays quiet when the clinic switches reminders off', async () => {
        await setPolicy(w.clinicId, 'clinic', 0, 'completion.reminders', { mode: 'off', hour: 20, escalate_days: 7 }, w.owner.id);
        await db().updateTable('tasks').set({ status: 'done' }).where('clinic_id', '=', w.clinicId).execute();
        expect(await runCompletionNudges(at(addDays(today, 3), 21))).toBe(0);
    });

    it('marks a visit written on a later day and counts it in the doctor’s completeness', async () => {
        expect(writtenLate(today, [{ created_at: at(today, 11) }])).toBe(false);
        expect(writtenLate(addDays(today, -1), [{ created_at: at(today, 11) }])).toBe(true);
        expect(writtenLate(today, [])).toBe(false);
        await recordVisit(await w.user(w.owner), old, { mode: 'note', text: 'کنترل ماهانه' });
        const [line] = await doctorCompleteness(await w.user(w.owner));
        expect(line).toMatchObject({ staff_id: w.clinicianStaffId, visits: 2, recorded: 1, signed: 0, late: 1, percent: 0 });
        expect(await doctorCompleteness(await w.user(w.reception))).toEqual([]);
        const session = await db().selectFrom('clinical_sessions').select('id').where('visit_id', '=', old).executeTakeFirstOrThrow();
        const page = await (await w.as(w.owner)).get(`/sessions/${session.id}`).set('X-Inertia', 'true');
        expect(page.body.props.session.late).toBe(true);
    });
});
