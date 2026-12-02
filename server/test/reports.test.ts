import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { dashboardFor, widgetContext } from '../src/domain/dashboard/widgets.js';
import { bucketStart } from '../src/domain/datasets/aggregate.js';
import { reportContext, type ReportContext } from '../src/domain/reports/access.js';
import { catalogueFor, openReport } from '../src/domain/reports/catalogue.js';
import { checkDefinition } from '../src/domain/reports/definition.js';
import { presetRange } from '../src/domain/reports/periods.js';
import { pinData, pinReport, pinsFor } from '../src/domain/reports/pins.js';
import { READY_REPORTS } from '../src/domain/reports/ready.js';
import { runReport } from '../src/domain/reports/run.js';
import { deleteReport, savedReportsFor, saveReport, updateReport } from '../src/domain/reports/saved.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World, type Person } from './world.js';

/**
 * «گزارش‌ها» (decisions/0345): every ready report's figures on a seeded clinic, counted from the rows seeded here;
 * clinic isolation; who sees which report in the catalogue, the saved reports and the pins; the builder's checks.
 */
describe('reports', () => {
    let w: World;
    let doctor: Person;
    let doctorStaffId: number;
    const today = localDate();
    const lastMonth = addDays(bucketStart(today, 'month'), -1);
    const full = { clinic: true };
    const ctxOf = async (p: Person, clinicId?: number): Promise<ReportContext> => reportContext(await w.user(p, clinicId), full, today);

    async function patient(clinicId: number, first: string) {
        const r = await db().insertInto('patients').values({ clinic_id: clinicId, first_name: first, last_name: 'گزارش', mobile: '09121230000' }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    }

    async function appointment(clinicId: number, patientId: number, day: string, status: string, clinicianId: number | null) {
        const type = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).orderBy('id').executeTakeFirstOrThrow();
        await db()
            .insertInto('appointments')
            .values({ clinic_id: clinicId, patient_id: patientId, appointment_type_id: type.id, clinician_id: clinicianId, day, starts_at: zonedInstant(day, 600), ends_at: zonedInstant(day, 630), status })
            .execute();
    }

    const paid = (clinicId: number, patientId: number, amount: number, method: string, day: string) => ({ clinic_id: clinicId, patient_id: patientId, amount, method, status: 'paid', paid_at: zonedInstant(day, 600) });

    let mina: number;
    let sara: number;
    let treatmentId: number;

    beforeAll(async () => {
        w = await World.build();
        await addStaff(await w.user(w.owner), { name: 'دکتر رضا موسوی', mobile: '09120000077', role: 'clinician' });
        const u = await db().selectFrom('users').select('id').where('mobile', '=', '09120000077').executeTakeFirstOrThrow();
        doctor = { id: u.id, mobile: '09120000077' };
        doctorStaffId = (await db().selectFrom('staff').select('id').where('user_id', '=', u.id).executeTakeFirstOrThrow()).id;

        mina = await patient(w.clinicId, 'مینا');
        sara = await patient(w.clinicId, 'سارا');
        const stranger = await patient(w.otherClinicId, 'غریبه');

        await db()
            .insertInto('payments')
            .values([
                paid(w.clinicId, mina, 2_000_000, 'cash', today),
                paid(w.clinicId, mina, 3_000_000, 'card', today),
                paid(w.clinicId, sara, 1_000_000, 'cash', lastMonth),
                // Older than 12 months: outside «درآمد ماه به ماه».
                paid(w.clinicId, sara, 9_000_000, 'cash', addDays(today, -400)),
                { clinic_id: w.clinicId, patient_id: mina, amount: 4_000_000, method: 'zarinpal', status: 'failed' },
                paid(w.otherClinicId, stranger, 7_000_000, 'cash', today),
            ])
            .execute();

        // The owner treats: one visit finished today, one no-show; the other doctor one finished visit; one cancelled.
        await appointment(w.clinicId, mina, today, 'completed', w.clinicianStaffId);
        await appointment(w.clinicId, sara, today, 'no_show', w.clinicianStaffId);
        await appointment(w.clinicId, sara, today, 'completed', doctorStaffId);
        await appointment(w.clinicId, mina, today, 'cancelled_by_patient', doctorStaffId);
        await appointment(w.clinicId, mina, addDays(today, 1), 'confirmed', w.clinicianStaffId);
        await appointment(w.otherClinicId, stranger, today, 'completed', null);

        // Mina starts orthodontics with the owner; Sara had a treatment long ago and starts another with the other doctor.
        const owner = await w.user(w.owner);
        treatmentId = await startTreatment(owner, mina, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const old = await startTreatment(owner, sara, { service_id: await w.serviceId('ortho_fixed'), clinician_id: doctorStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await db().updateTable('patient_treatments').set({ started_at: zonedInstant(addDays(today, -500), 600), status: 'completed', ended_at: zonedInstant(addDays(today, -200), 600) }).where('id', '=', old).execute();
        await startTreatment(owner, sara, { service_id: await w.serviceId('ortho_fixed'), clinician_id: doctorStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await startTreatment(await w.user(w.otherOwner, w.otherClinicId), stranger, { service_id: await w.serviceId('ortho_fixed', w.otherClinicId), clinician_id: null, form: { jaw: 'both', bracket: 'metal', months: '18' } }).catch(() => undefined);

        // Two proposals: one accepted, one declined.
        const bundle = (await db().selectFrom('patient_treatments').select('bundle_id').where('id', '=', treatmentId).executeTakeFirstOrThrow()).bundle_id!;
        const proposal = (status: string, amount: number) => ({ clinic_id: w.clinicId, bundle_id: bundle, patient_id: mina, status, valid_until: addDays(today, 10), amount, payable: amount, snapshot: '[]', options: '[]' });
        await db().insertInto('plan_proposals').values([proposal('accepted', 50_000_000), proposal('declined', 30_000_000)]).execute();

        await db()
            .insertInto('leads')
            .values([
                { clinic_id: w.clinicId, name: 'از اینستاگرام', mobile: '09125550001', status: 'won', source: 'instagram' },
                { clinic_id: w.clinicId, name: 'از اینستاگرام ۲', mobile: '09125550002', status: 'won', source: 'instagram' },
                { clinic_id: w.clinicId, name: 'معرفی', mobile: '09125550003', status: 'won', source: 'referral' },
                { clinic_id: w.clinicId, name: 'هنوز نه', mobile: '09125550004', status: 'new', source: 'instagram', next_follow_up_on: today },
                { clinic_id: w.otherClinicId, name: 'دیگری', mobile: '09125550005', status: 'won', source: 'instagram' },
            ])
            .execute();
    });

    const ready = (key: string) => READY_REPORTS.find((r) => r.key === key)!;
    async function run(p: Person, key: string, query: Record<string, string> = {}) {
        const ctx = await ctxOf(p);
        const report = await openReport(ctx, key);
        return runReport(ctx.user, report.definition, { query, own: report.own, today });
    }
    const byLabel = (r: Awaited<ReturnType<typeof run>>, i = 0) => Object.fromEntries(r.groups.map((g) => [g.labels.join(' / '), g.values[i]]));

    it('has ready reports that fit their datasets', () => {
        for (const r of READY_REPORTS) expect(checkDefinition(r.definition)).toEqual(r.definition);
        expect(new Set(READY_REPORTS.map((r) => r.key)).size).toBe(READY_REPORTS.length);
    });

    it('counts income by month and by method from paid payments of this clinic only', async () => {
        const months = await run(w.owner, 'income_by_month');
        expect(months.totals).toEqual([6_000_000, 3]);
        expect(months.groups).toHaveLength(2);
        // Oldest month first.
        expect(months.groups.map((g) => g.values[0])).toEqual([1_000_000, 5_000_000]);
        expect(months.series.map((s) => s.value)).toEqual([1_000_000, 5_000_000]);

        const methods = await run(w.owner, 'income_by_method');
        expect(byLabel(methods)).toEqual({ 'کارت‌به‌کارت': 3_000_000, نقدی: 2_000_000 });
        // A period chosen on the page replaces the report's own.
        const year = await run(w.owner, 'income_by_method', { f: '1', period_from: addDays(today, -500), period_to: today });
        expect(year.totals[0]).toBe(15_000_000);
    });

    it('gives each doctor their visits, treatments started and no-shows', async () => {
        const r = await run(w.owner, 'doctor_performance', { f: '1', preset: 'last_30_days' });
        const owner = r.groups.find((g) => g.labels[0] === 'دکتر سارا احمدی')!;
        const other = r.groups.find((g) => g.labels[0] === 'دکتر رضا موسوی')!;
        expect(owner.values.slice(0, 2)).toEqual([1, 1]);
        expect(other.values.slice(0, 2)).toEqual([1, 1]);
        expect(r.totals.slice(0, 2)).toEqual([2, 2]);
    });

    it('counts proposals by outcome, and treatments by month, branch and returning patients', async () => {
        const plans = await run(w.owner, 'plan_acceptance');
        expect(byLabel(plans)).toEqual({ 'پذیرفته شد': 1, 'رد شد': 1 });
        expect(plans.totals).toEqual([2, 80_000_000]);

        const months = await run(w.owner, 'treatments_by_month');
        expect(months.totals).toEqual([2]);
        const returning = await run(w.owner, 'returning_patients');
        expect(Object.entries(byLabel(returning)).map(([k, v]) => [k.split(' / ')[1], v]).sort()).toEqual([['بله', 1], ['خیر', 1]]);
    });

    it('scopes a doctor\'s reports to themselves, whatever the page sends', async () => {
        const mine = await run(w.owner, 'my_patients', { f: '1', doctor: String(doctorStaffId) });
        expect(mine.totals).toEqual([1]);
        expect(mine.rows.cells.map((c) => c[1])).toEqual(['مینا گزارش']);
        const theirs = await run(doctor, 'my_patients');
        expect(theirs.totals).toEqual([1]);
        expect(theirs.rows.cells.map((c) => c[1])).toEqual(['سارا گزارش']);
        expect((await run(w.owner, 'my_visits')).totals).toEqual([1]);
        // Reception takes no patients: no «من» reports.
        await expect(openReport(await ctxOf(w.reception), 'my_patients')).rejects.toMatchObject({ status: 403 });
    });

    it('gives reception the days ahead, the missed visits and the calls to make', async () => {
        const ahead = await run(w.reception, 'appointments_ahead');
        expect(ahead.totals).toEqual([5]);
        const missed = await run(w.reception, 'missed_by_week');
        expect(missed.totals).toEqual([2]);
        expect(missed.groups.map((g) => g.labels[1]).sort()).toEqual(['عدم حضور', 'لغو توسط بیمار']);
        const due = await run(w.reception, 'leads_due');
        expect(due.totals).toEqual([1]);

        // A patient of the owner's in treatment for 100 days with no visit and nothing booked: behind, not lost yet.
        const kaveh = await patient(w.clinicId, 'کاوه');
        const t = await startTreatment(await w.user(w.owner), kaveh, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await db().updateTable('patient_treatments').set({ started_at: zonedInstant(addDays(today, -100), 600) }).where('id', '=', t).execute();
        const calls = await run(w.reception, 'to_call');
        expect(byLabel(calls)).toEqual({ 'عقب‌افتاده': 1 });
        expect(calls.rows.cells[0].slice(0, 4)).toEqual(['کاوه گزارش', '09121230000', expect.any(String), 'دکتر سارا احمدی']);
        expect((await run(w.owner, 'my_behind')).totals).toEqual([1]);
        expect((await run(doctor, 'my_behind')).totals).toEqual([0]);
        await db().deleteFrom('patient_treatments').where('id', '=', t).execute();
    });

    it('lists debtors with what they owe', async () => {
        await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: sara, kind: 'charge', amount: 12_000_000, effect: 12_000_000, occurred_at: new Date() }).execute();
        const r = await run(w.finance, 'debts');
        const owed = await db().selectFrom('patient_ledger').select(['patient_id', (eb) => eb.fn.sum<number>('effect').as('s')]).where('clinic_id', '=', w.clinicId).groupBy('patient_id').having((h) => h.fn.sum('effect'), '>', 0).execute();
        expect(r.totals).toEqual([owed.length, owed.reduce((s, o) => s + Number(o.s), 0)]);
        expect(r.rows.cells.some((c) => c[1] === 'سارا')).toBe(true);
    });

    it('counts patients by source from enquiries that started treatment', async () => {
        const r = await run(w.owner, 'patients_by_source');
        expect(r.totals).toEqual([3]);
        expect(r.groups.map((g) => g.values[0])).toEqual([2, 1]);
    });

    it('shows each person only the reports they may see', async () => {
        const titles = async (p: Person, fullClinic = true) => {
            const c = await catalogueFor(await reportContext(await w.user(p), { clinic: fullClinic }, today));
            return { audiences: c.audiences.map((a) => a.key), refs: c.audiences.flatMap((a) => a.reports.map((r) => r.ref)), build: c.can_build };
        };
        const owner = await titles(w.owner);
        expect(owner.refs).toEqual(expect.arrayContaining(['income_by_month', 'doctor_performance', 'my_patients', 'kpis', 'consultations', 'staff', 'patients_by_source', 'payroll', 'forecast']));
        expect(owner.build).toBe(true);
        const desk = await titles(w.reception);
        expect(desk.refs).toEqual(expect.arrayContaining(['appointments_ahead', 'missed_by_week', 'to_call', 'leads_due', 'debts', 'payments_by_method']));
        expect(desk.refs).not.toContain('income_by_month');
        expect(desk.refs).not.toContain('doctor_performance');
        expect(desk.refs).not.toContain('kpis');
        expect(desk.refs).not.toContain('forecast');
        expect(desk.build).toBe(false);
        const doc = await titles(doctor);
        expect(doc.refs).toEqual(expect.arrayContaining(['my_patients', 'my_visits', 'my_behind', 'my_earnings']));
        expect(doc.refs).not.toContain('debts');
        expect(doc.refs).not.toContain('payments_by_method');
        const money = await titles(w.finance);
        expect(money.refs).toEqual(expect.arrayContaining(['payments_by_method', 'doctor_earnings', 'earnings', 'payroll', 'debts']));
        expect(money.refs).not.toContain('to_call');
        // Without the full clinic only the patients' own list is left.
        expect((await titles(w.owner, false)).refs).toEqual(['debts']);
        // A practice in one branch has no branch comparison.
        expect(owner.refs).toContain('branches');
        await db().updateTable('clinics').set({ branches: JSON.stringify(['general']) }).where('id', '=', w.clinicId).execute();
        expect((await titles(w.owner)).refs).not.toContain('branches');
        await db().updateTable('clinics').set({ branches: null }).where('id', '=', w.clinicId).execute();
    });

    it('checks a builder\'s definition against its dataset', () => {
        const base = { dataset: 'payments', filters: {}, period: null, group_by: ['method'], measures: [{ fn: 'count' }], chart: 'bar' };
        expect(checkDefinition(base)).toMatchObject({ dataset: 'payments' });
        expect(() => checkDefinition({ ...base, dataset: 'nothing' })).toThrow(/دیگر در گزارش‌ها نیست/);
        expect(() => checkDefinition({ ...base, group_by: ['patient'] })).toThrow();
        expect(() => checkDefinition({ ...base, group_by: ['method:month'] })).toThrow();
        expect(() => checkDefinition({ ...base, group_by: ['method', 'status', 'day'] })).toThrow();
        expect(() => checkDefinition({ ...base, measures: [{ fn: 'sum', column: 'mobile' }] })).toThrow();
        expect(() => checkDefinition({ ...base, measures: [] })).toThrow();
        expect(() => checkDefinition({ ...base, filters: { colour: 'red' } })).toThrow(/فیلتر/);
        expect(() => checkDefinition({ ...base, filters: { method: 'gold' } })).toThrow(/فیلتر/);
        expect(() => checkDefinition({ ...base, period: { filter: 'method', preset: 'today' } })).toThrow();
        expect(checkDefinition({ ...base, group_by: ['day:week'], period: { filter: 'period', preset: 'this_year' } }).period).toEqual({ filter: 'period', preset: 'this_year' });
    });

    it('turns periods in words into days', () => {
        expect(presetRange('today_tomorrow', '2026-11-15')).toEqual({ from: '2026-11-15', to: '2026-11-16' });
        // 1405/08/24: this month from 1405/08/01, this year from 1405/01/01, 12 months from 1404/09/01.
        expect(presetRange('this_month', '2026-11-15')).toEqual({ from: '2026-10-23', to: '2026-11-15' });
        expect(presetRange('this_year', '2026-11-15')).toEqual({ from: '2026-03-21', to: '2026-11-15' });
        expect(presetRange('last_12_months', '2026-11-15').from).toBe('2025-11-22');
        // 2026-11-14 is a Saturday.
        expect(presetRange('last_12_weeks', '2026-11-15').from).toBe(addDays('2026-11-14', -77));
    });

    it('keeps saved reports to their maker or the clinic, and re-checks them on every read', async () => {
        const owner = await ctxOf(w.owner);
        const definition = { dataset: 'appointments', filters: {}, period: { filter: 'period', preset: 'last_30_days' }, group_by: ['status'], measures: [{ fn: 'count' }], chart: 'bar' };
        const privateId = await saveReport(owner, { name: 'نوبت‌ها به تفکیک وضعیت', shared: false, definition });
        const sharedId = await saveReport(owner, { name: 'پیگیری‌ها', shared: true, definition: { dataset: 'follow_up', filters: {}, period: null, group_by: ['kind'], measures: [{ fn: 'count' }], chart: 'bar' } });
        await expect(saveReport(owner, { name: '', shared: false, definition })).rejects.toThrow();
        await expect(saveReport(owner, { name: 'بد', shared: false, definition: { ...definition, group_by: ['patient'] } })).rejects.toThrow();

        expect((await savedReportsFor(owner)).map((s) => s.name).sort()).toEqual(['نوبت‌ها به تفکیک وضعیت', 'پیگیری‌ها'].sort());
        // Finance builds reports but does not book patients back: the shared follow-up report is not theirs to see.
        expect(await savedReportsFor(await ctxOf(w.finance))).toEqual([]);
        // Reception has no `reports.view`.
        expect(await savedReportsFor(await ctxOf(w.reception))).toEqual([]);
        // Another clinic never sees them.
        await expect(openReport(await ctxOf(w.otherOwner, w.otherClinicId), String(sharedId))).rejects.toMatchObject({ status: 404 });

        const opened = await openReport(owner, String(privateId));
        const result = await runReport(owner.user, opened.definition, { today });
        // Today's four visits; tomorrow's is past the period's end.
        expect(result.totals).toEqual([4]);

        // Shared with the clinic: finance sees it (appointments.view), not before.
        await expect(openReport(await ctxOf(w.finance), String(privateId))).rejects.toMatchObject({ status: 404 });
        await updateReport(owner, privateId, { name: 'نوبت‌ها', shared: true, definition });
        expect((await openReport(await ctxOf(w.finance), String(privateId))).title).toBe('نوبت‌ها');
        await expect(updateReport(await ctxOf(w.finance), privateId, { name: 'مال من', shared: true, definition })).rejects.toMatchObject({ status: 404 });

        // A dataset that changed: the report is listed as broken to its maker and never run.
        await db().updateTable('saved_reports').set({ definition: JSON.stringify({ ...definition, group_by: ['note'] }) }).where('id', '=', sharedId).execute();
        expect((await savedReportsFor(owner)).find((s) => s.id === sharedId)?.broken).toBeTruthy();
        await expect(openReport(owner, String(sharedId))).rejects.toMatchObject({ status: 422 });
        await deleteReport(owner.user, sharedId);
    });

    it('pins a report\'s figure to «خانه» while the person may still see it', async () => {
        const fin = await ctxOf(w.finance);
        const pinId = await pinReport(fin, { report: 'payments_by_method', display: 'chart' });
        expect(await pinReport(fin, { report: 'payments_by_method', display: 'figure' })).toBe(pinId);
        await expect(pinReport(fin, { report: 'to_call' })).rejects.toMatchObject({ status: 403 });

        const placed = await dashboardFor(widgetContext(fin.user, true, today));
        const pins = placed.find((p) => p.key === 'pins')!;
        expect(pins).toMatchObject({ eager: true, data: { pins: [{ id: pinId, ref: 'payments_by_method', display: 'figure' }] } });
        const figure = await pinData(fin, pinId);
        expect(figure.headline).toEqual({ label: 'تعداد', kind: 'number', value: (await run(w.finance, 'payments_by_method')).totals[0] });

        // A shared saved report pinned by finance disappears from their «خانه» once the maker stops sharing it.
        const owner = await ctxOf(w.owner);
        const definition = { dataset: 'payments', filters: { status: 'paid' }, period: null, group_by: [], measures: [{ fn: 'sum', column: 'amount' }], chart: 'none' };
        const savedId = await saveReport(owner, { name: 'همهٔ دریافتی‌ها', shared: true, definition });
        const savedPin = await pinReport(fin, { report: String(savedId) });
        expect((await pinData(fin, savedPin)).headline.value).toBe(15_000_000);
        await updateReport(owner, savedId, { name: 'همهٔ دریافتی‌ها', shared: false, definition });
        expect((await pinsFor(fin)).map((p) => p.id)).toEqual([pinId]);
        await expect(pinData(fin, savedPin)).rejects.toMatchObject({ status: 404 });
        // Nobody reads another person's pin.
        await expect(pinData(owner, pinId)).rejects.toMatchObject({ status: 404 });
        // Deleting a saved report takes its pins off every «خانه».
        await deleteReport(owner.user, savedId);
        expect(await db().selectFrom('dashboard_pins').select('id').where('saved_report_id', '=', savedId).execute()).toEqual([]);
    });

    it('guards the pages over HTTP', async () => {
        const desk = await w.as(w.reception);
        const index = await desk.page('/reports');
        expect(index.status).toBe(200);
        expect(index.body.component).toBe('Reports/Index');
        expect((await desk.page('/reports/income_by_month')).status).toBe(403);
        expect((await desk.page('/reports/builder')).status).toBe(403);
        expect((await desk.page('/reports/nothing')).status).toBe(404);
        const show = await desk.page('/reports/appointments_ahead');
        expect(show.body.props.result.totals).toEqual([5]);

        const boss = await w.as(w.owner);
        const page = await boss.page('/reports/income_by_month');
        expect(page.body.props.result.totals).toEqual([6_000_000, 3]);
        const file = await boss.get('/reports/income_by_month/excel');
        expect(file.status).toBe(200);
        expect(file.headers['content-type']).toContain('spreadsheetml');
        // Reception has no `data.export`.
        expect((await desk.get('/reports/appointments_ahead/excel')).status).toBe(403);
        const audit = await db().selectFrom('audit_logs').select('action').where('action', '=', 'report.exported').execute();
        expect(audit).toHaveLength(1);

        const built = await boss.page(`/reports/builder?d=${encodeURIComponent(JSON.stringify({ dataset: 'payments', filters: { status: 'paid' }, group_by: ['method'], measures: [{ fn: 'count' }] }))}`);
        expect(built.body.props.result.totals).toEqual([4]);
        const bad = await boss.page(`/reports/builder?d=${encodeURIComponent(JSON.stringify({ dataset: 'payments', group_by: ['patient'], measures: [{ fn: 'count' }] }))}`);
        expect(bad.body.props.problems.group_by).toBeTruthy();

        const saved = await boss.inertia('post', '/reports/saved', { name: 'روش‌ها', shared: false, definition: { dataset: 'payments', filters: {}, group_by: ['method'], measures: [{ fn: 'count' }] } });
        expect(saved.status).toBe(303);
        const id = Number(String(saved.headers.location).split('/').pop());
        expect((await boss.inertia('post', '/dashboard/pins', { report: String(id) })).status).toBe(303);
        const pin = await db().selectFrom('dashboard_pins').select('id').where('saved_report_id', '=', id).executeTakeFirstOrThrow();
        // The four recorded payments of the clinic (the failed gateway attempt is not one).
        expect((await boss.json(`/dashboard/pins/${pin.id}`)).body.data.headline.value).toBe(4);
        expect((await desk.json(`/dashboard/pins/${pin.id}`)).status).toBe(404);
    });
});
