import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { saveSupplier } from '../src/domain/inventory/purchases.js';
import { labAccounts } from '../src/domain/labwork/accounts.js';
import { saveBankAccount } from '../src/domain/payments/bankAccounts.js';
import { bounceIssuedCheque, clinicChequebooks, issueCheque, issuedCheques, issuedSummary, passIssuedCheque, saveChequebook, voidIssuedCheque, voidLeaf } from '../src/domain/payments/issuedCheques.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «مدیریت چک», step 3: the clinic's chequebooks and the cheques it writes (decisions/0329). Amounts in rials. */
describe('issued cheques', () => {
    let w: World;
    let book: number;
    let lab: number;
    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        const account = await saveBankAccount(owner, null, { title: 'حساب جاری', bank: 'ملت' });
        book = await saveChequebook(owner, null, { bank_account_id: account, series: 'الف', first_serial: '۱۰۰۱', sheets: 10 });
        lab = Number((await db().insertInto('dental_labs').values({ clinic_id: w.clinicId, name: 'لابراتوار صدور' }).executeTakeFirstOrThrow()).insertId);
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return Object.keys((e as ValidationError).errors);
    };
    const due = () => addDays(localDate(), 20);
    const owed = async () => (await labAccounts(w.clinicId)).find((l) => l.id === lab)!;

    it('adds a chequebook and offers its next free leaf', async () => {
        const owner = await w.user(w.owner);
        const closed = await saveBankAccount(owner, null, { title: 'حساب بسته', bank: 'ملی', is_active: false });
        expect(await errorsOf(saveChequebook(owner, null, { bank_account_id: closed, first_serial: '1', sheets: 10 }))).toEqual(['bank_account_id']);
        expect(await errorsOf(saveChequebook(owner, null, { bank_account_id: closed, first_serial: '', sheets: 0 }))).toEqual(expect.arrayContaining(['first_serial', 'sheets']));
        const [b] = (await clinicChequebooks(w.clinicId)).filter((k) => k.id === book);
        expect(b).toMatchObject({ first_serial: 1001, sheets: 10, used: 0, next_serial: 1001, account: 'حساب جاری', is_active: true });
    });

    it('pays a lab with a cheque at once; a leaf is used once; passing it closes it', async () => {
        const finance = await w.user(w.finance);
        const id = await issueCheque(finance, { chequebook_id: book, serial: 1001, amount: 7_000_000, due_on: due(), payee_kind: 'lab', lab_id: lab, sayad_id: '۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۶' });
        expect(await owed()).toMatchObject({ paid: 7_000_000, balance: -7_000_000 });
        expect(await errorsOf(issueCheque(finance, { chequebook_id: book, serial: 1001, amount: 1_000_000, due_on: due(), payee_kind: 'other', payee_name: 'کسی' }))).toEqual(['serial']);
        expect(await errorsOf(issueCheque(finance, { chequebook_id: book, serial: 1011, amount: 1_000_000, due_on: due(), payee_kind: 'other', payee_name: 'کسی' }))).toEqual(['serial']);
        expect((await clinicChequebooks(w.clinicId)).find((k) => k.id === book)).toMatchObject({ used: 1, next_serial: 1002 });
        const [row] = (await issuedCheques(w.clinicId, 'open')).filter((c) => c.id === id);
        expect(row).toMatchObject({ status: 'issued', serial: '1001', sayad_id: '1234567890123456', payee: { kind: 'lab', name: 'لابراتوار صدور' }, bank: 'ملت' });
        expect((await issuedSummary(w.clinicId)).due_week).toBe(0);
        await passIssuedCheque(finance, id);
        expect(await errorsOf(voidIssuedCheque(finance, id, { reason: 'اشتباه' }))).toEqual(['cheque']);
        expect((await issuedCheques(w.clinicId, 'closed')).find((c) => c.id === id)?.history.map((h) => h.kind)).toEqual(['issued', 'passed']);
        expect(await owed()).toMatchObject({ paid: 7_000_000 });
    });

    it('puts a lab\'s debt back when its cheque bounces or is taken back; a supplier keeps only its name', async () => {
        const finance = await w.user(w.finance);
        const before = (await owed()).paid;
        const bounced = await issueCheque(finance, { chequebook_id: book, serial: 1002, amount: 2_000_000, due_on: due(), payee_kind: 'lab', lab_id: lab });
        expect(await errorsOf(bounceIssuedCheque(finance, bounced, { reason: '' }))).toEqual(['reason']);
        await bounceIssuedCheque(finance, bounced, { reason: 'کسری موجودی' });
        const taken = await issueCheque(finance, { chequebook_id: book, serial: 1003, amount: 3_000_000, due_on: due(), payee_kind: 'lab', lab_id: lab });
        await voidIssuedCheque(finance, taken, { reason: 'تعویض با چک دیگر' });
        expect((await owed()).paid).toBe(before);
        const supplier = await saveSupplier(finance, null, { name: `پخش ${randomUUID().slice(0, 6)}` });
        const toSupplier = await issueCheque(finance, { chequebook_id: book, serial: 1004, amount: 1_500_000, due_on: addDays(localDate(), -1), payee_kind: 'supplier', supplier_id: supplier });
        expect((await issuedCheques(w.clinicId, 'open')).find((c) => c.id === toSupplier)).toMatchObject({ overdue: true, payee: { kind: 'supplier' } });
        expect((await issuedSummary(w.clinicId)).overdue).toBeGreaterThanOrEqual(1_500_000);
    });

    it('writes off a spoiled leaf, and keeps other clinics and the desk out', async () => {
        const finance = await w.user(w.finance);
        expect(await errorsOf(voidLeaf(finance, book, { serial: 1001, reason: 'پاره شد' }))).toEqual(['serial']);
        await voidLeaf(finance, book, { serial: 1005, reason: 'اشتباه در نوشتن' });
        expect(await errorsOf(issueCheque(finance, { chequebook_id: book, serial: 1005, amount: 1_000_000, due_on: due(), payee_kind: 'other', payee_name: 'کسی' }))).toEqual(['serial']);
        expect((await clinicChequebooks(w.clinicId)).find((k) => k.id === book)?.next_serial).toBe(1006);
        const other = await w.user(w.otherOwner, w.otherClinicId);
        expect(await errorsOf(issueCheque(other, { chequebook_id: book, serial: 1006, amount: 1_000_000, due_on: due(), payee_kind: 'other', payee_name: 'کسی' }))).toEqual(['chequebook_id']);
        await expect(voidLeaf(other, book, { serial: 1006, reason: 'آزمون' })).rejects.toBeInstanceOf(HttpError);
        expect(await issuedCheques(w.otherClinicId, 'open')).toEqual([]);
        expect((await (await w.as(w.reception)).page('/cheques/issued')).status).toBe(403);
        const page = await (await w.as(w.finance)).page('/cheques/issued');
        expect(page.status).toBe(200);
        expect(page.body.props.chequebooks.some((k: { id: number }) => k.id === book)).toBe(true);
        expect((await (await w.as(w.reception)).post('/chequebooks', { bank_account_id: 1, first_serial: '1', sheets: 10 })).status).toBe(403);
    });
});
