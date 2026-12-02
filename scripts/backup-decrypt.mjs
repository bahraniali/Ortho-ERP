#!/usr/bin/env node
/**
 * Opens an Ortho Clinic backup without Ortho Clinic (decisions/0342, docs/backup-format.md): for another program,
 * a successor system or a person with only Node.js (18 or newer) and the clinic's backup key. It uses Node's own
 * modules only, so it can be copied anywhere on its own.
 *
 *   node backup-decrypt.mjs <clinic folder> --out <folder> [--snapshot <name>] [--key-file <file>]
 *   (or the key in the BACKUP_KEY environment variable)
 *
 * <clinic folder> is the clinic's `clinic-<id>/` folder copied off its backup place (it holds snapshots/ and
 * objects/). The result is the plain layout: manifest.json, data/, sql/, files.csv and files/<file number>/….
 * Every part is checked against its SHA-256 before it is written. Never: change the backup folder.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const dir = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const out = opt('--out');
if (!dir || !out) {
    console.error('Usage: node backup-decrypt.mjs <clinic folder> --out <folder> [--snapshot <name>] [--key-file <file>]');
    process.exit(2);
}
const keyText = opt('--key-file') ? fs.readFileSync(opt('--key-file'), 'utf8') : process.env.BACKUP_KEY;
if (!keyText) fail('The backup key is needed: --key-file <file> or BACKUP_KEY.');

function fail(message) {
    console.error(message);
    process.exit(1);
}

/** The key text (OCB-XXXX-…, base32) as 32 bytes, and its id. */
function readKey(text) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const body = text.toUpperCase().replace(/[\s-]/g, '').replace(/^OCB/, '');
    if (!/^[A-Z2-7]{52}$/.test(body)) fail('This is not an Ortho Clinic backup key.');
    let bits = 0;
    let value = 0;
    const bytes = [];
    for (const c of body) {
        value = (value << 5) | alphabet.indexOf(c);
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    const key = Buffer.from(bytes.slice(0, 32));
    return { key, id: crypto.createHash('sha256').update('ortho-clinic-backup-key:').update(key).digest('hex').slice(0, 16) };
}

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Opens one OCB1 container: "OCB1", key id length, key id, 12-byte IV, ciphertext, 16-byte GCM tag (AAD = all before the ciphertext). */
function decrypt({ key, id }, buf) {
    if (buf.subarray(0, 4).toString('latin1') !== 'OCB1') fail('Not an Ortho Clinic backup part.');
    const idLen = buf[4];
    const partKey = buf.subarray(5, 5 + idLen).toString('latin1');
    if (partKey !== id) fail(`This part was made with key ${partKey}, not ${id}.`);
    const headerEnd = 5 + idLen + 12;
    const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(5 + idLen, headerEnd));
    d.setAAD(buf.subarray(0, headerEnd));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(headerEnd, buf.length - 16)), d.final()]);
}

/** The entries of a ZIP (stored or deflated, no ZIP64), by name. */
function unzip(zip) {
    let end = zip.length - 22;
    while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) fail('The data part is not a ZIP.');
    const count = zip.readUInt16LE(end + 10);
    let at = zip.readUInt32LE(end + 16);
    const entries = {};
    for (let i = 0; i < count; i++) {
        const method = zip.readUInt16LE(at + 10);
        const size = zip.readUInt32LE(at + 20);
        const nameLen = zip.readUInt16LE(at + 28);
        const extraLen = zip.readUInt16LE(at + 30);
        const commentLen = zip.readUInt16LE(at + 32);
        const local = zip.readUInt32LE(at + 42);
        const name = zip.subarray(at + 46, at + 46 + nameLen).toString('utf8');
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const raw = zip.subarray(start, start + size);
        entries[name] = method === 0 ? raw : zlib.inflateRawSync(raw);
        at += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

/** Rows of CSV text (RFC 4180, BOM allowed). */
function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const s = text.replace(/^﻿/, '');
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c === '"' && s[i + 1] === '"') (cell += '"'), i++;
            else if (c === '"') quoted = false;
            else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') row.push(cell), (cell = '');
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && s[i + 1] === '\n') i++;
            row.push(cell), rows.push(row), (row = []), (cell = '');
        } else cell += c;
    }
    if (cell || row.length) row.push(cell), rows.push(row);
    return rows;
}

function write(name, bytes) {
    const full = path.resolve(out, name);
    if (!full.startsWith(path.resolve(out) + path.sep)) fail(`Bad name in the backup: ${name}`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, bytes);
}

const root = path.resolve(dir);
const snapshots = fs.readdirSync(path.join(root, 'snapshots')).filter((s) => fs.existsSync(path.join(root, 'snapshots', s, 'header.json'))).sort();
const snapshot = opt('--snapshot') ?? snapshots.at(-1);
if (!snapshot) fail('No finished snapshot in this folder.');
const folder = path.join(root, 'snapshots', snapshot);
const header = JSON.parse(fs.readFileSync(path.join(folder, 'header.json'), 'utf8'));
if (header.format !== 'ortho-clinic-backup') fail('Not an Ortho Clinic backup.');
const key = readKey(keyText);
if (key.id !== header.key_id) fail(`This key (${key.id}) is not the backup's key (${header.key_id}).`);
const manifestPart = fs.readFileSync(path.join(folder, 'manifest.ocb'));
if (sha256(manifestPart) !== header.manifest_sha256) fail('manifest.ocb does not match its header.');
const manifest = JSON.parse(decrypt(key, manifestPart).toString('utf8'));
const dataPart = fs.readFileSync(path.join(folder, 'data.ocb'));
if (sha256(dataPart) !== manifest.encryption.data_part.sha256) fail('data.ocb does not match the manifest.');
const entries = unzip(decrypt(key, dataPart));
write('manifest.json', JSON.stringify(manifest, null, 2));
for (const [name, bytes] of Object.entries(entries)) {
    if (manifest.entries[name] && sha256(bytes) !== manifest.entries[name].sha256) fail(`${name} does not match the manifest.`);
    write(name, bytes);
}
const [head, ...rows] = parseCsv(entries['files.csv'].toString('utf8'));
const col = (r, c) => r[head.indexOf(c)] ?? '';
let written = 0;
let failed = 0;
for (const r of rows) {
    if (!col(r, 'object')) continue;
    try {
        const plain = decrypt(key, fs.readFileSync(path.join(root, 'objects', `${col(r, 'object')}.ocb`)));
        if (sha256(plain) !== col(r, 'sha256')) throw new Error('changed bytes');
        write(col(r, 'path'), plain);
        written++;
    } catch (e) {
        console.error(`Not written: ${col(r, 'path')}: ${e.message}`);
        failed++;
    }
}
console.log(`Snapshot ${snapshot}: ${written} files written to ${out}.`);
if (failed) process.exit(1);
