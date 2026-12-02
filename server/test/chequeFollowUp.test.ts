import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { journal } from '../src/domain/payments/accountingExport.js';
import { saveBankAccount } from '../src/domain/payments/bankAccounts.js';
import { notifyCheques } from '../src/domain/payments/chequeNotices.js';
import { bounceCheque, clearCheque, extendCheque, transferCheque } from '../src/domain/payments/cheques.js';
import { issueCheque, passIssuedCheque, saveChequebook, voidLeaf } from '../src/domain/payments/issuedCheques.js';
import { receivePayment } from '../src/domain/payments/receive.js';
import { tillDay } from '../src/domain/payments/till.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «مدیریت چک», step 4 (decisions/0330): due-date notices, the till and the accounting export. Amounts in rials. */
describe('cheque follow-up', () => {
    let w: World;
    let sayad = 2000_0000_0000_0000;
    const cheque = (amount: number, dueIn: number) => ({ method: 'cheque', amount, sayad_id: String(sayad++), bank: 'ملت', due_on: addDays(localDate(), dueIn) });
    beforeAll(async () => {
        w = await World.build();
    });
    const latest = async (patient: number) => (await db().selectFrom('cheques').select('id').where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;

    it('tells the patient and finance before a cheque is due, once per due date', async () => {
        const patient = await w.patient();
        // A connected wallet and a mobile are what let a patient be told by message; nothing is sent from here.
        await db().updateTable('clinics').set({ core_account_id: 'acct-cheques' }).where('id', '=', w.clinicId).execute();
        await db().updateTable('patients').set({ first_name: 'مینا', mobile: '09351234567' }).where('id', '=', patient).execute();
        await receivePayment(await w.user(w.reception), patient, cheque(6_000_000, 2));
        await receivePayment(await w.user(w.reception), patient, cheque(1_000_000, 20));
        const notices = () => db().selectFrom('notifications').select(['event', 'title', 'staff_id', 'dedupe_key']).where('event', '=', 'cheque.due').where('title', 'like', '%مینا%').execute();
        expect(await notifyCheques()).toBeGreaterThan(0);
        const first = await notices();
        expect(first.some((n) => n.staff_id === null && n.title.startsWith('مینا عزیز، چک شما به مبلغ ۶۰۰٬۰۰۰ تومان'))).toBe(true);
        expect(first.some((n) => n.staff_id !== null)).toBe(true);
        expect(first.every((n) => !n.title.includes('۱۰۰٬۰۰۰ تومان'))).toBe(true);
        await notifyCheques();
        expect((await notices()).length).toBe(first.length);
        // A new due date is told again.
        await extendCheque(await w.user(w.finance), (await db().selectFrom('cheques').select('id').where('patient_id', '=', patient).where('amount', '=', 6_000_000).executeTakeFirstOrThrow()).id, { due_on: addDays(localDate(), 3), reason: 'درخواست بیمار' });
        await notifyCheques();
        expect((await notices()).length).toBeGreaterThan(first.length);
    });

    it('reminds finance of the clinic\'s own cheques before they pass', async () => {
        const owner = await w.user(w.owner);
        const account = await saveBankAccount(owner, null, { title: 'حساب یادآوری', bank: 'ملت' });
        const book = await saveChequebook(owner, null, { bank_account_id: account, first_serial: '500', sheets: 10 });
        const id = await issueCheque(owner, { chequebook_id: book, serial: 500, amount: 9_000_000, due_on: addDays(localDate(), 1), payee_kind: 'other', payee_name: 'مالک ساختمان' });
        await notifyCheques();
        const told = await db().selectFrom('notifications').select('title').where('event', '=', 'cheque.issued_due').where('dedupe_key', '=', `cheque:${id}:issued_due:${addDays(localDate(), 1)}`).execute();
        expect(told.length).toBeGreaterThan(0);
        expect(told[0].title).toContain('مالک ساختمان');
    });

    it('shows the day\'s paper cheques on the till apart from cash', async () => {
        const before = await tillDay(w.clinicId);
        const patient = await w.patient();
        await receivePayment(await w.user(w.reception), patient, cheque(2_500_000, 10));
        const after = await tillDay(w.clinicId);
        expect(after.cheques_taken.count).toBe(before.cheques_taken.count + 1);
        expect(after.cheques_taken.amount).toBe(before.cheques_taken.amount + 2_500_000);
        expect(after.expected_cash).toBe(before.expected_cash);
    });

    it('carries cheques as notes in the accounting export and keeps every voucher balanced', async () => {
        const desk = await w.user(w.reception);
        const finance = await w.user(w.finance);
        const owner = await w.user(w.owner);
        const [cleared, bounced, passedOn] = [await w.patient(), await w.patient(), await w.patient()];
        await receivePayment(desk, cleared, cheque(1_100_000, 5));
        await clearCheque(finance, await latest(cleared));
        await receivePayment(desk, bounced, cheque(1_200_000, 5));
        await bounceCheque(finance, await latest(bounced), { reason: 'کسری موجودی' });
        await receivePayment(desk, passedOn, cheque(1_300_000, 5));
        const lab = Number((await db().insertInto('dental_labs').values({ clinic_id: w.clinicId, name: 'لابراتوار حسابداری' }).executeTakeFirstOrThrow()).insertId);
        await transferCheque(finance, await latest(passedOn), { payee_kind: 'lab', lab_id: lab });
        await clearCheque(finance, await latest(passedOn));
        const account = await saveBankAccount(owner, null, { title: 'حساب حسابداری', bank: 'ملی' });
        const book = await saveChequebook(owner, null, { bank_account_id: account, first_serial: '900', sheets: 10 });
        await passIssuedCheque(finance, await issueCheque(finance, { chequebook_id: book, serial: 900, amount: 1_400_000, due_on: localDate(), payee_kind: 'lab', lab_id: lab }));
        await voidLeaf(finance, book, { serial: 901, reason: 'خراب شد' });

        const lines = await journal(w.clinicId, localDate(), localDate());
        const of = (amount: number) => lines.filter((l) => l.debit === amount || l.credit === amount).map((l) => `${l.debit ? 'Dr' : 'Cr'} ${l.account}`).sort();
        expect(of(1_100_000)).toEqual(['Dr «چک‌های دریافتنی»', 'Cr «حساب‌های دریافتنی بیماران»', 'Dr «بانک (وصول چک)»', 'Cr «چک‌های دریافتنی»'].sort());
        expect(of(1_200_000)).toEqual(['Dr «چک‌های دریافتنی»', 'Cr «حساب‌های دریافتنی بیماران»', 'Dr «حساب‌های دریافتنی بیماران»', 'Cr «چک‌های دریافتنی»'].sort());
        expect(of(1_300_000)).toEqual(['Dr «چک‌های دریافتنی»', 'Cr «حساب‌های دریافتنی بیماران»', 'Dr «حساب‌های پرداختنی (لابراتوار و تأمین‌کنندگان)»', 'Cr «چک‌های دریافتنی»'].sort());
        expect(of(1_400_000)).toEqual(['Dr «حساب‌های پرداختنی (لابراتوار و تأمین‌کنندگان)»', 'Cr «چک‌های پرداختنی»', 'Dr «چک‌های پرداختنی»', 'Cr «بانک جاری (پاس چک مطب)»'].sort());
        const vouchers = new Map<number, number>();
        for (const l of lines) vouchers.set(l.voucher, (vouchers.get(l.voucher) ?? 0) + l.debit - l.credit);
        expect([...vouchers.values()].every((v) => v === 0)).toBe(true);
    });
});
