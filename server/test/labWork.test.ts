import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createJob, listJobs, moveJob, patientJobs } from '../src/domain/labwork/jobs.js';
import { labAccounts, labStatement, payLab } from '../src/domain/labwork/accounts.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { earningOf, earningsBoard, saveEarningRule } from '../src/domain/payments/earnings.js';
import { treatmentProfits } from '../src/domain/payments/treatmentProfit.js';
import { startTreatment } from '../src/domain/services/store.js';
import { patientBundles } from '../src/domain/treatments/bundles.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «کار لابراتوار» (decisions/0203): a crown from the order to the patient and the lab's account. */
describe('lab work', () => {
    let w: World;
    let lab: number;
    let price: number;
    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        lab = await saveLab(owner, null, { name: 'لابراتوار مهر', phone: '02144556677' });
        await saveLabPrice(owner, lab, null, { name: 'روکش زیرکونیا', price: 25_000_000, turnaround_days: 5 });
        price = (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', lab).executeTakeFirstOrThrow()).id;
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    const statusOf = async (id: number) => (await db().selectFrom('lab_jobs').select(['status', 'due_on']).where('id', '=', id).executeTakeFirstOrThrow());

    it('follows a crown from ready to delivered, warns about debt, owes the lab once and shows on the bundle', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const id = await createJob(owner, patient, { lab_id: lab, price_id: price, treatment_id: t, teeth: [36], shade: 'A2' });
        expect((await patientJobs(w.clinicId, patient))[0]).toMatchObject({ title: 'روکش زیرکونیا', cost: 25_000_000, status: 'ready', teeth: [36], clinician: expect.any(String) });
        expect(await errorsOf(moveJob(owner, id, { to: 'received' }))).toHaveProperty('to');

        await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: patient, treatment_id: t, kind: 'charge', amount: 10_000_000, effect: 10_000_000, ref: 'test:debt', occurred_at: new Date() }).execute();
        expect((await errorsOf(moveJob(owner, id, { to: 'sent' }))).confirm_unpaid).toContain('بدهکار');
        await moveJob(owner, id, { to: 'sent', confirm_unpaid: true });
        expect(await statusOf(id)).toMatchObject({ status: 'sent', due_on: addDays(localDate(), 5) });
        const bundle = (await patientBundles(w.clinicId, patient)).find((b) => b.treatment_ids.includes(t))!;
        expect(bundle.state).toMatchObject({ code: 'lab', late: false });

        await db().updateTable('lab_jobs').set({ due_on: addDays(localDate(), -1) }).where('id', '=', id).execute();
        expect((await listJobs(w.clinicId, 'late')).map((j) => j.id)).toContain(id);

        await moveJob(owner, id, { to: 'received' });
        await moveJob(owner, id, { to: 'try_in' });
        expect(await errorsOf(moveJob(owner, id, { to: 'sent', confirm_unpaid: true }))).toHaveProperty('note');
        await moveJob(owner, id, { to: 'sent', note: 'تماس پروگزیمال کم است.', confirm_unpaid: true });
        await moveJob(owner, id, { to: 'received' });
        await moveJob(owner, id, { to: 'delivered' });
        const owed = await db().selectFrom('lab_ledger').select(['kind', 'effect']).where('job_id', '=', id).execute();
        expect(owed).toEqual([{ kind: 'cost', effect: 25_000_000 }]);
        const events = await db().selectFrom('lab_job_events').select('status').where('job_id', '=', id).orderBy('id').execute();
        expect(events.map((e) => e.status)).toEqual(['ready', 'sent', 'received', 'try_in', 'sent', 'received', 'delivered']);
    });

    it('remakes a failed job free when the lab is at fault, and keeps the old one', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const id = await createJob(owner, patient, { lab_id: lab, price_id: price });
        await moveJob(owner, id, { to: 'sent' });
        expect(await errorsOf(moveJob(owner, id, { to: 'remake' }))).toHaveProperty('note');
        const { id: fresh } = await moveJob(owner, id, { to: 'remake', note: 'رنگ با دندان مجاور نمی‌خواند.' });
        expect(fresh).not.toBe(id);
        expect((await statusOf(id)).status).toBe('remade');
        const remade = await db().selectFrom('lab_jobs').select(['status', 'cost', 'remake_of']).where('id', '=', fresh).executeTakeFirstOrThrow();
        expect(remade).toMatchObject({ status: 'ready', cost: 0, remake_of: id });
    });

    it('prints the slip with its QR, and keeps other clinics out', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const id = await createJob(owner, patient, { lab_id: lab, title: 'نایت‌گارد', teeth: [] });
        const page = (await (await w.as(w.owner)).get(`/lab-work/${id}/slip`)).text;
        expect(page).toContain('نایت‌گارد');
        expect(page).toContain('<svg');
        // The slip is now the order's page in the clinic's letterhead (decisions/0291).
        expect(page).toContain('شمارهٔ سفارش');
        const other = await w.as(w.otherOwner);
        expect((await other.get(`/lab-work/${id}`)).status).toBe(404);
        const foreign = await w.patient(w.otherClinicId, 'غریبه');
        await expect(createJob(owner, foreign, { lab_id: lab, title: 'روکش' })).rejects.toMatchObject({ status: 404 });
    });

    it('keeps each lab\'s account, takes payments and counts the lab cost in earnings and treatment profit', async () => {
        const owner = await w.user(w.owner);
        const fin = await w.user(w.finance);
        const patient = await w.patient();
        const own = await saveLab(owner, null, { name: 'لابراتوار نگین' });
        const t = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const job = await createJob(owner, patient, { lab_id: own, title: 'بریج سه‌واحدی', cost: 40_000_000, treatment_id: t });
        const today = localDate();
        const labBefore = (await earningsBoard(w.clinicId, today, today, w.clinicianStaffId)).doctors[0].work.lab;
        await moveJob(owner, job, { to: 'sent', confirm_unpaid: true });
        await moveJob(owner, job, { to: 'received' });

        expect((await labAccounts(w.clinicId)).find((a) => a.id === own)).toMatchObject({ costs: 40_000_000, paid: 0, balance: 40_000_000 });
        await expect(payLab(fin, own, { amount: 0 })).rejects.toBeInstanceOf(ValidationError);
        await payLab(fin, own, { amount: 15_000_000, note: 'کارت‌به‌کارت' });
        expect((await labAccounts(w.clinicId)).find((a) => a.id === own)).toMatchObject({ paid: 15_000_000, balance: 25_000_000 });
        expect((await labStatement(w.clinicId, own)).map((r) => [r.kind, r.balance])).toEqual([['payment', 25_000_000], ['cost', 40_000_000]]);
        await expect(labStatement(w.otherClinicId, own)).rejects.toMatchObject({ status: 404 });
        expect((await (await w.as(w.reception)).get('/lab-work/accounts')).status).toBe(403);
        expect((await (await w.as(w.finance)).get(`/lab-work/accounts?lab=${own}`)).status).toBe(200);

        const doctor = (await earningsBoard(w.clinicId, today, today, w.clinicianStaffId)).doctors[0];
        expect(doctor.work.lab - labBefore).toBe(40_000_000);
        await saveEarningRule(fin, { staff_id: w.clinicianStaffId, basis: 'none', deduct_lab: true });
        expect((await earningsBoard(w.clinicId, today, today, w.clinicianStaffId)).doctors[0].rule.deduct_lab).toBe(false);
        const work = { billed: 100_000_000, collected: 0, materials: 0, lab: 40_000_000, catalogue: 0, actions: {} };
        const rule = { id: 1, version: 1, basis: 'billed' as const, percent: 30, deduct_materials: false, deduct_lab: true, per_action: {} };
        expect(earningOf(rule, work).share).toBe(18_000_000);
        expect(earningOf({ ...rule, deduct_lab: false }, work).share).toBe(30_000_000);

        const profit = (await treatmentProfits(w.clinicId)).find((r) => r.id === t)!;
        expect(profit.lab).toBe(40_000_000);
        expect(profit.margin).toBe(profit.billed - profit.materials - 40_000_000);
    });
});
