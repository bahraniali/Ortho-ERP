import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { guessMapping, parseDay, parseTime, previewImport, runImport } from '../src/domain/patients/import.js';
import { blindIndex, open } from '../src/lib/crypto.js';
import { ValidationError } from '../src/lib/errors.js';
import { readSheet } from '../src/lib/sheet.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** A minimal .xlsx: shared strings, a number cell, an inline string and a gap between columns. */
function xlsx(rows: Array<Array<string | number | null>>): Buffer {
    const shared: string[] = [];
    const col = (i: number) => String.fromCharCode(65 + i);
    const sheetRows = rows
        .map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
            if (v === null) return '';
            const ref = `${col(ci)}${ri + 1}`;
            if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
            shared.push(v);
            return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`;
        }).join('')}</row>`)
        .join('');
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return Buffer.from(zipSync({
        'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="بیماران" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
        'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`),
        'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`),
    }));
}

describe('reading sheets', () => {
    it('reads CSV with a BOM, quotes, semicolons and Windows-1256', async () => {
        expect(await readSheet(Buffer.from('﻿نام,موبایل\n"رضایی, علی",09121234567\n\n'))).toEqual([['نام', 'موبایل'], ['رضایی, علی', '09121234567']]);
        expect(await readSheet(Buffer.from('a;b\r\n1;"x ""y"""\r\n'))).toEqual([['a', 'b'], ['1', 'x "y"']]);
        // «نام» in Windows-1256, as old Persian Excel saves CSV.
        expect((await readSheet(Buffer.from([0xe4, 0xc7, 0xe3, 0x2c, 0x78, 0x0a, 0x31, 0x2c, 0x32])))[0][0]).toBe('نام');
    });

    it('reads the first sheet of an xlsx, numbers and gaps included', async () => {
        const rows = await readSheet(xlsx([['نام', 'کد ملی', 'موبایل'], ['سارا', 12345678, null], ['علی & رضا', 1234567890, 9121112233]]));
        expect(rows).toEqual([['نام', 'کد ملی', 'موبایل'], ['سارا', '12345678'], ['علی & رضا', '1234567890', '9121112233']]);
    });

    it('refuses an empty file and a broken zip', async () => {
        await expect(readSheet(Buffer.from('only,header\n'))).rejects.toThrow(ValidationError);
        await expect(readSheet(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).rejects.toThrow('فایل اکسل خوانده نشد. آن را با پسوند xlsx یا CSV ذخیره کنید.');
    });

    it('refuses an xlsx that unpacks past its limit, with the same message', async () => {
        const big = Buffer.from(zipSync({ 'xl/worksheets/sheet1.xml': new Uint8Array(65 * 1024 * 1024) }));
        const e = await readSheet(big).then(() => null, (x: unknown) => x);
        expect(e).toBeInstanceOf(ValidationError);
        expect((e as ValidationError).errors).toEqual({ file: 'فایل اکسل بیش از حد بزرگ است.' });
    });

    it('reads a workbook whose sheet id holds pattern characters as plain text, never as a pattern', async () => {
        const id = '(a+)+$[';
        const odd = Buffer.from(zipSync({
            'xl/workbook.xml': strToU8(`<workbook xmlns:r="r"><sheets><sheet name="s" sheetId="1" r:id="${id}"/></sheets></workbook>`),
            'xl/_rels/workbook.xml.rels': strToU8(`<Relationships><Relationship Id="other" Target="worksheets/sheet2.xml"/><Relationship Id="${id}" Target="worksheets/sheet1.xml"/></Relationships>`),
            'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>نام</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>سارا</t></is></c></row></sheetData></worksheet>'),
            'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>wrong</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>sheet</t></is></c></row></sheetData></worksheet>'),
        }));
        expect(await readSheet(odd)).toEqual([['نام'], ['سارا']]);
    });

    it('refuses an xlsx whose sheet unpacks past its declared size as unreadable', async () => {
        const liar = xlsx([['نام'], ['سارا']]);
        const sheet = liar.indexOf(Buffer.from('xl/worksheets/sheet1.xml'), liar.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])));
        liar.writeUInt32LE(1, sheet - 46 + 24);
        await expect(readSheet(liar)).rejects.toThrow('فایل اکسل خوانده نشد. آن را با پسوند xlsx یا CSV ذخیره کنید.');
    });

    it('reads Jalali, Gregorian and Excel days, and times', () => {
        expect(parseDay('۱۴۰۳/۰۵/۱۲')).toBe('2024-08-02');
        expect(parseDay('1403-5-12')).toBe('2024-08-02');
        expect(parseDay('2024/08/02')).toBe('2024-08-02');
        expect(parseDay('45506')).toBe('2024-08-02');
        expect(parseDay('فردا')).toBeNull();
        expect(parseTime('۹:۳۰')).toBe('09:30');
        expect(parseTime('0.395833333')).toBe('09:30');
        expect(parseTime('25:00')).toBeNull();
    });

    it('guesses columns from Persian and English headers', () => {
        expect(guessMapping('patients', ['ردیف', 'نام', 'نام خانوادگی', 'تلفن همراه', 'کد ملی', 'تاریخ تولد'])).toMatchObject({ first_name: 1, last_name: 2, mobile: 3, national_code: 4, birth_date: 5, full_name: null });
        expect(guessMapping('appointments', ['Patient', 'Mobile', 'Date', 'Time'])).toMatchObject({ full_name: 0, mobile: 1, date: 2, time: 3 });
    });
});

