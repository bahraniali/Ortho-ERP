import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createJob, jobDetail, listJobs, moveJob } from '../src/domain/labwork/jobs.js';
import { labAccounts, labStatement, payLab } from '../src/domain/labwork/accounts.js';
import { allocate, invoiceableJobs, invoiceStatus, labInvoices, overdueInvoices, recordInvoice } from '../src/domain/labwork/invoices.js';
import { saveLab } from '../src/domain/labwork/labs.js';
import { earningsBoard, settleEarnings } from '../src/domain/payments/earnings.js';
import { treatmentProfits } from '../src/domain/payments/treatmentProfit.js';
import { startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** «فاکتور لابراتوار» (decisions/0292): the lab's real bill reconciled against the price list. */
describe('lab invoices', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };

    /** A job of the lab that came back, at its price-list cost, on a new treatment of the clinic's doctor. */
    async function returnedJob(lab: number, cost: number, title = 'روکش') {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const id = await createJob(owner, patient, { lab_id: lab, title, cost, treatment_id: t });
        await moveJob(owner, id, { to: 'sent', confirm_unpaid: true });
        await moveJob(owner, id, { to: 'received' });
        return { id, treatment: t };
    }

    it('splits an invoice by price and its status by payments', () => {
        expect(allocate(100, [30, 30, 40])).toEqual([30, 30, 40]);
        expect(allocate(101, [1, 1, 1])).toEqual([33, 33, 35]);
        expect(allocate(90, [0, 0])).toEqual([45, 45]);
        expect(allocate(99_000_000_000, [99_000_000_000, 1])).toEqual([98_999_999_999, 1]);
        expect([invoiceStatus(100, 0), invoiceStatus(100, 40), invoiceStatus(100, 100), invoiceStatus(100, 120)]).toEqual(['unpaid', 'partial', 'paid', 'paid']);
    });

    it('records an invoice with its jobs, owes its amount through an adjustment and shows it on the jobs', async () => {
        const owner = await w.user(w.owner);
        const fin = await w.user(w.finance);
        const lab = await saveLab(owner, null, { name: 'لابراتوار آریا' });
        const a = await returnedJob(lab, 20_000_000, 'روکش ۳۶');
        const b = await returnedJob(lab, 10_000_000, 'روکش ۴۶');
        const out = await createJob(owner, await w.patient(), { lab_id: lab, title: 'بریج', cost: 5_000_000 });
        expect((await invoiceableJobs(w.clinicId, lab)).map((j) => [j.id, j.priced])).toEqual([[b.id, 10_000_000], [a.id, 20_000_000]]);

        const today = localDate();
        expect(await errorsOf(recordInvoice(fin, lab, { number: 'F-1', issued_on: today, amount: 1, jobs: [] }))).toHaveProperty('jobs');
        expect(await errorsOf(recordInvoice(fin, lab, { number: 'F-1', issued_on: today, amount: 1, jobs: [{ id: out }] }))).toHaveProperty('jobs');
        expect(await errorsOf(recordInvoice(fin, lab, { number: 'F-1', issued_on: today, due_on: addDays(today, -1), amount: 1, jobs: [{ id: a.id }] }))).toHaveProperty('due_on');
        expect(await errorsOf(recordInvoice(fin, lab, { number: 'F-1', issued_on: today, amount: 33_000_000, jobs: [{ id: a.id, amount: 22_000_000 }, { id: b.id }] }))).toHaveProperty('jobs');
        expect(await errorsOf(recordInvoice(fin, lab, { number: 'F-1', issued_on: today, amount: 33_000_000, jobs: [{ id: a.id, amount: 22_000_000 }, { id: b.id, amount: 10_000_000 }] }))).toHaveProperty('jobs');

        const id = await recordInvoice(fin, lab, { number: 'F-1', issued_on: today, due_on: addDays(today, 10), amount: 33_000_000, jobs: [{ id: a.id, amount: 22_000_000 }, { id: b.id, amount: 11_000_000 }] });
        expect(await errorsOf(recordInvoice(fin, lab, { number: 'F-1', issued_on: today, amount: 1, jobs: [{ id: a.id }] }))).toHaveProperty('jobs');
        expect(await invoiceableJobs(w.clinicId, lab)).toEqual([]);

        const [inv] = await labInvoices(w.clinicId, lab);
        expect(inv).toMatchObject({ id, number: 'F-1', amount: 33_000_000, priced: 30_000_000, difference: 3_000_000, status: 'unpaid', overdue: false });
        expect(inv.jobs.map((j) => [j.id, j.priced, j.amount])).toEqual([[a.id, 20_000_000, 22_000_000], [b.id, 10_000_000, 11_000_000]]);

        // Old rows stay as they were; each job's difference is a new row naming the invoice.
        const rows = await db().selectFrom('lab_ledger').select(['job_id', 'kind', 'amount', 'effect', 'invoice_id']).where('lab_id', '=', lab).orderBy('id').execute();
        expect(rows).toEqual([
            { job_id: a.id, kind: 'cost', amount: 20_000_000, effect: 20_000_000, invoice_id: null },
            { job_id: b.id, kind: 'cost', amount: 10_000_000, effect: 10_000_000, invoice_id: null },
            { job_id: a.id, kind: 'adjust', amount: 2_000_000, effect: 2_000_000, invoice_id: id },
            { job_id: b.id, kind: 'adjust', amount: 1_000_000, effect: 1_000_000, invoice_id: id },
        ]);
        expect((await labAccounts(w.clinicId)).find((x) => x.id === lab)).toMatchObject({ costs: 33_000_000, balance: 33_000_000 });
        expect((await jobDetail(w.clinicId, a.id)).job.billing).toEqual({ amount: 22_000_000, invoice: { id, number: 'F-1', status: 'unpaid', status_label: 'تسویه‌نشده' } });
        expect((await listJobs(w.clinicId, 'ready', lab)).find((j) => j.id === out)!.billing).toEqual({ amount: 5_000_000, invoice: null });

        const profit = (await treatmentProfits(w.clinicId)).find((r) => r.id === a.treatment)!;
        expect(profit.lab).toBe(22_000_000);
        const audited = await db().selectFrom('audit_logs').select('action').where('action', '=', 'lab_invoice.recorded').execute();
        expect(audited.length).toBeGreaterThan(0);
    });

    it('splits an invoice without per-job amounts by price, a cheaper invoice owes less', async () => {
        const fin = await w.user(w.finance);
        const lab = await saveLab(await w.user(w.owner), null, { name: 'لابراتوار سپید' });
        const a = await returnedJob(lab, 30_000_000);
        const b = await returnedJob(lab, 10_000_000);
        await recordInvoice(fin, lab, { number: '77', issued_on: localDate(), amount: 36_000_000, jobs: [{ id: a.id }, { id: b.id }] });
        const [inv] = await labInvoices(w.clinicId, lab);
        expect(inv.jobs.map((j) => j.amount)).toEqual([27_000_000, 9_000_000]);
        expect(inv.difference).toBe(-4_000_000);
        expect((await labAccounts(w.clinicId)).find((x) => x.id === lab)!.balance).toBe(36_000_000);
        expect((await labStatement(w.clinicId, lab))[0]).toMatchObject({ kind: 'adjust', effect: -1_000_000, invoice: '77' });
    });

    it('links payments to an invoice: partial, settled, and overdue while unpaid after its due day', async () => {
        const fin = await w.user(w.finance);
        const owner = await w.user(w.owner);
        const lab = await saveLab(owner, null, { name: 'لابراتوار نور' });
        const other = await saveLab(owner, null, { name: 'لابراتوار دیگر' });
        const a = await returnedJob(lab, 8_000_000);
        const today = localDate();
        const id = await recordInvoice(fin, lab, { number: 'N-5', issued_on: addDays(today, -40), due_on: addDays(today, -10), amount: 8_000_000, jobs: [{ id: a.id }] });
        expect((await overdueInvoices(w.clinicId)).map((i) => i.id)).toContain(id);

        expect(await errorsOf(payLab(fin, other, { amount: 1_000, invoice_id: id }))).toHaveProperty('invoice_id');
        await payLab(fin, lab, { amount: 3_000_000, invoice_id: id });
        expect((await labInvoices(w.clinicId, lab))[0]).toMatchObject({ status: 'partial', paid: 3_000_000, remaining: 5_000_000, overdue: true });
        expect((await jobDetail(w.clinicId, a.id)).job.billing.invoice?.status).toBe('partial');
        await payLab(fin, lab, { amount: 5_000_000, invoice_id: id, note: 'کارت‌به‌کارت' });
        expect((await labInvoices(w.clinicId, lab))[0]).toMatchObject({ status: 'paid', status_label: 'تسویه‌شده', overdue: false });
        expect((await overdueInvoices(w.clinicId)).map((i) => i.id)).not.toContain(id);
        expect((await labStatement(w.clinicId, lab))[0]).toMatchObject({ kind: 'payment', invoice: 'N-5', balance: 0 });
    });

    it('lets only finance record invoices and see their files, sealed and kept to the clinic', async () => {
        const lab = await saveLab(await w.user(w.owner), null, { name: 'لابراتوار پارس' });
        const a = await returnedJob(lab, 4_000_000);
        const reception = await w.as(w.reception);
        expect((await reception.post(`/lab-work/accounts/${lab}/invoices`, { number: 'R', issued_on: localDate(), amount: 1, jobs: [{ id: a.id }] })).status).toBe(403);
        const fin = await w.as(w.finance);
        const res = await fin.post(`/lab-work/accounts/${lab}/invoices`, { number: 'P-1', issued_on: localDate(), amount: 4_000_000, jobs: [{ id: a.id }] });
        expect(res.status).toBe(200);
        const id = res.body.id as number;
        expect((await fin.raw(`/lab-work/invoices/${id}/file`, PNG, 'image/png')).status).toBe(200);
        const stored = await db().selectFrom('lab_invoices').select('file_path').where('id', '=', id).executeTakeFirstOrThrow();
        expect(stored.file_path).toContain('lab-invoices');
        const got = await fin.json(`/lab-work/invoices/${id}/file`);
        expect(got.status).toBe(200);
        expect(got.headers['content-type']).toBe('image/png');
        expect((await reception.json(`/lab-work/invoices/${id}/file`)).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).json(`/lab-work/invoices/${id}/file`)).status).toBe(404);
        await expect(invoiceableJobs(w.otherClinicId, lab)).rejects.toMatchObject({ status: 404 });
        expect((await fin.page(`/lab-work/accounts?lab=${lab}`)).body.props).toMatchObject({ invoices: [expect.objectContaining({ id, has_file: true })], invoiceable: [] });
    });

    it('corrects the doctor\'s lab cost on the day the invoice is recorded, never in a settled period', async () => {
        const fin = await w.user(w.finance);
        const lab = await saveLab(await w.user(w.owner), null, { name: 'لابراتوار مهتاب' });
        const a = await returnedJob(lab, 10_000_000);
        const today = localDate();
        const yesterday = addDays(today, -1);
        // The work came back yesterday and that day is settled with its price-list cost.
        await db().updateTable('lab_ledger').set({ occurred_at: new Date(Date.now() - 86_400_000) }).where('job_id', '=', a.id).execute();
        const settled = await settleEarnings(fin, { staff_id: w.clinicianStaffId, from: yesterday, to: yesterday });
        const before = await db().selectFrom('earning_settlements').selectAll().where('id', '=', settled).executeTakeFirstOrThrow();
        const pastLab = (await earningsBoard(w.clinicId, yesterday, yesterday, w.clinicianStaffId)).doctors[0].work.lab;
        const todayLab = (await earningsBoard(w.clinicId, today, today, w.clinicianStaffId)).doctors[0].work.lab;

        await recordInvoice(fin, lab, { number: 'M-1', issued_on: today, amount: 12_000_000, jobs: [{ id: a.id }] });
        expect(await db().selectFrom('earning_settlements').selectAll().where('id', '=', settled).executeTakeFirstOrThrow()).toEqual(before);
        expect((await earningsBoard(w.clinicId, yesterday, yesterday, w.clinicianStaffId)).doctors[0].work.lab).toBe(pastLab);
        expect((await earningsBoard(w.clinicId, today, today, w.clinicianStaffId)).doctors[0].work.lab - todayLab).toBe(2_000_000);
    });
});
