import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { bookingLock } from '../src/domain/payments/bookingLock.js';
import { saveBankAccount } from '../src/domain/payments/bankAccounts.js';
import { bounceCheque, chequeSummary, clearCheque, depositCheque, extendCheque, receivedCheques, returnCheque, transferCheque } from '../src/domain/payments/cheques.js';
import { saveSupplier } from '../src/domain/inventory/purchases.js';
import { labAccounts } from '../src/domain/labwork/accounts.js';
import { ledgerBalance } from '../src/domain/payments/ledger.js';
import { overdueInstallments, patientPlans } from '../src/domain/payments/plans.js';
import { payPlan, receivePayment } from '../src/domain/payments/receive.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «مدیریت چک», step 1: received cheques (decisions/0327). Amounts in rials. */
describe('received cheques', () => {
    let w: World;
    let sayad = 1000_0000_0000_0000;
    const nextSayad = () => String(sayad++);
    const cheque = (extra: object = {}) => ({ method: 'cheque', sayad_id: nextSayad(), bank: 'ملت', due_on: addDays(localDate(), 30), drawer: 'مینا رضایی', ...extra });
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return Object.keys((e as ValidationError).errors);
    };
    /** A patient with a two-installment plan of 10M each, the first one already past due. */
    const planned = async () => {
        const patient = await w.patient();
        const desk = await w.as(w.reception);
        expect((await desk.post(`/patients/${patient}/plans`, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: addDays(localDate(), -20) })).status).toBe(303);
        const plan = await db().selectFrom('payment_plans').select(['id']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        const installments = await db().selectFrom('plan_installments').select(['id', 'due_on']).where('plan_id', '=', plan.id).orderBy('seq').execute();
        return { patient, plan: plan.id, installments };
    };
    const chequeOf = async (patient: number) => db().selectFrom('cheques').selectAll().where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow();
    const statusesOf = async (chequeId: number) => (await db().selectFrom('payments').select('status').where('cheque_id', '=', chequeId).orderBy('id').execute()).map((p) => p.status);

    it('holds an installment by cheque: covered, not overdue and not owed twice, but nothing in the ledger until it clears', async () => {
        const { patient, plan, installments } = await planned();
        const desk = await w.user(w.reception);
        const finance = await w.user(w.finance);
        expect(await overdueInstallments(w.clinicId)).toEqual(expect.arrayContaining([expect.objectContaining({ id: installments[0].id })]));
        expect(await bookingLock(db(), w.clinicId, patient, null)).not.toBeNull();
        await receivePayment(desk, patient, cheque({ amount: 10_000_000, installment_id: installments[0].id, request_key: randomUUID() }));
        const c = await chequeOf(patient);
        expect(c).toMatchObject({ status: 'in_hand', direction: 'in', amount: 10_000_000, bank: 'ملت' });
        expect(await statusesOf(c.id)).toEqual(['held']);
        // Plan charged 20M; nothing paid yet.
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(20_000_000);
        expect((await overdueInstallments(w.clinicId)).some((i) => i.id === installments[0].id)).toBe(false);
        expect(await bookingLock(db(), w.clinicId, patient, null)).toBeNull();
        const [view] = await patientPlans(w.clinicId, patient);
        expect(view.installments[0]).toMatchObject({ paid: 0, held: 10_000_000, remaining: 0 });
        expect(await errorsOf(receivePayment(desk, patient, { amount: 1_000_000, method: 'cash', installment_id: installments[0].id }))).toEqual(['amount']);

        await clearCheque(finance, c.id);
        expect(await statusesOf(c.id)).toEqual(['paid']);
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(10_000_000);
        expect((await db().selectFrom('payment_plans').select('status').where('id', '=', plan).executeTakeFirstOrThrow()).status).toBe('active');
        // Cleared is final.
        expect(await errorsOf(bounceCheque(finance, c.id, { reason: 'اشتباه' }))).toEqual(['cheque']);
    });

    it('bounces back to owing: the installment is overdue again and finance gets a follow-up task that closes on the next payment', async () => {
        const { patient, installments } = await planned();
        const desk = await w.user(w.reception);
        const finance = await w.user(w.finance);
        await receivePayment(desk, patient, cheque({ amount: 10_000_000, installment_id: installments[0].id }));
        const c = await chequeOf(patient);
        expect(await errorsOf(bounceCheque(finance, c.id, { reason: '' }))).toEqual(['reason']);
        await bounceCheque(finance, c.id, { reason: 'کسری موجودی' });
        expect(await statusesOf(c.id)).toEqual(['failed']);
        expect((await overdueInstallments(w.clinicId)).some((i) => i.id === installments[0].id)).toBe(true);
        const task = await db().selectFrom('tasks').select(['id', 'title', 'status', 'patient_id']).where('open_ref', '=', `cheque:${c.id}:bounced`).executeTakeFirstOrThrow();
        expect(task).toMatchObject({ title: 'پیگیری چک برگشتی', patient_id: patient });
        await receivePayment(desk, patient, { amount: 10_000_000, method: 'cash', installment_id: installments[0].id });
        expect((await db().selectFrom('tasks').select('status').where('id', '=', task.id).executeTakeFirstOrThrow()).status).not.toBe('open');
        // A bounced cheque goes back to its owner; then nothing more can happen to it.
        await returnCheque(finance, c.id, { reason: 'تحویل به بیمار' });
        expect((await chequeOf(patient)).status).toBe('returned');
        expect(await errorsOf(clearCheque(finance, c.id))).toEqual(['cheque']);
    });

    it('pays several installments with one cheque, deposits it to an active account and completes the plan when it clears', async () => {
        const { patient, plan } = await planned();
        const desk = await w.user(w.reception);
        const finance = await w.user(w.finance);
        const owner = await w.user(w.owner);
        await payPlan(desk, plan, cheque({ amount: 20_000_000 }));
        const c = await chequeOf(patient);
        expect(await statusesOf(c.id)).toEqual(['held', 'held']);
        expect((await receivedCheques(w.clinicId, { group: 'open', patientId: patient }))[0].covers).toEqual(['قسط 1 ارتودنسی', 'قسط 2 ارتودنسی']);
        const account = await saveBankAccount(owner, null, { title: 'حساب جاری مطب', bank: 'ملت', iban: '۱۲۰۱۲۰۰۰۰۰۰۰۰۰۰۰۱۲۳۴۵۶۷۸' });
        expect((await db().selectFrom('bank_accounts').select('iban').where('id', '=', account).executeTakeFirstOrThrow()).iban).toBe('IR120120000000000012345678');
        const closed = await saveBankAccount(owner, null, { title: 'حساب بسته', bank: 'ملی', is_active: false });
        expect(await errorsOf(depositCheque(finance, c.id, { bank_account_id: closed }))).toEqual(['bank_account_id']);
        await depositCheque(finance, c.id, { bank_account_id: account });
        expect(await errorsOf(extendCheque(finance, c.id, { due_on: addDays(localDate(), 60), reason: 'درخواست بیمار' }))).toEqual(['cheque']);
        await clearCheque(finance, c.id);
        expect((await db().selectFrom('payment_plans').select('status').where('id', '=', plan).executeTakeFirstOrThrow()).status).toBe('completed');
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(0);
        const [row] = await receivedCheques(w.clinicId, { group: 'closed', patientId: patient });
        expect(row.history.map((h) => h.kind)).toEqual(['received', 'deposited', 'cleared']);
        expect(row.account).toBe('حساب جاری مطب');
    });

    it('extends a cheque in the safe, refuses a Sayad number twice, a visit fee or an advance by cheque', async () => {
        const patient = await w.patient();
        const desk = await w.user(w.reception);
        const finance = await w.user(w.finance);
        const first = cheque({ amount: 3_000_000 });
        await receivePayment(desk, patient, first);
        const c = await chequeOf(patient);
        expect(await statusesOf(c.id)).toEqual(['held']);
        expect(await errorsOf(receivePayment(desk, patient, { ...cheque({ amount: 3_000_000 }), sayad_id: first.sayad_id }))).toEqual(['sayad_id']);
        expect(await errorsOf(receivePayment(desk, patient, { ...cheque({ amount: 3_000_000 }), sayad_id: '123' }))).toEqual(['sayad_id']);
        expect(await errorsOf(receivePayment(desk, patient, { method: 'cheque', amount: 3_000_000, sayad_id: nextSayad(), bank: 'ملت' }))).toEqual(['due_on']);
        expect(await errorsOf(receivePayment(desk, patient, cheque({ amount: 3_000_000, appointment_id: 1 })))).toEqual(['method']);
        expect((await (await w.as(w.reception)).post(`/patients/${patient}/advances`, { ...cheque({ amount: 3_000_000 }), consent: true })).status).toBe(422);
        const later = addDays(localDate(), 45);
        expect(await errorsOf(extendCheque(finance, c.id, { due_on: c.due_on, reason: 'درخواست بیمار' }))).toEqual(['due_on']);
        await extendCheque(finance, c.id, { due_on: later, reason: 'درخواست بیمار' });
        const [row] = await receivedCheques(w.clinicId, { group: 'open', patientId: patient });
        expect(row.due_on).toBe(later);
        expect(row.history.at(-1)).toMatchObject({ kind: 'extended', data: { from: c.due_on, to: later } });
        // Money on account by cheque reaches the ledger only when it clears.
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(0);
        await clearCheque(finance, c.id);
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(-3_000_000);
    });

    it('passes a cheque on to a lab, which pays the lab at once; a bounce puts both debts back', async () => {
        const { patient, installments } = await planned();
        const desk = await w.user(w.reception);
        const finance = await w.user(w.finance);
        const lab = Number((await db().insertInto('dental_labs').values({ clinic_id: w.clinicId, name: `لابراتوار چک ${randomUUID().slice(0, 6)}` }).executeTakeFirstOrThrow()).insertId);
        await receivePayment(desk, patient, cheque({ amount: 10_000_000, installment_id: installments[0].id }));
        const c = await chequeOf(patient);
        const owed = async () => (await labAccounts(w.clinicId)).find((l) => l.id === lab)!;
        expect(await errorsOf(transferCheque(finance, c.id, { payee_kind: 'lab' }))).toEqual(['lab_id']);
        await transferCheque(finance, c.id, { payee_kind: 'lab', lab_id: lab, note: 'بابت روکش‌ها' });
        expect(await owed()).toMatchObject({ paid: 10_000_000, balance: -10_000_000 });
        const [row] = await receivedCheques(w.clinicId, { group: 'open', patientId: patient });
        expect(row).toMatchObject({ status: 'transferred', payee: { kind: 'lab', name: expect.stringContaining('لابراتوار چک') } });
        expect((await chequeSummary(w.clinicId)).transferred).toBeGreaterThanOrEqual(10_000_000);
        // Still the patient's held money: covered, not in the ledger, and nothing more can be done with the paper here.
        expect(await statusesOf(c.id)).toEqual(['held']);
        expect(await errorsOf(returnCheque(finance, c.id, { reason: 'اشتباه' }))).toEqual(['cheque']);
        await bounceCheque(finance, c.id, { reason: 'برگشت از لابراتوار' });
        expect(await owed()).toMatchObject({ paid: 0, balance: 0 });
        expect(await statusesOf(c.id)).toEqual(['failed']);
        expect((await overdueInstallments(w.clinicId)).some((i) => i.id === installments[0].id)).toBe(true);
    });

    it('passes a cheque on to a supplier or a named payee; clearing it then pays the patient', async () => {
        const patient = await w.patient();
        const desk = await w.user(w.reception);
        const finance = await w.user(w.finance);
        const supplier = await saveSupplier(finance, null, { name: `پخش چک ${randomUUID().slice(0, 6)}` });
        await receivePayment(desk, patient, cheque({ amount: 4_000_000 }));
        const first = await chequeOf(patient);
        expect(await errorsOf(transferCheque(finance, first.id, { payee_kind: 'supplier', supplier_id: 999_999 }))).toEqual(['supplier_id']);
        await transferCheque(finance, first.id, { payee_kind: 'supplier', supplier_id: supplier });
        await clearCheque(finance, first.id);
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(-4_000_000);
        await receivePayment(desk, patient, cheque({ amount: 1_000_000 }));
        const second = await chequeOf(patient);
        expect(await errorsOf(transferCheque(finance, second.id, { payee_kind: 'other', payee_name: '' }))).toEqual(['payee_name']);
        await transferCheque(finance, second.id, { payee_kind: 'other', payee_name: 'آقای صاحب‌خانه' });
        const [row] = await receivedCheques(w.clinicId, { group: 'open', patientId: patient });
        expect(row.payee).toMatchObject({ kind: 'other', name: 'آقای صاحب‌خانه' });
        expect(row.history.map((h) => h.kind)).toEqual(['received', 'transferred']);
        // Passed on is not in the safe: it cannot be extended or returned.
        expect(await errorsOf(extendCheque(finance, second.id, { due_on: addDays(localDate(), 90), reason: 'درخواست' }))).toEqual(['cheque']);
        expect(await errorsOf(returnCheque(finance, second.id, { reason: 'اشتباه' }))).toEqual(['cheque']);
    });

    it('lets the desk see cheques but only finance take their steps; never another clinic', async () => {
        const patient = await w.patient();
        await receivePayment(await w.user(w.reception), patient, cheque({ amount: 2_000_000 }));
        const c = await chequeOf(patient);
        const page = await (await w.as(w.reception)).page('/cheques?group=open');
        expect(page.status).toBe(200);
        expect(page.body.props.cheques.some((r: { id: number }) => r.id === c.id)).toBe(true);
        expect(page.body.props.can_act).toBe(false);
        expect((await (await w.as(w.reception)).post(`/cheques/${c.id}/clear`)).status).toBe(403);
        expect((await (await w.as(w.assistant)).page('/cheques')).status).toBe(403);
        expect((await (await w.as(w.finance)).post(`/cheques/${c.id}/clear`)).status).toBe(303);
        const other = await w.user(w.otherOwner, w.otherClinicId);
        await expect(clearCheque(other, c.id)).rejects.toBeInstanceOf(HttpError);
        expect(await receivedCheques(w.otherClinicId, { group: 'closed' })).toEqual([]);
        expect((await (await w.as(w.reception)).post('/bank-accounts', { title: 'حساب', bank: 'ملی' })).status).toBe(403);
    });
});
