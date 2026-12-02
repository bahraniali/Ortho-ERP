#!/usr/bin/env node
// Writes .br and .gz copies of the built JS, CSS, SVG and JSON next to each file, so the server
// sends them compressed without compressing on every request (decisions/0029). Files under 1 KB
// are skipped: compressing them saves less than the headers cost. Usage: precompress.mjs <dir>
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const dir = process.argv[2];
if (!dir) throw new Error('usage: precompress.mjs <dir>');
let before = 0;
let after = 0;
for (const name of readdirSync(dir)) {
    if (!/\.(js|css|svg|json)$/.test(name)) continue;
    const file = path.join(dir, name);
    if (!statSync(file).isFile()) continue;
    const raw = readFileSync(file);
    if (raw.length < 1024) continue;
    const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
    writeFileSync(`${file}.br`, br);
    writeFileSync(`${file}.gz`, gzipSync(raw, { level: 9 }));
    before += raw.length;
    after += br.length;
}
console.log(`precompressed ${dir}: ${Math.round(before / 1024)} KB -> ${Math.round(after / 1024)} KB (brotli)`);
