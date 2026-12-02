#!/usr/bin/env node
// Fails the build when the first page needs too much (owner's report 2026-10-27: pages slowed down
// after the client quietly split into ~100 tiny files, each a chained mobile round trip; nobody saw
// it grow). Two limits, both on the built client:
// - the compressed size of what the first page loads (entry, its imports and CSS, from the Vite
//   manifest), in KB;
// - the number of JS files in the build: a jump means code splitting is back.
// Raise a limit only on purpose, in the same commit as the code that needs it.
// Usage: check-bundle-size.mjs <dist dir> <max first-load KB> <max JS files>
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const [dist, maxKb, maxFiles] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
if (!dist || !(maxKb > 0) || !(maxFiles > 0)) throw new Error('usage: check-bundle-size.mjs <dist dir> <max first-load KB> <max JS files>');

const manifest = JSON.parse(readFileSync(path.join(dist, '.vite', 'manifest.json'), 'utf8'));
const entry = Object.keys(manifest).find((k) => manifest[k].isEntry);
const files = new Set();
const walk = (key) => {
    const chunk = manifest[key];
    if (!chunk || files.has(chunk.file)) return;
    files.add(chunk.file);
    chunk.css?.forEach((f) => files.add(f));
    chunk.imports?.forEach(walk);
};
walk(entry);

/** The brotli size the server sends: the build's .br copy when there is one. */
const sent = (file) => {
    const full = path.join(dist, file);
    return existsSync(`${full}.br`) ? statSync(`${full}.br`).size : brotliCompressSync(readFileSync(full)).length;
};
const kb = Math.round([...files].reduce((sum, f) => sum + sent(f), 0) / 1024);
const jsFiles = readdirSync(path.join(dist, 'assets')).filter((f) => f.endsWith('.js')).length;
console.log(`first load: ${kb} KB compressed in ${files.size} files (limit ${maxKb} KB); JS files: ${jsFiles} (limit ${maxFiles})`);
const problems = [];
if (kb > maxKb) problems.push(`the first page needs ${kb} KB, over the ${maxKb} KB limit`);
if (jsFiles > maxFiles) problems.push(`${jsFiles} JS files, over the ${maxFiles} limit: code splitting is back (see client/src/lib/chunks.ts)`);
if (problems.length) {
    console.error(`bundle check failed: ${problems.join('; ')}`);
    process.exit(1);
}
