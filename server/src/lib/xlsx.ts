/**
 * A small .xlsx (Office Open XML spreadsheet) writer, with no dependency beyond fflate's ZIP: what the
 * «خروجی اکسل» button (decisions/0341) and later the reports need, and nothing more.
 *
 * Rules it guarantees:
 * - every sheet reads right to left, its header row is bold and frozen, its columns have the widths asked;
 * - numbers are written as numbers (Excel sums them); a `money` column carries a thousands separator;
 * - text is written as inline strings, XML-escaped, with the characters XML 1.0 forbids dropped, so any
 *   name or note a person typed still gives a file Excel and LibreOffice open;
 * - sheet names are made valid for Excel (at most 31 characters, none of []:*?/\, unique).
 * Never: write formulas (a cell starting with "=" stays text, so an exported name never runs as one), or
 * read anything; dates are the caller's (the datasets write them as Jalali text).
 */
import { strToU8, zipSync, type Zippable } from 'fflate';

/** How a column's cells are written: plain text, a plain number, or rials with a thousands separator. */
export type XlsxFormat = 'text' | 'number' | 'money';

/** One column: its header, its width in characters (default 14) and its format (default text). */
export interface XlsxColumn {
    header: string;
    width?: number;
    format?: XlsxFormat;
}

/** A cell's value; null is an empty cell. A number in a text column is written as text. */
export type XlsxCell = string | number | null;

/** One sheet: its name, columns and rows (each row in the columns' order). */
export interface XlsxSheet {
    name: string;
    columns: XlsxColumn[];
    rows: XlsxCell[][];
}

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Style indexes in styles.xml's cellXfs, in the order written there. */
const STYLE = { plain: 0, header: 1, money: 2 } as const;

/**
 * The workbook as the bytes of an .xlsx file. Input: one sheet or more. Errors: throws Error for no sheets
 * (a workbook needs one). No side effects.
 */
export function writeXlsx(sheets: XlsxSheet[]): Uint8Array {
    if (!sheets.length) throw new Error('An xlsx workbook needs at least one sheet.');
    const names = sheetNames(sheets.map((s) => s.name));
    const files: Zippable = {
        '[Content_Types].xml': strToU8(contentTypes(sheets.length)),
        '_rels/.rels': strToU8(rootRels()),
        'xl/workbook.xml': strToU8(workbook(names)),
        'xl/_rels/workbook.xml.rels': strToU8(workbookRels(sheets.length)),
        'xl/styles.xml': strToU8(styles()),
    };
    sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(worksheet(s))));
    return zipSync(files, { level: 6 });
}

/** A1-style column letters for a zero-based index: 0 → A, 26 → AA. */
export function columnLetters(index: number): string {
    let n = index + 1;
    let out = '';
    while (n > 0) {
        const r = (n - 1) % 26;
        out = String.fromCharCode(65 + r) + out;
        n = Math.floor((n - 1) / 26);
    }
    return out;
}

/** Excel's rules for sheet names: no []:*?/\, not blank, at most 31 characters, unique in the workbook. */
function sheetNames(wanted: string[]): string[] {
    const used = new Set<string>();
    return wanted.map((w, i) => {
        const base = w.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`;
        let name = base;
        for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
        used.add(name.toLowerCase());
        return name;
    });
}

/** Text safe inside XML: escaped, and without the control characters XML 1.0 does not allow. */
function xmlText(v: string): string {
    return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function contentTypes(sheetCount: number): string {
    const sheets = Array.from({ length: sheetCount }, (_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
    return (
        XML_HEAD +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets +
        '</Types>'
    );
}

function rootRels(): string {
    return `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
}

function workbook(names: string[]): string {
    const sheets = names.map((n, i) => `<sheet name="${xmlText(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('');
    // Right to left is a sheet view's setting (worksheet()); the workbook view has no such attribute in the schema.
    return `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><bookViews><workbookView/></bookViews><sheets>${sheets}</sheets></workbook>`;
}

function workbookRels(sheetCount: number): string {
    const sheets = Array.from({ length: sheetCount }, (_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('');
    return `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}">${sheets}<Relationship Id="rId${sheetCount + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`;
}

/**
 * Three cell styles (STYLE): plain, the bold header, and money with the built-in "#,##0" format (id 3).
 * Tahoma draws Persian letters on every Windows and LibreOffice install.
 */
function styles(): string {
    const font = (bold: boolean) => `<font>${bold ? '<b/>' : ''}<sz val="11"/><name val="Tahoma"/><family val="2"/></font>`;
    return (
        `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}">` +
        `<fonts count="2">${font(false)}${font(true)}</fonts>` +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
        '</cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>'
    );
}

function worksheet(sheet: XlsxSheet): string {
    const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`).join('');
    const header = row(1, sheet.columns.map((c) => cell(c.header, 'text', STYLE.header)));
    const body = sheet.rows.map((r, i) => row(i + 2, sheet.columns.map((c, j) => cell(r[j] ?? null, c.format ?? 'text'))));
    const lastRef = `${columnLetters(Math.max(sheet.columns.length - 1, 0))}${sheet.rows.length + 1}`;
    return (
        `${XML_HEAD}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
        `<dimension ref="A1:${lastRef}"/>` +
        // Frozen first row: the header stays in sight while scrolling.
        '<sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
        '<sheetFormatPr defaultRowHeight="15"/>' +
        (cols ? `<cols>${cols}</cols>` : '') +
        `<sheetData>${header}${body.join('')}</sheetData>` +
        '</worksheet>'
    );
}

/** One row; the cells come without their reference and get it here. */
function row(n: number, cells: Array<(ref: string) => string>): string {
    return `<row r="${n}">${cells.map((c, i) => c(`${columnLetters(i)}${n}`)).join('')}</row>`;
}

function cell(value: XlsxCell, format: XlsxFormat, style: number = format === 'money' ? STYLE.money : STYLE.plain): (ref: string) => string {
    return (ref) => {
        if (value === null || value === '') return style === STYLE.plain ? '' : `<c r="${ref}" s="${style}"/>`;
        if (typeof value === 'number' && format !== 'text' && Number.isFinite(value)) return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
        return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(String(value))}</t></is></c>`;
    };
}
