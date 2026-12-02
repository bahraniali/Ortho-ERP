import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { aggregate } from '../src/domain/datasets/aggregate.js';
import { parseFilters } from '../src/domain/datasets/filters.js';
import { DATASETS, datasetOf, loadRows } from '../src/domain/datasets/registry.js';
import { startTreatment } from '../src/domain/services/store.js';
import { blindIndex, seal } from '../src/lib/crypto.js';
import { readSheet } from '../src/lib/sheet.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/**
 * The datasets behind «خروجی اکسل» (decisions/0341): each reads only its clinic's rows with the list page's
 * filters, and the export route is guarded, audited and never carries sealed fields.
 */
describe('datasets and the Excel export', () => {
    let w: World;
    let mine: number;
    let theirs: number;
    const today = localDate();

    async function patient(clinicId: number, first: string, fileNo: number, mobile: string) {
        const code = `00123456${String(fileNo).padStart(2, '0')}`;
        const r = await db()
            .insertInto('patients')
            .values({ clinic_id: clinicId, first_name: first, last_name: 'آزمون', mobile, file_no: fileNo, became_patient_at: new Date(), national_code: seal(code), national_code_hash: blindIndex(code), medical_alerts: seal('حساسیت به پنی‌سیلین') })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    }

    async function appointment(clinicId: number, patientId: number, day: string, status: string, minutes = 600) {
        const type = await db().selectFrom('appointment_types').select(['id', 'fee']).where('clinic_id', '=', clinicId).orderBy('id').executeTakeFirstOrThrow();
        await db()
            .insertInto('appointments')
            .values({ clinic_id: clinicId, patient_id: patientId, appointment_type_id: type.id, day, starts_at: zonedInstant(day, minutes), ends_at: zonedInstant(day, minutes + 30), status, fee: 1_500_000 })
            .execute();
    }

    beforeAll(async () => {
        w = await World.build();
        mine = await patient(w.clinicId, 'نسرین', 7, '09121110001');
        await patient(w.clinicId, 'کاوه', 8, '09121110002');
        theirs = await patient(w.otherClinicId, 'غریبه', 7, '09129990000');
        await appointment(w.clinicId, mine, today, 'confirmed');
        await appointment(w.clinicId, mine, addDays(today, 1), 'completed');
        await appointment(w.clinicId, mine, today, 'expired', 700);
        await appointment(w.otherClinicId, theirs, today, 'confirmed');
        await db()
            .insertInto('payments')
            .values([
                { clinic_id: w.clinicId, patient_id: mine, amount: 2_000_000, method: 'cash', status: 'paid', paid_at: new Date() },
                { clinic_id: w.clinicId, patient_id: mine, amount: 3_000_000, method: 'card', status: 'paid', paid_at: new Date() },
                { clinic_id: w.clinicId, patient_id: mine, amount: 9_000_000, method: 'zarinpal', status: 'failed' },
                { clinic_id: w.otherClinicId, patient_id: theirs, amount: 7_000_000, method: 'cash', status: 'paid', paid_at: new Date() },
            ])
            .execute();
        await db()
            .insertInto('leads')
            .values([
                { clinic_id: w.clinicId, name: 'متقاضی تازه', mobile: '09125550001', status: 'new' },
                { clinic_id: w.clinicId, name: 'متقاضی منصرف', mobile: '09125550002', status: 'lost' },
                { clinic_id: w.otherClinicId, name: 'متقاضی دیگر', mobile: '09125550003', status: 'new' },
            ])
            .execute();
        await startTreatment(await w.user(w.owner), mine, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
    });

    const load = async (key: string, query: Record<string, string> = {}, clinicId = w.clinicId) => (await loadRows(datasetOf(key), clinicId, parseFilters(datasetOf(key), query), 1000)).rows;

    it('lists patients as the list does, with its search, and never a sealed field', async () => {
        const rows = await load('patients');
        // Newest first, as the list.
        expect(rows.map((r) => r.first_name)).toEqual(['کاوه', 'نسرین']);
        expect(rows.find((r) => r.first_name === 'نسرین')).toMatchObject({ file_no: 7, mobile: '09121110001', treatments: expect.any(String) });
        expect((await load('patients', { q: 'کاوه' })).map((r) => r.first_name)).toEqual(['کاوه']);
        expect((await load('patients', { filter: 'treating' })).map((r) => r.first_name)).toEqual(['نسرین']);
        // The national code still finds the patient (its keyed hash), but is never a column.
        expect((await load('patients', { q: '0012345607' })).map((r) => r.first_name)).toEqual(['نسرین']);
        for (const ds of DATASETS) expect(ds.columns.map((c) => c.key)).not.toEqual(expect.arrayContaining(['national_code']));
        expect(Object.keys(rows[0])).not.toContain('medical_alerts');
        expect((await load('patients', {}, w.otherClinicId)).map((r) => r.first_name)).toEqual(['غریبه']);
    });

    it('lists appointments of a day, a period and a state, never expired holds or another clinic\'s', async () => {
        expect(await load('appointments', { day: today })).toEqual([expect.objectContaining({ patient: 'نسرین آزمون', status: 'confirmed', fee: 1_500_000, start: '10:00' })]);
        expect((await load('appointments', { period_from: today, period_to: addDays(today, 1) })).map((r) => r.status)).toEqual(['confirmed', 'completed']);
        expect((await load('appointments', { status: 'completed' })).length).toBe(1);
        expect((await load('appointments', { status: 'nonsense' })).length).toBe(2);
    });

    it('lists recorded payments, not failed gateway attempts, by method and period', async () => {
        const rows = await load('payments');
        expect(rows.map((r) => r.amount)).toEqual([3_000_000, 2_000_000]);
        expect((await load('payments', { method: 'cash' })).map((r) => r.amount)).toEqual([2_000_000]);
        expect(await load('payments', { period_from: addDays(today, 1) })).toEqual([]);
        expect((await load('payments', { status: 'failed' })).map((r) => r.amount)).toEqual([9_000_000]);
    });

    it('lists leads as the list does: open steps by default, one state when asked', async () => {
        expect((await load('leads')).map((r) => r.name)).toEqual(['متقاضی تازه']);
        expect((await load('leads', { status: 'lost' })).map((r) => r.name)).toEqual(['متقاضی منصرف']);
        expect((await load('leads', {}, w.otherClinicId)).map((r) => r.name)).toEqual(['متقاضی دیگر']);
    });

    it('lists treatments with their money, by state', async () => {
        expect(await load('treatments')).toEqual([expect.objectContaining({ patient: 'نسرین آزمون', status: 'active', billed: expect.any(Number) })]);
        expect(await load('treatments', { status: 'completed' })).toEqual([]);
        expect(await load('treatments', {}, w.otherClinicId)).toEqual([]);
    });

    it('cuts at the cap and says so', async () => {
        const r = await loadRows(datasetOf('patients'), w.clinicId, {}, 1);
        expect(r).toMatchObject({ truncated: true, rows: [expect.anything()] });
    });

    it('groups and sums only the columns marked for it', async () => {
        const ds = datasetOf('payments');
        const rows = await load('payments');
        expect(aggregate(ds, rows, ['method'], [{ fn: 'count' }, { fn: 'sum', column: 'amount' }])).toEqual([
            { group: { method: 'card' }, values: [1, 3_000_000] },
            { group: { method: 'cash' }, values: [1, 2_000_000] },
        ]);
        expect(aggregate(ds, rows, [], [{ fn: 'sum', column: 'amount' }])).toEqual([{ group: {}, values: [5_000_000] }]);
        expect(() => aggregate(ds, rows, ['patient'], [])).toThrow();
        expect(() => aggregate(ds, rows, [], [{ fn: 'sum', column: 'mobile' }])).toThrow();
    });

    it('downloads the filtered list as xlsx for the owner and finance, audited without the data', async () => {
        const owner = await w.as(w.owner);
        const res = await owner.get('/exports/payments?method=cash').buffer(true).parse((r, cb) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        expect(res.headers['content-disposition']).toContain(`filename="payments-${today}.xlsx"`);
        expect(res.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent('پرداخت‌ها')}-`);
        const sheet = await readSheet(res.body as Buffer);
        expect(sheet[0]).toContain('مبلغ (ریال)');
        expect(sheet.slice(1).map((r) => r[sheet[0].indexOf('مبلغ (ریال)')])).toEqual(['2000000']);
        expect(sheet[1][sheet[0].indexOf('روش')]).toBe('نقدی');
        expect(sheet[1][sheet[0].indexOf('تاریخ')]).toMatch(/^14\d\d\/\d\d\/\d\d$/);
        const about = strFromU8(unzipSync(new Uint8Array(res.body as Buffer))['xl/worksheets/sheet2.xml']);
        expect(about).toContain('روش: نقدی');
        const log = await db().selectFrom('audit_logs').select(['data', 'clinic_id', 'user_id']).where('action', '=', 'data.exported').orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(log).toMatchObject({ clinic_id: w.clinicId, user_id: w.owner.id });
        expect(readJson(log.data, {})).toEqual({ dataset: 'payments', filters: { method: 'cash' }, rows: 1, truncated: false });

        const finance = await w.as(w.finance);
        expect((await finance.get('/exports/treatments')).status).toBe(200);
        expect((await finance.get('/exports/nonsense')).status).toBe(404);
    });

    it('refuses without data.export, or without the list\'s own permission', async () => {
        expect((await (await w.as(w.reception)).get('/exports/patients')).status).toBe(403);
        const { setStaffExceptions } = await import('../src/domain/identity/permissions.js');
        const financeStaff = (await db().selectFrom('staff').select('id').where('user_id', '=', w.finance.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await setStaffExceptions(await w.user(w.owner), financeStaff, { revoked: ['payments.adjust'] });
        expect((await (await w.as(w.finance)).get('/exports/treatments')).status).toBe(403);
        await setStaffExceptions(await w.user(w.owner), financeStaff, {});
    });
});
