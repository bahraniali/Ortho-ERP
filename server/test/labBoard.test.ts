import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { saveModules } from '../src/domain/app/modules.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { widgetContext, widgetData } from '../src/domain/dashboard/widgets.js';
import { unreadyVisits } from '../src/domain/lab/readiness.js';
import { boardRows, boardSummary, jobStage, orthoStage } from '../src/domain/labwork/board.js';
import { signJobOrder } from '../src/domain/labwork/jobOrders.js';
import { createJob, moveJob } from '../src/domain/labwork/jobs.js';
import { recordInvoice } from '../src/domain/labwork/invoices.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { runDataTasks } from '../src/domain/tasks/fromData.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World, type Person } from './world.js';

/** «لابراتوار», the one lab board (decisions/0293): both labs' rows, the counts, the automatic tasks, the SMS and the cards. */
describe('lab board', () => {
    let w: World;
    let lab: number;
    let price: number;
    let doctor: Person;
    let doctorStaffId: number;

    const owner = () => w.user(w.owner);
    /** A job ready to send, for a new patient, with the doctor on it. */
    const newJob = async (withOrder = false) => {
        const patient = await w.patient();
        const id = await createJob(await owner(), patient, { lab_id: lab, price_id: price, teeth: [36] });
        await db().updateTable('lab_jobs').set({ clinician_id: doctorStaffId }).where('id', '=', id).execute();
        // A job a signed session makes carries an unsigned order (decisions/0291); here it is written as that would.
        if (withOrder) await db().insertInto('lab_job_orders').values({ clinic_id: w.clinicId, job_id: id, fields: '[]', status: 'draft' }).execute();
        return { patient, id };
    };
    const tasksOf = (prefix: string) => db().selectFrom('tasks').select(['id', 'status', 'assignee_role', 'assignee_staff_id', 'source_ref', 'title']).where('clinic_id', '=', w.clinicId).where('source_ref', 'like', `${prefix}%`).orderBy('id').execute();
    const run = () => runDataTasks(new Date(), { force: true });

    beforeAll(async () => {
        w = await World.build();
        const o = await owner();
        lab = await saveLab(o, null, { name: 'لابراتوار مهر', phone: '02144556677' });
        await saveLabPrice(o, lab, null, { name: 'روکش', price: 5_000_000, turnaround_days: 5 });
        price = (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', lab).executeTakeFirstOrThrow()).id;
        await addStaff(o, { name: 'دکتر رضا موسوی', mobile: '09120000077', role: 'clinician' });
        const u = await db().selectFrom('users').select('id').where('mobile', '=', '09120000077').executeTakeFirstOrThrow();
        doctor = { id: u.id, mobile: '09120000077' };
        doctorStaffId = (await db().selectFrom('staff').select('id').where('user_id', '=', u.id).executeTakeFirstOrThrow()).id;
    });

    it('maps both labs onto one set of stages', () => {
        expect(jobStage({ status: 'ready', order: 'draft' })).toBe('waiting_doctor');
        expect(jobStage({ status: 'ready', order: null })).toBe('ready');
        expect(jobStage({ status: 'try_in', order: 'signed' })).toBe('back');
        expect(['draft', 'planning', 'production', 'shipped', 'delivered', 'cancelled'].map(orthoStage)).toEqual(['ready', 'sent', 'sent', 'back', 'delivered', 'closed']);
    });

    it('lists dental jobs and, with the lab module, ORTHO Lab orders, filtered by lab and stage', async () => {
        const { id } = await newJob(true);
        const patient = await w.patient();
        await db().insertInto('lab_orders').values({ clinic_id: w.clinicId, patient_id: patient, lab_case_id: 91, lab_code: 'AL-91', service: 'aligner', status: 'production', step: 'production', created_at: new Date(), updated_at: new Date() }).execute();

        const without = await boardRows(w.clinicId, 'open', 'all', false);
        expect(without.map((r) => r.source)).toEqual(['dental']);
        expect(without[0]).toMatchObject({ key: `job:${id}`, stage: 'waiting_doctor', stage_label: 'در انتظار دستور پزشک', lab: 'لابراتوار مهر', work: 'روکش', amount: 5_000_000, invoice: null, settled: null, link: `/lab-work/${id}` });
        expect(without[0].job?.id).toBe(id);

        const all = await boardRows(w.clinicId, 'open', 'all', true);
        expect(all.map((r) => r.source)).toEqual(['dental', 'ortho_lab']);
        expect(all[1]).toMatchObject({ stage: 'sent', detail: 'در تولید', work: 'الاینر · AL-91', link: '/lab/cases/91', amount: null, job: null });
        expect((await boardRows(w.clinicId, 'open', 'ortho', true)).map((r) => r.source)).toEqual(['ortho_lab']);
        expect((await boardRows(w.clinicId, 'open', lab, true)).map((r) => r.source)).toEqual(['dental']);
        expect(await boardRows(w.clinicId, 'waiting_doctor', 'all', true)).toHaveLength(1);
        expect(await boardRows(w.clinicId, 'ready', 'all', true)).toHaveLength(0);
        expect((await boardRows(w.clinicId, 'sent', 'all', true)).map((r) => r.source)).toEqual(['ortho_lab']);

        // Over HTTP: the board for the desk; finance sees it too, with what is owed.
        await saveModules(w.clinicId, { app: false, lab: true });
        const page = await (await w.as(w.reception)).page('/lab-work?filter=open&lab=all');
        expect(page.body.component).toBe('LabWork/Index');
        expect(page.body.props.orthoLab).toBe(true);
        expect(page.body.props.summary).toMatchObject({ to_sign: 1, owed: null });
        expect(page.body.props.labs.map((l: { value: string }) => l.value)).toEqual(['all', 'ortho', String(lab)]);
        const fin = await (await w.as(w.finance)).page('/lab-work');
        expect(fin.body.props.summary.owed).toBe(0);
        await saveModules(w.clinicId, { app: false, lab: false });
        await db().deleteFrom('lab_orders').where('clinic_id', '=', w.clinicId).execute();
    });

    it('asks the job\'s doctor to sign the order, once, and closes the task when it is signed', async () => {
        const [first] = await db().selectFrom('lab_jobs').select('id').where('clinic_id', '=', w.clinicId).orderBy('id').execute();
        await run();
        await run();
        const made = await tasksOf('data:lab_sign:');
        expect(made).toHaveLength(1);
        expect(made[0]).toMatchObject({ status: 'open', assignee_staff_id: doctorStaffId, source_ref: `data:lab_sign:${first.id}` });
        await signJobOrder(await owner(), first.id, { values: {} });
        await run();
        expect((await tasksOf('data:lab_sign:')).map((t) => t.status)).toEqual(['done']);
        await run();
        expect(await tasksOf('data:lab_sign:')).toHaveLength(1);
    });

    it('tells reception of a late job once per due day, and closes it when the work comes back', async () => {
        const { id } = await newJob();
        await moveJob(await owner(), id, { to: 'sent', confirm_unpaid: true });
        const due = addDays(localDate(), -2);
        await db().updateTable('lab_jobs').set({ due_on: due }).where('id', '=', id).execute();
        expect((await boardSummary(await owner())).late).toBe(1);
        expect((await boardRows(w.clinicId, 'late')).map((r) => r.key)).toEqual([`job:${id}`]);
        await run();
        await run();
        const late = await tasksOf('data:lab_late:');
        expect(late).toHaveLength(1);
        expect(late[0]).toMatchObject({ status: 'open', assignee_role: 'reception', source_ref: `data:lab_late:${id}:${due}` });
        expect(late[0].title).toContain('با لابراتوار تماس بگیرید');

        await moveJob(await owner(), id, { to: 'received' });
        await run();
        expect((await tasksOf('data:lab_late:')).map((t) => t.status)).toEqual(['done']);
        // Back in the clinic with no visit booked: reception books the delivery.
        const back = await tasksOf('data:lab_back:');
        expect(back).toHaveLength(1);
        expect(back[0]).toMatchObject({ status: 'open', assignee_role: 'reception', source_ref: `data:lab_back:${id}:1` });
        expect(back[0].title).toContain('برای ویزیت تحویل نوبت بدهید');

        const patient = (await db().selectFrom('lab_jobs').select('patient_id').where('id', '=', id).executeTakeFirstOrThrow()).patient_id;
        const day = addDays(localDate(), 3);
        const at = zonedInstant(day, 10 * 60);
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day, starts_at: at, ends_at: new Date(at.getTime() + 1800_000), status: 'confirmed', source: 'staff' }).execute();
        await run();
        expect((await tasksOf('data:lab_back:')).map((t) => t.status)).toEqual(['done']);
    });

    it('sends no SMS by default, and queues «کار شما رسید» once a clinic switches it on', async () => {
        await db().updateTable('clinics').set({ core_account_id: 'acc-1' }).where('id', '=', w.clinicId).execute();
        const notices = () => db().selectFrom('patient_notices').select(['kind', 'notice_key', 'text']).where('clinic_id', '=', w.clinicId).where('kind', '=', 'lab_ready').execute();
        expect(await notices()).toEqual([]);

        await setPolicy(w.clinicId, 'clinic', 0, 'labwork.ready_sms', 'sms', w.owner.id);
        const { id } = await newJob();
        await moveJob(await owner(), id, { to: 'sent', confirm_unpaid: true });
        await moveJob(await owner(), id, { to: 'received' });
        const queued = await notices();
        expect(queued).toHaveLength(1);
        expect(queued[0].notice_key).toBe(`lab_ready-${id}-1`);
        expect(queued[0].text).toContain('کار لابراتوار شما به مطب رسید');
        await setPolicy(w.clinicId, 'clinic', 0, 'labwork.ready_sms', 'off', w.owner.id);
    });

    it('tells finance of an overdue lab invoice, and closes it once paid', async () => {
        const [back] = await db().selectFrom('lab_jobs').select('id').where('clinic_id', '=', w.clinicId).where('status', '=', 'received').orderBy('id').execute();
        const invoice = await recordInvoice(await owner(), lab, { number: 'F-7', issued_on: '2026-01-01', due_on: '2026-01-10', amount: 5_000_000, jobs: [{ id: back.id }] });
        expect((await boardSummary(await w.user(w.finance))).overdue_invoices).toBe(1);
        expect((await boardSummary(await w.user(w.reception))).owed).toBeNull();
        await run();
        await run();
        const made = await tasksOf('data:lab_invoice_overdue:');
        expect(made).toHaveLength(1);
        expect(made[0]).toMatchObject({ status: 'open', assignee_role: 'finance', source_ref: `data:lab_invoice_overdue:${invoice}` });
        const fin = await w.as(w.finance);
        expect((await fin.post(`/lab-work/accounts/${lab}/payments`, { amount: 5_000_000, invoice_id: invoice })).status).toBeLessThan(400);
        await run();
        expect((await tasksOf('data:lab_invoice_overdue:')).map((t) => t.status)).toEqual(['done']);
    });

    it('counts a dental job not back yet for a visit that waits for the lab, without ORTHO Lab', async () => {
        const { patient } = await newJob();
        const typeId = await w.typeId('aligner_delivery');
        const day = addDays(localDate(), 1);
        const at = zonedInstant(day, 11 * 60);
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: typeId, day, starts_at: at, ends_at: new Date(at.getTime() + 1800_000), status: 'confirmed', source: 'staff' }).execute();
        const waiting = (await unreadyVisits(w.clinicId, localDate(), db(), false)).find((v) => v.patient_id === patient);
        expect(waiting?.jobs.map((j) => j.title)).toEqual(['روکش']);
        await run();
        expect((await db().selectFrom('tasks').select('id').where('clinic_id', '=', w.clinicId).where('source_ref', 'like', 'data:lab_wait:%').where('patient_id', '=', patient).execute()).length).toBe(1);
    });

    it('gives each role its part of the lab card on «میز کار»', async () => {
        const { id } = await newJob(true);
        const mine = (await widgetData(widgetContext(await w.user(doctor), true), 'lab')) as { focus: string; mine: boolean; to_sign: Array<{ id: number }>; owed: number | null };
        expect(mine).toMatchObject({ focus: 'doctor', mine: true, owed: null });
        expect(mine.to_sign.map((j) => j.id)).toContain(id);

        const desk = (await widgetData(widgetContext(await w.user(w.reception), true), 'lab')) as { focus: string; counts: { back: number } | null; back: unknown[]; owed: number | null };
        expect(desk).toMatchObject({ focus: 'desk', owed: null });
        expect(desk.counts?.back).toBeGreaterThan(0);
        expect(desk.back.length).toBeGreaterThan(0);

        const finance = (await widgetData(widgetContext(await w.user(w.finance), true), 'lab')) as { focus: string; counts: unknown; owed: number | null; overdue_invoices: number | null };
        expect(finance).toMatchObject({ focus: 'finance', counts: null, overdue_invoices: 0 });
        expect(finance.owed).toBeGreaterThan(0);
    });
    it('a late job whose patient has a lab-bound visit is one task that names the visit, not two (decisions/0300)', async () => {
        const { id, patient } = await newJob();
        await moveJob(await owner(), id, { to: 'sent', confirm_unpaid: true });
        await db().updateTable('lab_jobs').set({ due_on: addDays(localDate(), -1) }).where('id', '=', id).execute();
        const type = (await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await db().updateTable('appointment_types').set({ needs_lab: 1 }).where('id', '=', type).execute();
        const day = addDays(localDate(), 2);
        const at = zonedInstant(day, 10 * 60);
        const visit = Number((await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: type, day, starts_at: at, ends_at: new Date(at.getTime() + 1800_000), status: 'confirmed', source: 'staff' }).executeTakeFirstOrThrow()).insertId);
        await run();
        const late = (await tasksOf(`data:lab_late:${id}:`))[0];
        expect(late.title).toContain('نوبت بیمار پس‌فردا است');
        expect(await tasksOf(`data:lab_wait:${visit}`)).toEqual([]);
        await moveJob(await owner(), id, { to: 'received' });
        await db().updateTable('appointment_types').set({ needs_lab: 0 }).where('id', '=', type).execute();
        await db().updateTable('appointments').set({ status: 'cancelled_by_clinic' }).where('id', '=', visit).execute();
        await run();
    });
});
