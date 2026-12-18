/**
 * Reads a table from an uploaded file: Excel (.xlsx, first sheet) or CSV (UTF-8 or Windows-1256,
 * comma, semicolon or tab). Used by the data import (roadmap phase 1.7).
 *
 * Rules it guarantees: every row comes back as an array of trimmed strings, empty rows dropped;
 * Excel numbers keep their digits (a mobile stays "9121234567", a date stays its serial number,
 * which import.ts turns into a day); at most MAX_ROWS rows and MAX_UNZIPPED bytes are read.
 * Never: run anything in the file (formulas are read as their saved value), or read past the
 * first sheet.
 */
import { strFromU8 } from 'fflate';
import { ValidationError } from './errors.js';
import { unzipAsync } from './unzip.js';

export const MAX_ROWS = 20_000;
const MAX_UNZIPPED = 64 * 1024 * 1024;

/**
 * The rows of the file, header first. Async because an .xlsx is a ZIP, unpacked off the event loop
 * (lib/unzip.ts). Throws (rejects with) ValidationError for an unreadable or empty file.
 */
export async function readSheet(bytes: Buffer): Promise<string[][]> {
    const rows = isZip(bytes) ? await readXlsx(bytes) : readCsv(decodeText(bytes));
    const kept = rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
    if (kept.length < 2) throw ValidationError.of('file', 'فایل خالی است یا فقط ردیف عنوان دارد.');
    if (kept.length > MAX_ROWS + 1) throw ValidationError.of('file', `حداکثر ${MAX_ROWS.toLocaleString('fa-IR')} ردیف در هر فایل.`);
    return kept;
}

const isZip = (b: Buffer) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** UTF-8 (with or without BOM); a file that is not valid UTF-8 is taken as Windows-1256, the old Persian Excel export. */
function decodeText(bytes: Buffer): string {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
    } catch {
        return new TextDecoder('windows-1256').decode(bytes);
    }
}

/** RFC 4180 CSV with the delimiter guessed from the header line. */
export function readCsv(text: string): string[][] {
    const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
    const delimiter = [',', ';', '\t'].reduce((best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best), ',');
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (ch === '"') quoted = false;
            else cell += ch;
        } else if (ch === '"' && cell === '') quoted = true;
        else if (ch === delimiter) {
            row.push(cell);
            cell = '';
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
        } else cell += ch;
        if (rows.length > MAX_ROWS + 1) break;
    }
    if (cell || row.length) rows.push([...row, cell]);
    return rows;
}

async function readXlsx(bytes: Buffer): Promise<string[][]> {
    let total = 0;
    let files: Record<string, Uint8Array>;
    try {
        files = await unzipAsync(bytes, (f) => {
            total += f.originalSize;
            if (total > MAX_UNZIPPED) throw ValidationError.of('file', 'فایل اکسل بیش از حد بزرگ است.');
            return f.name === 'xl/sharedStrings.xml' || f.name === 'xl/workbook.xml' || f.name === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name);
        });
    } catch (e) {
        if (e instanceof ValidationError) throw e;
        throw ValidationError.of('file', 'فایل اکسل خوانده نشد. آن را با پسوند xlsx یا CSV ذخیره کنید.');
    }
    const sheet = files[firstSheetPath(files)];
    if (!sheet) throw ValidationError.of('file', 'برگه‌ای در فایل اکسل پیدا نشد.');
    const shared = files['xl/sharedStrings.xml'] ? sharedStrings(strFromU8(files['xl/sharedStrings.xml'])) : [];
    return sheetRows(strFromU8(sheet), shared);
}

/** The worksheet the workbook lists first (its order in the file, not its file name). */
function firstSheetPath(files: Record<string, Uint8Array>): string {
    const wb = files['xl/workbook.xml'] ? strFromU8(files['xl/workbook.xml']) : '';
    const rels = files['xl/_rels/workbook.xml.rels'] ? strFromU8(files['xl/_rels/workbook.xml.rels']) : '';
    const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
    const target = rid ? relationshipTarget(rels, rid) : undefined;
    if (target) return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    return Object.keys(files).filter((n) => n.startsWith('xl/worksheets/')).sort()[0] ?? '';
}

/**
 * The Target of the relationship whose Id is `id`. The id comes from the uploaded file, so it is
 * compared as plain text and never built into a pattern: a crafted id such as `(` or `(a+)+$` must
 * not break the import with a server error or stall the server on backtracking (security review
 * 2026-12-18, owner's ask).
 */
function relationshipTarget(rels: string, id: string): string | undefined {
    for (const [tag] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
        if (/\bId="([^"]*)"/.exec(tag)?.[1] === id) return /\bTarget="([^"]+)"/.exec(tag)?.[1];
    }
    return undefined;
}

const unescapeXml = (s: string) =>
    s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
        const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
        if (named[e]) return named[e];
        return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    });

/** Every <t> of a shared string joined (rich text keeps its runs). */
function sharedStrings(xml: string): string[] {
    return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => unescapeXml(t[1])).join(''));
}

/** Column letters to a zero-based index: A → 0, AA → 26. */
const columnIndex = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function sheetRows(xml: string, shared: string[]): string[][] {
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
        const row: string[] = [];
        for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const attrs = c[1];
            const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
            const type = /\bt="(\w+)"/.exec(attrs)?.[1];
            const inner = c[2] ?? '';
            const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
            let value = '';
            if (type === 's' && v !== undefined) value = shared[Number(v)] ?? '';
            else if (type === 'inlineStr') value = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => unescapeXml(t[1])).join('');
            else if (v !== undefined) value = unescapeXml(v);
            const at = ref ? columnIndex(ref) : row.length;
            while (row.length < at) row.push('');
            row[at] = value;
        }
        rows.push(row);
        if (rows.length > MAX_ROWS + 1) break;
    }
    return rows;
}
