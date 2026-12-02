#!/usr/bin/env node
/**
 * «پل مطب» (Ortho Clinic's bridge, decisions/0116): a small program on a computer in the clinic
 * that connects the clinic's devices to its Ortho Clinic server. It always calls out to the server
 * with its device key; nothing on the clinic's network is opened.
 *
 * - Card reader (`pos`): asks the server every few seconds for an amount the desk sent, hands it to
 *   the reader's driver (drivers/<name>.mjs) and reports the reader's answer.
 * - Folder (`folder`, decisions/0120): sends each new file a scanner or X-ray machine wrote into a
 *   folder to «مدارک بی‌پرونده», then moves it into `sent/` (or `refused/` with the reason).
 *
 * - Attendance (`attendance`, decisions/0336): every few minutes reads the punches of the clinic's ZKTeco device
 *   (drivers/zkteco.mjs, port 4370 on the clinic's network) and sends the ones after the last sent; the server keeps
 *   each punch once, so a resend is harmless.
 *
 * Rules: the key is read from the config file or ORTHO_BRIDGE_KEY and never printed; one amount is
 * on the reader at a time; an answer the server did not take is retried until it is; a file is
 * never deleted, only moved once the server answered, and a file still being written (changed in the
 * last few seconds) waits for the next round.
 * Never: run anything the server sends, or keep card data beyond the last four digits.
 *
 * Node 22, no dependencies. `node bridge.mjs --config bridge.json` (see README.md).
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Plain http is accepted only for the clinic's own computer or local network (the Windows install
 * on a LAN); anywhere else the bearer key would cross the internet in clear (security audit 2026-11-09).
 */
export function plainHttpAllowed(server) {
    const u = new URL(server);
    if (u.protocol === 'https:') return true;
    const h = u.hostname.replace(/^\[|\]$/g, '');
    return h === 'localhost' || h.endsWith('.local') || h === '::1' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
}

