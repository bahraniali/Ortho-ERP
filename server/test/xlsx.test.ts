import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readSheet } from '../src/lib/sheet.js';
import { columnLetters, writeXlsx } from '../src/lib/xlsx.js';

/** The .xlsx writer (decisions/0341): a valid package, RTL, bold frozen header, numbers as numbers. */
describe('xlsx writer', () => {
    const file = () =>
        writeXlsx([
            {
                name: 'بیماران',
                columns: [{ header: 'نام', width: 20 }, { header: 'مبلغ', format: 'money' }, { header: 'تعداد', format: 'number' }],
                rows: [
                    ['مینا <کریمی> & "همکار"', 12_500_000, 3],
                    ['=SUM(A1)', null, '۵'],
                    ['bad\u0001char', 0, null],
                ],
            },
            { name: 'درباره: [توضیح]', columns: [{ header: 'مورد' }], rows: [['یک']] },
        ]);

    it('writes every part of the package, wired by its relationships', () => {
        const files = unzipSync(file());
        expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
        const types = strFromU8(files['[Content_Types].xml']);
        expect(types).toContain('PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"');
        expect(types).toContain('PartName="/xl/worksheets/sheet2.xml"');
        expect(types).toContain('PartName="/xl/styles.xml"');
        expect(strFromU8(files['_rels/.rels'])).toContain('Target="xl/workbook.xml"');
        const rels = strFromU8(files['xl/_rels/workbook.xml.rels']);
        expect(rels).toContain('Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"');
        expect(rels).toContain('Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"');
        const wb = strFromU8(files['xl/workbook.xml']);
        expect(wb).toContain('<sheet name="بیماران" sheetId="1" r:id="rId1"/>');
        // Excel forbids []:*?/\ in sheet names.
        expect(wb).toContain('<sheet name="درباره   توضیح" sheetId="2" r:id="rId2"/>');
        const styles = strFromU8(files['xl/styles.xml']);
        expect(styles).toContain('<cellXfs count="3">');
        expect(styles).toContain('<b/>');
        expect(styles).toContain('numFmtId="3"');
        for (const [name, bytes] of Object.entries(files)) expect(strFromU8(bytes).startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'), name).toBe(true);
    });

    it('reads right to left, freezes a bold header, and writes numbers as numbers and text escaped', () => {
        const sheet = strFromU8(unzipSync(file())['xl/worksheets/sheet1.xml']);
        expect(sheet).toContain('<sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
        expect(sheet).toContain('<dimension ref="A1:C4"/>');
        expect(sheet).toContain('<col min="1" max="1" width="20" customWidth="1"/>');
        expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">نام</t></is></c>');
        expect(sheet).toContain('<c r="B2" s="2"><v>12500000</v></c>');
        expect(sheet).toContain('<c r="C2" s="0"><v>3</v></c>');
        expect(sheet).toContain('مینا &lt;کریمی&gt; &amp; &quot;همکار&quot;');
        // A formula-looking name stays text, never a formula.
        expect(sheet).not.toContain('<f>');
        expect(sheet).toContain('<t xml:space="preserve">=SUM(A1)</t>');
        expect(sheet).toContain('badchar');
        // The order of a worksheet's parts is fixed by the schema.
        const order = ['<dimension', '<sheetViews>', '<sheetFormatPr', '<cols>', '<sheetData>'].map((t) => sheet.indexOf(t));
        expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('opens with the app\'s own Excel reader', async () => {
        const rows = await readSheet(Buffer.from(file()));
        expect(rows[0]).toEqual(['نام', 'مبلغ', 'تعداد']);
        expect(rows[1]).toEqual(['مینا <کریمی> & "همکار"', '12500000', '3']);
        expect(rows[2][0]).toBe('=SUM(A1)');
    });

    it('names columns past Z', () => {
        expect([0, 25, 26, 51, 52, 701, 702].map(columnLetters)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
    });
});
