import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { runAutomation } from '../src/domain/automation/runner.js';
import { createRule, listRules, setRuleActive } from '../src/domain/automation/rules.js';
import { completeTask } from '../src/domain/tasks/tasks.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** The clinic's automation rules: «وقتی ← اگر ← آن‌وقت» and «پیگیری تا انجام» (decisions/0134). */
describe('automation rules', () => {
    let w: World;
    const DAY = 86_400_000;
    const ruleTasks = (patientId: number) => db().selectFrom('tasks').select(['id', 'title', 'status', 'assignee_role', 'source_ref']).where('patient_id', '=', patientId).where('source', '=', 'rule').orderBy('id').execute();
    const book = async (patientId: number, day: string, status = 'confirmed') =>
        Number(
            (
                await db()
                    .insertInto('appointments')
                    .values({ clinic_id: w.clinicId, patient_id: patientId, appointment_type_id: await w.typeId('adjustment'), day, starts_at: zonedInstant(day, 10 * 60), ends_at: zonedInstant(day, 10 * 60 + 20), status, source: 'staff' })
                    .executeTakeFirstOrThrow()
            ).insertId,
        );
    const addOpg = (patientId: number) => db().insertInto('documents').values({ clinic_id: w.clinicId, patient_id: patientId, kind: 'opg', title: 'OPG' }).execute();
    const opgCall = (extra: Record<string, unknown> = {}) => ({
        name: 'تماس روز قبل برای OPG',
        definition: { trigger: { kind: 'appointment_upcoming', days_before: 1 }, when: { not: { fact: 'document:opg', op: 'exists' } }, actions: [{ type: 'create_task', title: 'تماس: OPG را بیاورد', role: 'reception' }], ...extra },
    });

    beforeAll(async () => {
        w = await World.build();
    });

    it('rejects a sentence it cannot run', async () => {
        const owner = await w.user(w.owner);
        await expect(createRule(owner, { name: 'بی‌کار', definition: { trigger: { kind: 'turns_18' }, actions: [] } })).rejects.toMatchObject({ errors: { 'definition.actions': expect.any(String) } });
        await expect(createRule(owner, { name: 'بد', definition: { trigger: { kind: 'nope' }, actions: [{ type: 'create_task', title: 'x', role: 'reception' }] } })).rejects.toThrow();
    });

    it('makes a task the day before a visit only when the condition holds, once', async () => {
        const owner = await w.user(w.owner);
        const rule = await createRule(owner, opgCall());
        const without = await w.patient(w.clinicId, 'بدون OPG');
        const withOpg = await w.patient(w.clinicId, 'با OPG');
        await addOpg(withOpg);
        const tomorrow = addDays(localDate(), 1);
        await book(without, tomorrow);
        await book(withOpg, tomorrow);
        await book(without, addDays(localDate(), 5));

        await runAutomation();
        await runAutomation();
        expect(await ruleTasks(without)).toEqual([expect.objectContaining({ title: 'تماس: OPG را بیاورد', status: 'open', assignee_role: 'reception', source_ref: expect.stringMatching(/^rule:\d+:1$/) })]);
        expect(await ruleTasks(withOpg)).toEqual([]);
        const outcomes = await db().selectFrom('automation_runs').select('outcome').where('rule_id', '=', rule).orderBy('id').execute();
        expect(outcomes.map((o) => o.outcome).sort()).toEqual(['done', 'skipped']);
        await setRuleActive(owner, rule, false);
    });

    it('follows up until the goal is reached, closing its own task', async () => {
        const owner = await w.user(w.owner);
        const rule = await createRule(owner, {
            name: 'پیگیری OPG',
            definition: {
                trigger: { kind: 'document_added', document: 'consent' },
                wait_days: 7,
                actions: [{ type: 'create_task', title: 'پیگیری مدارک تشخیصی', role: 'reception' }],
                follow_up: { until: { fact: 'document:opg', op: 'exists' }, every_days: 21, max_times: 2, finally: [{ type: 'create_task', title: 'تصمیم دربارهٔ پرونده', role: 'owner' }] },
            },
        });
        const patient = await w.patient(w.clinicId, 'پیگیری');
        await db().insertInto('documents').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'consent', title: 'رضایت' }).execute();
        const start = new Date();
        await runAutomation(start);
        expect(await ruleTasks(patient)).toEqual([]);

        await runAutomation(new Date(start.getTime() + 7 * DAY + 60_000));
        const [first] = await ruleTasks(patient);
        expect(first).toMatchObject({ title: 'پیگیری مدارک تشخیصی', status: 'open' });

        // Three weeks later the call was not made: no second task stacks on the open one.
        await runAutomation(new Date(start.getTime() + 28 * DAY + 120_000));
        expect(await ruleTasks(patient)).toHaveLength(1);

        await addOpg(patient);
        await runAutomation(new Date(start.getTime() + 29 * DAY));
        expect((await ruleTasks(patient))[0].status).toBe('done');
        const run = await db().selectFrom('automation_runs').select(['status', 'outcome']).where('rule_id', '=', rule).executeTakeFirstOrThrow();
        expect(run).toEqual({ status: 'closed', outcome: 'reached' });
        await setRuleActive(owner, rule, false);
    });

    it('gives up after the last attempt with its last step', async () => {
        const owner = await w.user(w.owner);
        const rule = await createRule(owner, {
            name: 'متقاضی تازه',
            definition: {
                trigger: { kind: 'lead_created' },
                actions: [{ type: 'create_task', title: 'تماس با متقاضی', role: 'reception' }],
                follow_up: { until: { fact: 'document:opg', op: 'exists' }, every_days: 3, max_times: 2, finally: [{ type: 'create_task', title: 'متقاضی را ببندید یا ادامه دهید', role: 'owner' }] },
            },
        });
        await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'متقاضی نمونه', mobile: '09120000999' }).execute();
        const start = new Date();
        const tasks = () => db().selectFrom('tasks').select(['id', 'title', 'body', 'assignee_role']).where('source', '=', 'rule').where('patient_id', 'is', null).orderBy('id').execute();
        await runAutomation(start);
        const [call] = await tasks();
        expect(call).toMatchObject({ title: 'تماس با متقاضی', body: 'متقاضی نمونه · 09120000999' });
        await completeTask(owner, call.id);
        await runAutomation(new Date(start.getTime() + 3 * DAY + 60_000));
        expect(await tasks()).toHaveLength(2);
        await runAutomation(new Date(start.getTime() + 6 * DAY + 120_000));
        expect((await tasks()).map((t) => [t.title, t.assignee_role])).toEqual([
            ['تماس با متقاضی', 'reception'],
            ['تماس با متقاضی', 'reception'],
            ['متقاضی را ببندید یا ادامه دهید', 'owner'],
        ]);
        expect(await db().selectFrom('automation_runs').select('outcome').where('rule_id', '=', rule).executeTakeFirstOrThrow()).toEqual({ outcome: 'gave_up' });
        await setRuleActive(owner, rule, false);
    });

    it('never replays the past, even when switched back on', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'قدیمی');
        await db().insertInto('documents').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'ceph', title: 'سفالومتری', created_at: new Date(Date.now() - 3600_000) }).execute();
        const rule = await createRule(owner, { name: 'سفالومتری رسید', definition: { trigger: { kind: 'document_added', document: 'ceph' }, actions: [{ type: 'create_task', title: 'بررسی سفالومتری', role: 'clinician' }] } });
        await db().updateTable('automation_rules').set({ active_from: new Date(Date.now() + 1000) }).where('id', '=', rule).execute();
        await runAutomation();
        expect(await ruleTasks(patient)).toEqual([]);
        await setRuleActive(owner, rule, false);
        await setRuleActive(owner, rule, true);
        await runAutomation();
        expect(await ruleTasks(patient)).toEqual([]);
        expect((await listRules(owner)).find((r) => r.id === rule)).toMatchObject({ is_active: true, name: 'سفالومتری رسید' });
    });

    it('keeps rules to their clinic', async () => {
        const other = w.otherClinicId;
        const owner = await w.user(w.owner);
        const rule = await createRule(owner, { name: 'هجده', definition: { trigger: { kind: 'turns_18' }, actions: [{ type: 'create_task', title: 'قرارداد با خود بیمار', role: 'reception' }] } });
        const theirs = await w.patient(other, 'دیگری');
        const ours = await w.patient(w.clinicId, 'هجده‌ساله');
        const birthday = addDays(localDate(), 0).replace(/^\d{4}/, (y) => String(Number(y) - 18));
        await db().updateTable('patients').set({ birth_date: birthday }).where('id', 'in', [theirs, ours]).execute();
        await runAutomation();
        expect(await ruleTasks(ours)).toHaveLength(1);
        expect(await ruleTasks(theirs)).toEqual([]);
        await setRuleActive(owner, rule, false);
    });

    it('is managed on «یادآورها و پیگیری‌های خودکار» and names itself on the task («چرا؟»)', async () => {
        const owner = await w.as(w.owner);
        const page = await owner.page('/automation');
        expect(page.status).toBe(200);
        expect(page.body.props.vocab.triggers.appointment_upcoming).toBeTruthy();
        expect(page.body.props.vocab.processes.length).toBeGreaterThan(0);
        expect((await owner.post('/automation', { name: '', definition: {} })).status).toBe(422);
        const ok = await owner.post('/automation', { name: 'هجده سالگی', definition: { trigger: { kind: 'turns_18' }, actions: [{ type: 'create_task', title: 'امضای قرارداد با خود بیمار', role: 'reception' }] } });
        expect([302, 303]).toContain(ok.status);
        const patient = await w.patient(w.clinicId, 'تولد');
        const birthday = localDate().replace(/^\d{4}/, (y) => String(Number(y) - 18));
        await db().updateTable('patients').set({ birth_date: birthday }).where('id', '=', patient).execute();
        await runAutomation();
        // «امروز من» lists one's own tasks, and this one is reception's (decisions/0154).
        const desk = await w.as(w.reception);
        const tasks = (await desk.page('/tasks')).body.props.tasks as Array<{ title: string; rule: { name: string } | null }>;
        expect(tasks.find((t) => t.title === 'امضای قرارداد با خود بیمار')?.rule).toMatchObject({ name: 'هجده سالگی' });
        expect((await desk.page('/automation')).status).toBe(403);
        expect((await desk.post('/automation', { name: 'x', definition: {} })).status).toBe(403);
    });
});
