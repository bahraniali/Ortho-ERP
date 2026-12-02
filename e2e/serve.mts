/**
 * The app under the browser tests (decisions/0294), started by Playwright's `webServer`:
 * 1. a fake Ortho Core (server/test/fakeCore.ts) on a free port, with the clinic's messaging wallet, so
 *    signature codes and reminders are "sent" into memory instead of to a phone;
 * 2. the `ortho_clinic_e2e` database emptied, migrated and seeded (seed.mts);
 * 3. the real server entry (server/src/main.ts, with its start-up steps) in this process, on E2E_PORT,
 *    serving the built client (VITE_DEV=0) with the log SMS driver and the fake payment gateway;
 * 4. a control server on a free port that tells the specs the last SMS code sent to a mobile (the sign-in code
 *    of the log driver, or the message the fake Core took), its address written to e2e/.out/harness.json.
 *
 * Why one process: the codes live in the server's memory (sms.ts `lastLoggedCode`) and the fake Core's, so
 * the specs read them without parsing logs. Everything test-only lives here, outside server/src: the
 * production server cannot reach it, and main.ts already refuses SMS_DRIVER=log and PAYMENT_DRIVER=fake in
 * production.
 * Never: point this at a database whose name does not end in `_e2e`; listen on anything but 127.0.0.1.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '.out');
const database = process.env.E2E_DB ?? 'ortho_clinic_e2e';
if (!/_e2e$/.test(database)) throw new Error(`refusing to reset ${database}: the e2e database name must end in _e2e`);
const port = Number(process.env.E2E_PORT);
if (!port) throw new Error('E2E_PORT is not set (playwright.config.ts picks it)');

// Files and sessions of the last run belong to its database, which is emptied below.
for (const dir of ['storage', 'auth', 'metrics']) fs.rmSync(path.join(out, dir), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'storage'), { recursive: true });

const CLIENT_ID = 'e2e-clinic';
const CLIENT_SECRET = 'e2e-secret-not-for-production';
const CORE_ACCOUNT = 'acc-e2e';
const { startFakeCore } = await import('../server/test/fakeCore.js');
const core = await startFakeCore(CLIENT_ID, CLIENT_SECRET);
core.api.accounts.set(CORE_ACCOUNT, { id: CORE_ACCOUNT, name: 'مطب آزمون', external_ref: 'clinic-1', owner: null, balance_rials: 1_000_000_000, active: true });

/**
 * The built client's folder. Express's sendFile refuses any path with a dot-folder in it, so in a git worktree
 * under a folder whose name starts with a dot the precompressed assets would fail; a link from the system's temp folder avoids the dot.
 */
function clientDir(): string {
    const dist = path.resolve(here, '..', 'client', 'dist');
    if (!fs.existsSync(path.join(dist, '.vite', 'manifest.json'))) throw new Error('client/dist is not built: run `npm run build -w client` (npm run e2e does it)');
    if (!dist.split(path.sep).some((part) => part.startsWith('.'))) return dist;
    const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ortho-clinic-e2e-')), 'dist');
    fs.symlinkSync(dist, link);
    return link;
}

// Before anything reads server/src/config.ts: it reads the environment once, at import.
Object.assign(process.env, {
    CLIENT_DIR: clientDir(),
    ENV_FILE: '/dev/null',
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_URL: `http://127.0.0.1:${port}`,
    // A fixed key for a throw-away database: sealed patient fields stay readable across one run.
    APP_KEY: 'e2e-only-app-key-0123456789abcdef0123456789abcdef',
    DB_HOST: process.env.E2E_DB_HOST ?? '127.0.0.1',
    DB_DATABASE: database,
    DB_USERNAME: process.env.E2E_DB_USER ?? 'clinic',
    DB_PASSWORD: process.env.E2E_DB_PASSWORD ?? 'clinic',
    STORAGE_DIR: path.join(out, 'storage'),
    VITE_DEV: '0',
    SMS_DRIVER: 'log',
    PAYMENT_DRIVER: 'fake',
    LAB_DRIVER: 'off',
    PUBLIC_UPDATES_URL: 'off',
    LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'warn',
    RUN_WORKER: 'true',
    ORTHO_CORE_URL: core.url,
    ORTHO_CORE_CLIENT_ID: CLIENT_ID,
    ORTHO_CORE_CLIENT_SECRET: CLIENT_SECRET,
    ORTHO_CORE_AGENT_KEY: '',
    CORE_SIGN_IN: 'false',
});

const { sql } = await import('kysely');
const { db } = await import('../server/src/db/index.js');
const { migrate } = await import('../server/src/db/migrator.js');
const tables = await sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()`.execute(db());
await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(db());
for (const { t } of tables.rows) await sql`DROP TABLE IF EXISTS ${sql.table(t)}`.execute(db());
await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(db());
await migrate(db());
const { seedE2eClinic } = await import('./seed.mjs');
const seeded = await seedE2eClinic(CORE_ACCOUNT);

const { lastLoggedCode } = await import('../server/src/domain/identity/sms.js');

/** The last message the fake Core took for this mobile, or ''. */
function lastMessageTo(mobile: string): string {
    const all = [...core.api.messages.values()].filter((m) => m.to === mobile);
    return all.at(-1)?.text ?? '';
}

const control = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const mobile = url.searchParams.get('mobile') ?? '';
    const send = (body: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/otp') return send({ code: lastLoggedCode.get(mobile) ?? null });
    if (url.pathname === '/sms') return send({ text: lastMessageTo(mobile), count: [...core.api.messages.values()].filter((m) => m.to === mobile).length });
    res.writeHead(404).end();
});
control.listen(0, '127.0.0.1');
await new Promise((r) => control.once('listening', r));
fs.writeFileSync(path.join(out, 'harness.json'), JSON.stringify({ baseURL: `http://127.0.0.1:${port}`, control: `http://127.0.0.1:${(control.address() as AddressInfo).port}`, ...seeded }, null, 2));

await import('../server/src/main.js');
