import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addChecklistItem, addSubtask, attachTaskFile, setChecklistItem, taskDetail, taskFile } from '../src/domain/tasks/details.js';
import { closeTasks, completeTask, createStaffTask, createTask, openTasks } from '../src/domain/tasks/tasks.js';
import { World } from './world.js';

/** Front- and back-office tasks with checklists, subtasks and files (decisions/0150). */
describe('task kinds', () => {
    let w: World;
    const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a80000000049454e44ae426082', 'hex');

    beforeAll(async () => {
        w = await World.build();
    });

    it('defaults the kind from what the task is about and checks every id is the clinic’s', async () => {
        const patient = await w.patient(w.clinicId, 'نگار');
        const front = await createTask({ clinicId: w.clinicId, title: 'تماس با نگار', patientId: patient });
        const back = await createTask({ clinicId: w.clinicId, title: 'بستن صندوق' });
        const kinds = await db().selectFrom('tasks').select(['id', 'kind']).where('id', 'in', [front, back]).orderBy('id').execute();
        expect(kinds.map((k) => k.kind)).toEqual(['front', 'back']);

        const other = await w.patient(w.otherClinicId, 'دیگری');
        await expect(createStaffTask({ clinicId: w.clinicId, title: 'نه', patientId: other })).rejects.toMatchObject({ errors: { patient_id: expect.any(String) } });
        await expect(createStaffTask({ clinicId: w.clinicId, title: 'نه', kind: 'back', subject: { type: 'supplier', id: 999 } })).rejects.toMatchObject({ errors: { subject_id: expect.any(String) } });
        await expect(createStaffTask({ clinicId: w.clinicId, title: 'نه', kind: 'back', subject: { type: 'device', label: ' ' } })).rejects.toMatchObject({ errors: { subject_label: expect.any(String) } });
        await expect(createStaffTask({ clinicId: w.clinicId, title: 'نه', kind: 'back', category: 'call' })).rejects.toMatchObject({ errors: { category: expect.any(String) } });
    });

    it('keeps a back-office subject and filters the list by kind', async () => {
        const owner = await w.user(w.owner);
        const id = await createStaffTask({ clinicId: w.clinicId, title: 'سرویس اتوکلاو', kind: 'back', category: 'equipment', subject: { type: 'device', label: 'اتوکلاو' }, createdBy: owner.id });
        const back = await openTasks(owner, 100, { kind: 'back' });
        expect(back.find((t) => t.id === id)).toMatchObject({ category: 'equipment', subject_type: 'device', subject_label: 'اتوکلاو' });
        expect((await openTasks(owner, 100, { kind: 'front' })).some((t) => t.id === id)).toBe(false);
        expect((await taskDetail(owner, id)).subject).toEqual({ type: 'device', label: 'دستگاه', name: 'اتوکلاو' });
    });

    it('closes a task only when its checklist is ticked and its subtasks are closed', async () => {
        const owner = await w.user(w.owner);
        const reception = await w.user(w.reception);
        const id = await createStaffTask({ clinicId: w.clinicId, title: 'بستن صندوق', kind: 'back', category: 'finance', role: 'reception', checklist: ['شمارش نقد', ' ', 'تطبیق کارتخوان'], createdBy: owner.id });
        await addChecklistItem(reception, id, 'امضای دفتر');
        const sub = await addSubtask(owner, id, { title: 'واریز به بانک', role: 'finance' });
        await expect(addSubtask(owner, sub, { title: 'زیرِ زیر' })).rejects.toMatchObject({ errors: { title: expect.any(String) } });

        let d = await taskDetail(reception, id);
        expect(d.checklist.map((i) => i.label)).toEqual(['شمارش نقد', 'تطبیق کارتخوان', 'امضای دفتر']);
        expect(d.subtasks).toEqual([expect.objectContaining({ id: sub, assignee_role: 'finance', status: 'open' })]);
        expect((await openTasks(reception)).find((t) => t.id === id)).toMatchObject({ checklist_total: 3, checklist_done: 0, subtasks_open: 1 });

        await expect(completeTask(reception, id)).rejects.toMatchObject({ errors: { task: expect.stringContaining('چک‌لیست') } });
        for (const item of d.checklist) await setChecklistItem(reception, id, item.id, true);
        await expect(completeTask(reception, id)).rejects.toMatchObject({ errors: { task: expect.stringContaining('زیرکار') } });
        await completeTask(await w.user(w.finance), sub);
        await completeTask(reception, id);
        d = await taskDetail(owner, id);
        expect(d.task.status).toBe('done');
        await expect(addChecklistItem(owner, id, 'دیر')).rejects.toMatchObject({ errors: { task: expect.any(String) } });
    });

    it('keeps files sealed with the task, for those who may open it', async () => {
        const owner = await w.user(w.owner);
        const id = await createStaffTask({ clinicId: w.clinicId, title: 'صورت‌حساب تعمیر یونیت', kind: 'back', role: 'finance', createdBy: owner.id });
        const file = await attachTaskFile(owner, id, 'صورت‌حساب', PNG);
        expect((await taskFile(owner, id, file)).body.equals(PNG)).toBe(true);
        await expect(taskFile(await w.user(w.assistant), id, file)).rejects.toMatchObject({ status: 403 });
        await expect(taskFile(await w.user(w.otherOwner, w.otherClinicId), id, file)).rejects.toMatchObject({ status: 404 });
        expect(await db().selectFrom('audit_logs').select('action').where('subject_type', '=', 'task').where('subject_id', '=', id).orderBy('id').execute()).toEqual([{ action: 'task.file.added' }, { action: 'task.file.viewed' }]);
    });

    it('closes the open tasks of a lead or a source by code, never the whole list', async () => {
        const lead = Number((await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'متقاضی تماس' }).executeTakeFirstOrThrow()).insertId);
        const call = await createTask({ clinicId: w.clinicId, title: 'تماس برگشتی', leadId: lead, source: 'call', sourceRef: 'call:1' });
        const keep = await createTask({ clinicId: w.clinicId, title: 'کار دیگر', sourceRef: 'call:2' });
        expect((await db().selectFrom('tasks').select('kind').where('id', '=', call).executeTakeFirstOrThrow()).kind).toBe('front');
        expect(await closeTasks(db(), { clinicId: w.otherClinicId, leadId: lead })).toBe(0);
        expect(await closeTasks(db(), { clinicId: w.clinicId, leadId: lead })).toBe(1);
        expect(await closeTasks(db(), { clinicId: w.clinicId, sourcePrefix: 'call:' })).toBe(1);
        expect((await db().selectFrom('tasks').select('status').where('id', '=', keep).executeTakeFirstOrThrow()).status).toBe('done');
        await expect(closeTasks(db(), { clinicId: w.clinicId })).rejects.toThrow();
    });

    it('serves the task page and its routes to signed-in staff', async () => {
        const owner = await w.as(w.owner);
        await owner.post('/tasks', { title: 'شمارش انبار', kind: 'back', category: 'stock', checklist: 'یخچال\nقفسه' }).expect(303);
        const t = await db().selectFrom('tasks').select('id').where('title', '=', 'شمارش انبار').executeTakeFirstOrThrow();
        const page = await owner.page(`/tasks/${t.id}`).expect(200);
        expect(page.body.component).toBe('Tasks/Show');
        expect(page.body.props.checklist).toHaveLength(2);
        // The task's own results, not the catalogue's map of every kind's (it broke the page, owner 2026-11-15).
        expect(page.body.props.results).toEqual([]);
        await owner.raw(`/tasks/${t.id}/files?name=${encodeURIComponent('عکس')}`, PNG, 'image/png').expect(200);
        const list = await owner.page('/tasks?kind=back').expect(200);
        expect(list.body.props.tasks.some((x: { id: number }) => x.id === t.id)).toBe(true);
    });
});