describe('importing', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('checks, then imports patients once: duplicates skipped, bad rows reported, codes sealed', async () => {
        const owner = await w.user(w.owner);
        const existing = await w.patient();
        await db().updateTable('patients').set({ national_code_hash: blindIndex('0011111111') }).where('id', '=', existing).execute();
        const file = xlsx([
            ['نام و نام خانوادگی', 'کد ملی', 'موبایل', 'تاریخ تولد', 'جنسیت'],
            ['نسرین احمدی', 12345678, 9121112233, '1385/02/10', 'زن'],
            ['کامران', 11111111, null, null, null],
            ['نسرین احمدی', 12345678, 9121112233, null, null],
            ['بی‌شماره', 'abc', '0912', null, null],
        ]);
        const p = await previewImport(owner, 'patients', 'old.xlsx', file);
        expect(p).toMatchObject({ rows: 4, mapping: { full_name: 0, national_code: 1, mobile: 2, birth_date: 3, gender: 4 } });
        const stored = await db().selectFrom('import_batches').select('sealed_rows').where('id', '=', p.batch).executeTakeFirstOrThrow();
        expect(stored.sealed_rows).not.toContain('نسرین');

        const check = await runImport(owner, p.batch, p.mapping, true);
        expect(check).toMatchObject({ dry_run: true, total: 4, created: 1 });
        expect(check.skipped.map((s) => s.row)).toEqual([3, 4]);
        expect(check.errors.map((e) => e.row)).toEqual([5]);
        expect(await db().selectFrom('patients').select('id').where('first_name', '=', 'نسرین').execute()).toHaveLength(0);

        const done = await runImport(owner, p.batch, p.mapping, false);
        expect(done.created).toBe(1);
        const row = await db().selectFrom('patients').selectAll().where('first_name', '=', 'نسرین').executeTakeFirstOrThrow();
        expect(row).toMatchObject({ last_name: 'احمدی', mobile: '09121112233', birth_date: '2006-04-30', gender: 'female', import_batch_id: p.batch, clinic_id: w.clinicId });
        expect(open(row.national_code)).toBe('0012345678');
        const after = await db().selectFrom('import_batches').select(['status', 'sealed_rows']).where('id', '=', p.batch).executeTakeFirstOrThrow();
        expect(after).toEqual({ status: 'done', sealed_rows: null });
        await expect(runImport(owner, p.batch, p.mapping, false)).rejects.toThrow();
    });

    it('imports visits to the right patient: past ones completed, future ones confirmed', async () => {
        const owner = await w.user(w.owner);
        await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'پویا', last_name: 'نوری', mobile: '09125550000', birth_date: null }).execute();
        const past = addDays(localDate(), -30);
        const future = addDays(localDate(), 10);
        const csv = `موبایل,تاریخ,ساعت,نوع\n09125550000,${past},10:00,ویزیت ماهانه\n09125550000,${future},11:30,\n09120000000,${future},11:30,\n09125550000,${future},11:30,\n`;
        const p = await previewImport(owner, 'appointments', null, Buffer.from(csv));
        const r = await runImport(owner, p.batch, p.mapping, false);
        expect(r.created).toBe(2);
        expect(r.errors.map((e) => e.row)).toEqual([4]);
        expect(r.skipped.map((s) => s.row)).toEqual([5]);
        const visits = await db().selectFrom('appointments as a').innerJoin('patients as p', 'p.id', 'a.patient_id').select(['a.status', 'a.source', 'a.day']).where('p.mobile', '=', '09125550000').orderBy('a.day').execute();
        expect(visits).toEqual([{ status: 'completed', source: 'import', day: past }, { status: 'confirmed', source: 'import', day: future }]);
    });

    it('needs the fields that identify a row, and stays inside the clinic', async () => {
        const owner = await w.user(w.owner);
        const p = await previewImport(owner, 'appointments', null, Buffer.from('تاریخ,ساعت\n1403/01/01,10:00\n'));
        await expect(runImport(owner, p.batch, p.mapping, true)).rejects.toThrow();
        const other = await w.user(w.otherOwner, w.otherClinicId);
        await expect(runImport(other, p.batch, p.mapping, true)).rejects.toMatchObject({ status: 404 });
    });

    it('is the owner\'s page only', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.page('/settings/import')).body.component).toBe('Settings/Import');
        expect((await (await w.as(w.reception)).page('/settings/import')).status).toBe(403);
        const res = await owner.raw('/settings/import/preview?kind=patients&name=a.csv', Buffer.from('نام,نام خانوادگی\nآوا,کرمی\n'), 'text/csv');
        expect(res.status).toBe(200);
        expect(res.body.mapping).toMatchObject({ first_name: 0, last_name: 1 });
    });
});
