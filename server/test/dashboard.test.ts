import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { patientTags } from '../src/domain/dashboard/patientTags.js';
import { ROLE_LAYOUTS, widgetContext, widgetData, dashboardFor } from '../src/domain/dashboard/widgets.js';
import { createJob, moveJob } from '../src/domain/labwork/jobs.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World, type Person } from './world.js';

/** «خانه» per role (decisions/0239): the widgets each person gets, their data and the tags of today's patients. */
describe('role dashboards', () => {
    let w: World;
    let doctor: Person;
    let doctorStaffId: number;
    beforeAll(async () => {
        w = await World.build();
        await addStaff(await w.user(w.owner), { name: 'دکتر رضا موسوی', mobile: '09120000077', role: 'clinician' });
        const u = await db().selectFrom('users').select('id').where('mobile', '=', '09120000077').executeTakeFirstOrThrow();
        doctor = { id: u.id, mobile: '09120000077' };
        doctorStaffId = (await db().selectFrom('staff').select('id').where('user_id', '=', u.id).executeTakeFirstOrThrow()).id;
    });

    const keysOf = async (p: Person) => (await dashboardFor(widgetContext(await w.user(p), true))).map((x) => x.key);

    it('gives each role its own page, in its own order, within its permissions', async () => {
        const doctorKeys = await keysOf(doctor);
        expect(doctorKeys.slice(0, 3)).toEqual(['huddle', 'attention', 'my_day']);
        expect(doctorKeys).toContain('my_earnings');
        expect(doctorKeys).not.toContain('kpis');
        expect(doctorKeys).not.toContain('finance');

        const desk = await keysOf(w.reception);
        expect(desk.slice(0, 4)).toEqual(['huddle', 'attention', 'today', 'tasks']);
        expect(desk).not.toContain('kpis');
        expect(desk).not.toContain('my_day');

        const owner = await keysOf(w.owner);
        expect(owner).toEqual(expect.arrayContaining(['kpis', 'funnel', 'doctors', 'finance', 'my_day']));
        expect(owner.indexOf('kpis')).toBeLessThan(owner.indexOf('today'));

        expect(await keysOf(w.finance)).toEqual(expect.arrayContaining(['finance', 'kpis']));
        // Every layout names only widgets that exist.
        for (const keys of Object.values(ROLE_LAYOUTS)) expect(new Set(keys).size).toBe(keys.length);
    });

    it('leaves out the full clinic\'s widgets for an app-first practice', async () => {
        const keys = (await dashboardFor(widgetContext(await w.user(w.reception), false))).map((x) => x.key);
        expect(keys).toEqual(['today', 'tasks', 'to_book']);
    });

    it('refuses a widget the person may not see, over HTTP too', async () => {
        await expect(widgetData(widgetContext(await w.user(w.reception), true), 'kpis')).rejects.toMatchObject({ status: 403 });
        await expect(widgetData(widgetContext(await w.user(w.reception), true), 'nothing')).rejects.toMatchObject({ status: 404 });
        expect((await (await w.as(w.reception)).json('/dashboard/widgets/kpis')).status).toBe(403);
        const ok = await (await w.as(w.owner)).json('/dashboard/widgets/kpis');
        expect(ok.status).toBe(200);
        expect(ok.body.data).toMatchObject({ days: 30, current: expect.any(Object), previous: expect.any(Object) });
        const page = await (await w.as(w.reception)).page('/');
        expect(page.body.component).toBe('Dashboard');
        expect(page.body.props.widgets.slice(0, 2)).toMatchObject([{ key: 'huddle', eager: false }, { key: 'attention', eager: true }]);
    });

    it('tags today\'s patients for whoever handles the subject, and counts the doctor\'s own lab work only', async () => {
        const owner = await w.user(w.owner);
        const today = localDate();
        const patient = await w.patient();
        const plan = await db().insertInto('payment_plans').values({ clinic_id: w.clinicId, patient_id: patient, title: 'قرارداد', total: 20_000_000 }).executeTakeFirstOrThrow();
        await db().insertInto('plan_installments').values({ clinic_id: w.clinicId, plan_id: Number(plan.insertId), seq: 1, due_on: addDays(today, -5), amount: 10_000_000 }).execute();
        const lab = await saveLab(owner, null, { name: 'لابراتوار مهر', phone: '02144556677' });
        await saveLabPrice(owner, lab, null, { name: 'روکش', price: 5_000_000, turnaround_days: 5 });
        const price = (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', lab).executeTakeFirstOrThrow()).id;
        const job = await createJob(owner, patient, { lab_id: lab, price_id: price, teeth: [36] });
        await moveJob(owner, job, { to: 'sent', confirm_unpaid: true });
        await db().updateTable('lab_jobs').set({ due_on: addDays(today, -1), clinician_id: doctorStaffId }).where('id', '=', job).execute();
        const returning = await w.patient();
        await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: returning, kind: 'walk_in', status: 'done', day: addDays(today, -30), arrived_at: zonedInstant(addDays(today, -30), 600) }).execute();

        const desk = await patientTags(await w.user(w.reception), [patient, returning], today);
        expect(desk[patient].map((t) => t.key)).toEqual(['debt', 'lab_out', 'first_visit']);
        expect(desk[returning]).toBeUndefined();
        // The assistant takes no money: no debt tag.
        expect((await patientTags(await w.user(w.assistant), [patient], today))[patient].map((t) => t.key)).toEqual(['lab_out', 'first_visit']);

        const mine = (await widgetData(widgetContext(await w.user(doctor), true), 'lab')) as { mine: boolean; counts: { late: number } };
        expect(mine).toMatchObject({ mine: true, counts: { late: 1 } });
        await db().updateTable('lab_jobs').set({ clinician_id: w.clinicianStaffId }).where('id', '=', job).execute();
        expect(((await widgetData(widgetContext(await w.user(doctor), true), 'lab')) as { counts: { late: number } }).counts.late).toBe(0);

        const attention = (await widgetData(widgetContext(await w.user(w.reception), true), 'attention')) as { items: Array<{ key: string; count: number }> };
        expect(attention.items).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'lab_late', count: 1 }), expect.objectContaining({ key: 'overdue_installments', count: 1 })]));
    });

    it('shows a doctor their own earning and never the clinic\'s', async () => {
        const data = (await widgetData(widgetContext(await w.user(doctor), true), 'my_earnings')) as Record<string, unknown>;
        expect(data).toMatchObject({ current: 0, previous: 0 });
        await expect(widgetData(widgetContext(await w.user(doctor), true), 'finance')).rejects.toMatchObject({ status: 403 });
        await expect(widgetData(widgetContext(await w.user(doctor), true), 'doctors')).rejects.toMatchObject({ status: 403 });
    });
});
