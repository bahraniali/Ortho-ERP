import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addLeadNote, createLead, runLeadFollowUps, setLeadStatus, updateLead } from '../src/domain/crm/leads.js';
import { answerSurvey } from '../src/domain/crm/surveys.js';
import { notificationRule } from '../src/domain/notifications/notify.js';
import { notifyBehind } from '../src/domain/patients/followUp.js';
import { reminderRows, saveReminder } from '../src/domain/reminders/registry.js';
import { dataHealth } from '../src/domain/system/dataHealth.js';
import { recordManualCall } from '../src/domain/telephony/calls.js';
import { saveEventTaskSetting } from '../src/domain/tasks/eventTasks.js';
import { inboxTasks } from '../src/domain/tasks/inbox.js';
import { claimTask, dropTask, noAnswerTask } from '../src/domain/tasks/rowActions.js';
import { taskDetail } from '../src/domain/tasks/details.js';
import { startTreatment } from '../src/domain/services/store.js';
import { completeTask, createTask, overdueCount } from '../src/domain/tasks/tasks.js';
import { signLink } from '../src/lib/crypto.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «یک صندوق کار» (decisions/0300): what is work is a task, closed by the work itself, never also a notification. */
describe('one task inbox', () => {
    let w: World;
    const today = localDate();
    const task = (ref: string) => db().selectFrom('tasks').selectAll().where('clinic_id', '=', w.clinicId).where('source_ref', '=', ref).orderBy('id', 'desc').executeTakeFirst();
    const field = async (p: Promise<unknown>) => {
        try {
            await p;
        } catch (e) {
            if (e instanceof ValidationError) return Object.keys(e.errors)[0];
            throw e;
        }
        return null;
    };
    /** An active treatment row for a patient, started `daysAgo` (no process: the data-health case). */
    const activeTreatment = async (patientId: number, daysAgo = 0) => {
        const v = await db().selectFrom('service_versions as v').innerJoin('services as s', 's.id', 'v.service_id').select(['v.id', 'v.service_id']).where('s.clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        await db().insertInto('patient_treatments').values({ clinic_id: w.clinicId, patient_id: patientId, service_id: v.service_id, service_version_id: v.id, form_data: '{}', status: 'active', started_at: new Date(Date.now() - daysAgo * 86_400_000) }).execute();
    };
    const staffOf = async (userId: number) => (await db().selectFrom('staff').select('id').where('user_id', '=', userId).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;

    beforeAll(async () => {
        w = await World.build();
    });

    describe('a lead’s follow-up day', () => {
        it('is a task for the lead’s «مسئول پیگیری», due that day, and no notification', async () => {
            const desk = await w.user(w.reception);
            const id = await createLead(desk, { name: 'سارا', mobile: '09125552001', next_follow_up_on: today, assigned_to: w.assistant.id });
            const t = await task(`lead:${id}:follow`);
            expect(t).toMatchObject({ status: 'open', lead_id: id, category: 'call', assignee_staff_id: await staffOf(w.assistant.id), assignee_role: 'reception' });
            expect(t!.due_at!.getTime()).toBe(zonedInstant(today, 20 * 60).getTime());
            expect(await db().selectFrom('notifications').select('id').where('event', '=', 'lead.follow_up').execute()).toEqual([]);
        });

        it('goes to the role when nobody follows up, waits for a later day, and moves with the lead', async () => {
            const desk = await w.user(w.reception);
            const id = await createLead(desk, { name: 'نگار', mobile: '09125552002', next_follow_up_on: addDays(today, 3) });
            expect(await task(`lead:${id}:follow`)).toBeUndefined();
            expect(await runLeadFollowUps(w.clinicId, addDays(today, 3))).toBe(1);
            const t = await task(`lead:${id}:follow`);
            expect(t).toMatchObject({ status: 'open', assignee_staff_id: null, assignee_role: 'reception' });
            // A day moved later closes it until then; a lost lead has nothing to follow.
            await updateLead(desk, id, { name: 'نگار', mobile: '09125552002', next_follow_up_on: addDays(today, 10) });
            await runLeadFollowUps(w.clinicId, addDays(today, 3));
            expect((await task(`lead:${id}:follow`))!.status).toBe('done');
            await runLeadFollowUps(w.clinicId, addDays(today, 10));
            expect((await task(`lead:${id}:follow`))!.status).toBe('open');
            await setLeadStatus(desk, id, { status: 'lost', reason: 'other', note: 'جای دیگر' });
            expect((await task(`lead:${id}:follow`))!.status).toBe('done');
        });

        it('closes when a call or note is logged, and the next day opens the next one', async () => {
            const desk = await w.user(w.reception);
            const id = await createLead(desk, { name: 'آیدا', mobile: '09125552003', next_follow_up_on: today });
            const first = (await task(`lead:${id}:follow`))!;
            // The form still holds today's day: it was the one just worked, so it is cleared, not made again.
            await addLeadNote(desk, id, { kind: 'note', body: 'پیام دادم', next_follow_up_on: today });
            expect(await db().selectFrom('tasks').select(['status', 'done_by']).where('id', '=', first.id).executeTakeFirst()).toEqual({ status: 'done', done_by: w.reception.id });
            expect((await db().selectFrom('leads').select('next_follow_up_on').where('id', '=', id).executeTakeFirstOrThrow()).next_follow_up_on).toBeNull();
            await addLeadNote(desk, id, { kind: 'call', body: 'تماس گرفتم', next_follow_up_on: addDays(today, 7) });
            expect((await task(`lead:${id}:follow`))!.status).toBe('done');
            await runLeadFollowUps(w.clinicId, addDays(today, 7));
            const next = (await task(`lead:${id}:follow`))!;
            expect(next.id).not.toBe(first.id);
            expect(next.status).toBe('open');
        });

        it('is switched off with the clinic’s setting', async () => {
            const owner = await w.user(w.owner);
            await saveEventTaskSetting(owner, 'lead_follow', { enabled: false, role: 'reception' });
            const id = await createLead(await w.user(w.reception), { name: 'رویا', mobile: '09125552004', next_follow_up_on: today });
            expect(await task(`lead:${id}:follow`)).toBeUndefined();
            await saveEventTaskSetting(owner, 'lead_follow', { enabled: true, role: 'reception' });
        });
    });

    describe('call tasks close with the call', () => {
        it('closes «تماس اول با متقاضی» and the follow-up when the call reached the enquirer', async () => {
            const desk = await w.user(w.reception);
            const id = await createLead(desk, { name: 'مهسا', mobile: '09125553001', next_follow_up_on: today });
            const first = await createTask({ clinicId: w.clinicId, leadId: id, title: 'تماس اول با متقاضی', role: 'reception', source: 'rule', sourceRef: `rule:999:1` });
            const other = await createTask({ clinicId: w.clinicId, leadId: id, title: 'ارسال کاتالوگ', role: 'reception', source: 'manual' });
            await recordManualCall(desk, { number: '09125553001', lead_id: id, result: 'answered' });
            const status = async (tid: number) => (await db().selectFrom('tasks').select('status').where('id', '=', tid).executeTakeFirstOrThrow()).status;
            expect(await status(first)).toBe('done');
            expect((await task(`lead:${id}:follow`))!.status).toBe('done');
            // Not a call: it stays.
            expect(await status(other)).toBe('open');
            const log = await db().selectFrom('lead_notes').select('kind').where('lead_id', '=', id).execute();
            expect(log.some((n) => n.kind === 'call')).toBe(true);
        });

        it('a call that did not reach them counts a try and moves the task to tomorrow', async () => {
            const desk = await w.user(w.reception);
            const patientId = await w.patient(w.clinicId, 'نسرین');
            const t = await createTask({ clinicId: w.clinicId, patientId, title: 'تماس: قسط عقب‌افتاده', role: 'reception', source: 'rule', sourceRef: 'rule:998:1', dueAt: new Date(Date.now() - 3600_000) });
            await recordManualCall(desk, { number: '09350000000', patient_id: patientId, result: 'unreachable' });
            const row = await db().selectFrom('tasks').select(['status', 'attempts', 'due_at']).where('id', '=', t).executeTakeFirstOrThrow();
            expect(row).toMatchObject({ status: 'open', attempts: 1 });
            expect(row.due_at!.getTime()).toBe(zonedInstant(addDays(today, 1), 20 * 60).getTime());
            await recordManualCall(desk, { number: '09350000000', patient_id: patientId, result: 'booked' });
            expect((await db().selectFrom('tasks').select('status').where('id', '=', t).executeTakeFirstOrThrow()).status).toBe('done');
        });

        it('«بعداً زنگ بزنید» needs a later day and makes a «تماس دوباره» task for the caller', async () => {
            const desk = await w.user(w.reception);
            const patientId = await w.patient(w.clinicId, 'پریسا');
            expect(await field(recordManualCall(desk, { number: '09350000000', patient_id: patientId, result: 'call_later' }))).toBe('call_on');
            await recordManualCall(desk, { number: '09350000000', patient_id: patientId, result: 'call_later', call_on: addDays(today, 2) });
            const again = (await task('callback:09350000000'))!;
            expect(again).toMatchObject({ status: 'open', patient_id: patientId, assignee_staff_id: await staffOf(w.reception.id) });
            expect(again.due_at!.getTime()).toBe(zonedInstant(addDays(today, 2), 20 * 60).getTime());
        });

        it('dials only numbers of the clinic’s records or of a waiting callback', async () => {
            const desk = await w.user(w.reception);
            expect(await field(recordManualCall(desk, { number: '09129999999', result: 'answered' }))).toBe('number');
        });

        it('an unknown number’s callback makes the enquiry only when the call says «درمان می‌خواهد»', async () => {
            const desk = await w.user(w.reception);
            await createTask({ clinicId: w.clinicId, title: 'تماس برگشتی: 09127770000', role: 'reception', source: 'call', sourceRef: 'callback:09127770000' });
            const r = await recordManualCall(desk, { number: '09127770000', result: 'wants_treatment' });
            expect(r.lead_id).toBeTruthy();
            expect(await db().selectFrom('leads').select(['mobile', 'status', 'source']).where('id', '=', r.lead_id!).executeTakeFirst()).toEqual({ mobile: '09127770000', status: 'contacted', source: 'phone' });
            expect((await task('callback:09127770000'))!.status).toBe('done');
        });
    });

    describe('row actions', () => {
        it('«من برمی‌دارم» takes a role’s task; a colleague of the role then cannot', async () => {
            const t = await createTask({ clinicId: w.clinicId, title: 'تماس با لابراتوار', role: 'reception', source: 'manual' });
            const desk = await w.user(w.reception);
            await claimTask(desk, t);
            expect((await db().selectFrom('tasks').select('assignee_staff_id').where('id', '=', t).executeTakeFirstOrThrow()).assignee_staff_id).toBe(desk.clinic!.staffId);
            await claimTask(desk, t);
            expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'task.claimed').execute()).toHaveLength(1);
            const owner = await w.user(w.owner);
            expect(await field(claimTask(owner, t))).toBe('task');
        });

        it('«جواب نداد» keeps a note, counts tries and moves the due day; «لازم نیست» closes with a reason, apart from done', async () => {
            const desk = await w.user(w.reception);
            const t = await createTask({ clinicId: w.clinicId, title: 'تماس با خانم احمدی', role: 'reception', source: 'manual', dueAt: new Date(Date.now() - 60_000) });
            expect(await overdueCount(desk)).toBeGreaterThan(0);
            const before = await overdueCount(desk);
            await noAnswerTask(desk, t, { note: 'خاموش بود' });
            await noAnswerTask(desk, t, {});
            expect(await db().selectFrom('tasks').select(['attempts', 'status']).where('id', '=', t).executeTakeFirstOrThrow()).toEqual({ attempts: 2, status: 'open' });
            expect(await overdueCount(desk)).toBe(before - 1);
            expect(await field(dropTask(desk, t, { reason: '' }))).toBe('reason');
            await dropTask(desk, t, { reason: 'خودش آمد مطب' });
            expect(await db().selectFrom('tasks').select(['status', 'drop_reason', 'open_ref']).where('id', '=', t).executeTakeFirstOrThrow()).toEqual({ status: 'dropped', drop_reason: 'خودش آمد مطب', open_ref: null });
            expect(await field(completeTask(desk, t))).toBe('task');
            const notes = await db().selectFrom('task_notes').select('kind').where('task_id', '=', t).orderBy('id').execute();
            expect(notes.map((n) => n.kind)).toEqual(['no_answer', 'no_answer', 'dropped']);
            const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'task.dropped').executeTakeFirstOrThrow();
            expect(JSON.stringify(audit.data)).not.toContain('مطب');
        });

        it('a treatment stage’s own task is never dropped', async () => {
            const t = await createTask({ clinicId: w.clinicId, title: 'ویزیت', role: 'reception', source: 'process', sourceRef: 'stage:424242' });
            expect(await field(dropTask(await w.user(w.reception), t, { reason: 'لازم نیست' }))).toBe('task');
        });

        it('a stage task of a cancelled treatment process can be dropped, as «سلامت داده» advises', async () => {
            const patient = await w.patient(w.clinicId, 'نسیم');
            await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
            const stage = await w.openStage(patient);
            const t = await createTask({ clinicId: w.clinicId, patientId: patient, stageInstanceId: stage.id, title: 'مرحلهٔ مانده', role: 'reception', source: 'process', sourceRef: `stage:${stage.id}` });
            const desk = await w.user(w.reception);
            expect((await taskDetail(desk, t)).droppable).toBe(false);
            const si = await db().selectFrom('stage_instances').select('instance_id').where('id', '=', stage.id).executeTakeFirstOrThrow();
            await db().updateTable('process_instances').set({ status: 'cancelled' }).where('id', '=', si.instance_id).execute();
            expect((await taskDetail(desk, t)).droppable).toBe(true);
            await dropTask(desk, t, { reason: 'درمان لغو شده است' });
            expect((await db().selectFrom('tasks').select('status').where('id', '=', t).executeTakeFirstOrThrow()).status).toBe('dropped');
        });

        it('the inbox row of a call task carries the number to dial', async () => {
            const patientId = await w.patient(w.clinicId, 'لیلا');
            await createTask({ clinicId: w.clinicId, patientId, title: 'تماس: یادآوری مدارک', role: 'reception', source: 'manual' });
            await createTask({ clinicId: w.clinicId, title: 'تماس برگشتی: 02188776655', role: 'reception', source: 'call', sourceRef: 'callback:02188776655' });
            const rows = await inboxTasks(await w.user(w.reception));
            expect(rows.find((r) => r.title === 'تماس: یادآوری مدارک')!.phone).toBe('09350000000');
            expect(rows.find((r) => r.title === 'تماس برگشتی: 02188776655')!.phone).toBe('02188776655');
        });
    });

    describe('notifications that became tasks', () => {
        it('a lost patient is a call task for reception, once per gap, closed when a visit is booked', async () => {
            const patientId = await w.patient(w.clinicId, 'مریم');
            await activeTreatment(patientId, 200);
            await notifyBehind(w.clinicId, today);
            const lost = await db().selectFrom('tasks').selectAll().where('patient_id', '=', patientId).where('source_ref', 'like', 'lost:%').execute();
            expect(lost).toHaveLength(1);
            expect(lost[0]).toMatchObject({ status: 'open', category: 'call', assignee_role: 'reception', link: `/patients/${patientId}` });
            await db().updateTable('tasks').set({ status: 'done' }).where('id', '=', lost[0].id).execute();
            await notifyBehind(w.clinicId, today);
            expect(await db().selectFrom('tasks').select('id').where('patient_id', '=', patientId).where('source_ref', 'like', 'lost:%').execute()).toHaveLength(1);
            expect(await db().selectFrom('notifications').select('id').where('event', '=', 'patient.lost').execute()).toEqual([]);
        });

        it('an unhappy survey answer is a call task for the manager, naming no comment', async () => {
            const patientId = await w.patient(w.clinicId, 'زهره');
            const r = await db().insertInto('surveys').values({ clinic_id: w.clinicId, patient_id: patientId, expires_at: new Date(Date.now() + 86_400_000) } as never).executeTakeFirstOrThrow();
            const id = Number(r.insertId);
            await answerSurvey(`${id}.${signLink(`survey.${id}`)}`, { score: 2, comment: 'خیلی منتظر ماندم' });
            const t = (await task(`survey:${id}:low`))!;
            expect(t).toMatchObject({ status: 'open', assignee_role: 'owner', patient_id: patientId });
            expect(`${t.title} ${t.body}`).not.toContain('منتظر');
        });

        it('lab.not_ready and stock.reorder are off while their task is on, unless the clinic set them', async () => {
            expect((await notificationRule(w.clinicId, 'lab.not_ready')).enabled).toBe(false);
            expect((await notificationRule(w.clinicId, 'stock.reorder')).enabled).toBe(false);
            await db().insertInto('task_data_checks').values({ clinic_id: w.clinicId, check_key: 'stock_reorder', enabled: 0, role: 'finance', days: null }).execute();
            expect((await notificationRule(w.clinicId, 'stock.reorder')).enabled).toBe(true);
        });
    });

    describe('settings and data health', () => {
        it('lists every reminder in one place and saves a row’s switch and role through its own home', async () => {
            const owner = await w.user(w.owner);
            const rows = await reminderRows(owner);
            for (const key of ['event:lead_follow', 'event:patient_lost', 'event:survey_low', 'check:lab_late', 'notify:installment.due', 'policy:no_show']) expect(rows.map((r) => r.key)).toContain(key);
            expect(rows.map((r) => r.key)).not.toContain('notify:lead.follow_up');
            await saveReminder(owner, { key: 'event:patient_lost', enabled: true, role: 'assistant' });
            expect((await reminderRows(owner)).find((r) => r.key === 'event:patient_lost')).toMatchObject({ enabled: true, role: 'assistant' });
            await saveReminder(owner, { key: 'policy:no_show', enabled: false, role: null });
            expect((await reminderRows(owner)).find((r) => r.key === 'policy:no_show')!.enabled).toBe(false);
            // Each source only for whoever may change it on its own page: reception manages tasks, not settings.
            const desk = (await reminderRows(await w.user(w.reception))).map((r) => r.key.split(':')[0]);
            expect(desk).toContain('event');
            expect(desk.filter((k) => ['notify', 'policy', 'rule'].includes(k))).toEqual([]);
        });

        it('shows the software’s own disagreements on «سلامت داده», not as tasks', async () => {
            const patientId = await w.patient(w.clinicId, 'هستی');
            await activeTreatment(patientId);
            const found = await dataHealth(w.clinicId);
            expect(found.find((f) => f.key === 'treatment_unprocessed')!.items.some((i) => i.link === `/patients/${patientId}`)).toBe(true);
            expect(await db().selectFrom('tasks').select('id').where('source_ref', 'like', 'data:treatment_unprocessed:%').execute()).toEqual([]);
        });

        it('serves «یادآورها و کارهای خودکار» to the manager, «سلامت داده» to whoever oversees, and the row actions to the desk', async () => {
            const owner = await w.as(w.owner);
            const desk = await w.as(w.reception);
            const page = await owner.page('/settings/reminders');
            expect(page.status).toBe(200);
            expect(page.body.component).toBe('Settings/Reminders');
            expect(page.body.props.rows.length).toBeGreaterThan(5);
            expect((await desk.page('/settings/reminders')).status).toBe(403);
            expect((await owner.put('/settings/reminders', { key: 'event:survey_low', enabled: false, role: 'owner' })).status).toBe(303);
            expect((await owner.put('/settings/reminders', { key: 'nope:x', enabled: false })).status).toBe(404);
            const health = await owner.page('/data-health');
            expect(health.body.component).toBe('Tasks/DataHealth');
            expect((await desk.page('/data-health')).status).toBe(403);
            const t = await createTask({ clinicId: w.clinicId, title: 'کار آزمون HTTP', role: 'reception', source: 'manual' });
            expect((await desk.post(`/tasks/${t}/claim`)).status).toBe(303);
            expect((await desk.post(`/tasks/${t}/no-answer`, { note: 'بوق آزاد' })).status).toBe(303);
            expect((await desk.post(`/tasks/${t}/drop`, { reason: 'تکراری بود' })).status).toBe(303);
            expect((await db().selectFrom('tasks').select(['status', 'attempts']).where('id', '=', t).executeTakeFirstOrThrow())).toMatchObject({ status: 'dropped', attempts: 1 });
            const inbox = await desk.page('/tasks');
            expect(typeof inbox.body.props.overdueTasks).toBe('number');
        });
    });
});