/** Read the config: { server, key?, pos?: { driver, options } }. The key may come from the environment instead. */
export function loadConfig(file, env = process.env) {
    const c = JSON.parse(readFileSync(file, 'utf8'));
    const key = env.ORTHO_BRIDGE_KEY || c.key;
    if (!c.server || !/^https?:\/\//.test(c.server)) throw new Error('config: server must be the clinic address, e.g. https://clinic.ortho.ir');
    if (!plainHttpAllowed(c.server)) throw new Error('config: the device key travels in every call, so a server on the internet must be https://');
    if (!key || !key.startsWith('ocd_')) throw new Error('config: the device key (ocd_…) from «تنظیمات ← دستگاه‌های مطب» is missing');
    return { ...c, server: c.server.replace(/\/+$/, ''), key };
}

/** One call to the clinic's device API. Throws with the status on anything but 2xx. */
export async function call(config, method, apiPath, body) {
    const res = await fetch(`${config.server}/api/device/v1${apiPath}`, {
        method,
        headers: { Authorization: `Bearer ${config.key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(`server answered ${res.status} ${data.message ?? ''}`.trim()), { status: res.status });
    return data;
}

/** Send one file's bytes to the device API (raw body, its name URI-encoded in a header). Throws like `call`. */
export async function sendFile(config, apiPath, bytes, name) {
    const res = await fetch(`${config.server}/api/device/v1${apiPath}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.key}`, Accept: 'application/json', 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) },
        body: bytes,
        signal: AbortSignal.timeout(120_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(`server answered ${res.status} ${data.message ?? ''}`.trim()), { status: res.status });
    return data;
}

/** Folders the bridge keeps inside the watched one. */
const SENT = 'sent';
const REFUSED = 'refused';

/** Move a file into a subfolder of the watched one, never over another file of the same name. */
function moveInto(dir, sub, name) {
    const target = path.join(dir, sub);
    mkdirSync(target, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    renameSync(path.join(dir, name), path.join(target, `${stamp}_${name}`));
}

/**
 * One round of the folder: every file in `config.folder.path` (not hidden, not in sent/ or refused/),
 * in name order (scanners number their pages), left untouched for `settle_ms` (default 5 s), is sent
 * and moved. Stops at the first server or network error, so the order is kept and the rest waits for
 * the next round. Result: what happened to each file sent, for the log.
 */
export async function folderOnce(config, { now = Date.now() } = {}) {
    const dir = config.folder.path;
    const settle = config.folder.settle_ms ?? 5000;
    const names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const done = [];
    for (const name of names) {
        if (now - statSync(path.join(dir, name)).mtimeMs < settle) continue;
        const answer = await sendFile(config, '/folder/files', readFileSync(path.join(dir, name)), name).catch((e) => {
            // The server refused this file itself (empty, say): set it aside rather than block the folder.
            if (e.status === 422) return { status: 'refused', reason: e.message };
            throw e;
        });
        if (answer.status === 'added') moveInto(dir, SENT, name);
        else {
            moveInto(dir, REFUSED, name);
            appendFileSync(path.join(dir, REFUSED, 'reasons.txt'), `${new Date().toISOString()}\t${name}\t${answer.reason}\n`);
        }
        done.push({ name, ...answer });
    }
    return done;
}

/** Load a driver by name from drivers/: a card reader's `charge(amountRials)`, or an attendance device's `readPunches()`. */
export async function loadDriver(name, options = {}) {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`bad driver name ${name}`);
    const mod = await import(pathToFileURL(path.join(here, 'drivers', `${name}.mjs`)).href);
    return mod.createDriver(options);
}

/**
 * One round of the card reader: take the next amount (if any), charge it, report the answer,
 * retrying the report until the server takes it. Result: what happened, for the log.
 */
export async function posOnce(config, driver, { retries = 5, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    const { request } = await call(config, 'GET', '/pos/next');
    if (!request) return null;
    let answer;
    try {
        answer = await driver.charge(request.amount_rials);
    } catch (e) {
        answer = { status: 'failed', failure: String(e?.message ?? e).slice(0, 120) };
    }
    const report = { status: answer.status === 'paid' ? 'paid' : 'failed', reference: answer.reference ?? null, terminal: answer.terminal ?? null, card_last4: answer.card_last4 ?? null, failure: answer.failure ?? null };
    for (let attempt = 0; ; attempt++) {
        try {
            await call(config, 'POST', `/pos/${request.id}/result`, report);
            return { id: request.id, ...report };
        } catch (e) {
            // A charged card must reach the books: keep trying while the server is unreachable.
            if (attempt >= retries || (e.status && e.status < 500)) throw e;
            await wait(2000 * 2 ** attempt);
        }
    }
}

/** Where the bridge remembers the last punch it sent, beside its config. */
const statePath = (config) => config.attendance?.state ?? path.join(here, 'attendance-state.json');

/** `YYYY-MM-DD HH:MM:SS` of the computer's clock `days` ago, for the first read (the device's own clock is local too). */
const localStamp = (days) => {
    const d = new Date(Date.now() - days * 86_400_000);
    const p = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} 00:00:00`;
};

/**
 * One round of attendance: read the device, send the punches after the last one sent (or of the last 62 days the
 * first time), in batches, and remember the newest sent. Result: how many were sent and what the server said.
 */
export async function attendanceOnce(config, driver) {
    let last = localStamp(config.attendance?.first_days ?? 62);
    try {
        last = JSON.parse(readFileSync(statePath(config), 'utf8')).last ?? last;
    } catch {
        // No state yet: the first round sends the recent past.
    }
    const fresh = (await driver.readPunches()).filter((p) => p.time > last).sort((a, b) => (a.time < b.time ? -1 : 1));
    let added = 0;
    let status = 'added';
    for (let i = 0; i < fresh.length; i += 1000) {
        const batch = fresh.slice(i, i + 1000);
        const answer = await call(config, 'POST', '/attendance/punches', { punches: batch });
        status = answer.status;
        added += answer.added ?? 0;
        writeFileSync(statePath(config), JSON.stringify({ last: batch.at(-1).time }));
    }
    return { sent: fresh.length, added, status };
}

async function main() {
    const at = process.argv.indexOf('--config');
    const config = loadConfig(at > 0 ? process.argv[at + 1] : path.join(here, 'bridge.json'));
    const { device } = await call(config, 'POST', '/hello', {});
    console.log(`پل مطب وصل شد: «${device.name}» (${device.abilities.join(', ')})`);
    const driver = device.abilities.includes('pos') && config.pos ? await loadDriver(config.pos.driver, config.pos.options) : null;
    const folder = device.abilities.includes('folder') && config.folder?.path;
    const clock = device.abilities.includes('attendance') && config.attendance ? await loadDriver(config.attendance.driver ?? 'zkteco', config.attendance.options) : null;
    let nextClock = 0;
    for (;;) {
        try {
            if (driver) {
                const done = await posOnce(config, driver);
                if (done) console.log(`کارت‌خوان: درخواست ${done.id} → ${done.status}`);
            }
        } catch (e) {
            console.error(`خطا: ${e.message}`);
        }
        try {
            if (folder) for (const f of await folderOnce(config)) console.log(`پوشه: ${f.name} → ${f.status === 'added' ? (f.filed ? 'پروندهٔ بیمار (عکس از سنسور)' : 'صندوق مدارک') : `رد شد (${f.reason})`}`);
        } catch (e) {
            console.error(`خطای پوشه: ${e.message}`);
        }
        try {
            if (clock && Date.now() >= nextClock) {
                nextClock = Date.now() + (config.attendance.every_ms ?? 300_000);
                const r = await attendanceOnce(config, clock);
                if (r.sent) console.log(`حضور و غیاب: ${r.sent} ورود و خروج فرستاده شد${r.status === 'off' ? ' (حضور و غیاب مطب خاموش است)' : ''}`);
            }
        } catch (e) {
            console.error(`خطای دستگاه حضور و غیاب: ${e.message}`);
        }
        await new Promise((r) => setTimeout(r, config.poll_ms ?? 3000));
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
