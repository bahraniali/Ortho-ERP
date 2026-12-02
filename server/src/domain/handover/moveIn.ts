/**
 * The clinic server's side of «انتقال مطب ابری به این سرور» (decisions/0367, contract §11.3): a fresh desktop
 * install takes one clinic from the multi-clinic cloud, with every row and file, and becomes its only writer.
 *
 * Flow: `startMoveIn` begins the handover with the code (the cloud checks it, the schema and the owner's mobile,
 * and puts the clinic on hold), answers the form at once, and runs the copy in the background: every table but
 * `users` (each emptied here first, so a retry starts clean), then the files, then `finish` (tables the cloud
 * says changed during the hold are copied again, up to three rounds), then the pairing with a cloud mirror when
 * the cloud names one, and last `users` and the owner's new local password. The server counts as installed only
 * once `users` has rows, so nobody signs in to half a clinic. Progress is in memory (`moveProgress()`).
 * Guarantees: ids stay identical (rows are written as they come, foreign key checks off); every value and file
 * arrives sealed under this server's APP_KEY (the cloud re-seals it); a copy that fails leaves the clinic on hold
 * in the cloud, so the owner can try again with the same code or give the move up (`cancelMoveIn`).
 * Never: run on a server that already has users, or with a cloud address that is not https (patients' data
 * crosses), empty or write a table the cloud names that is not in this server's own handover plan, or audit before the last row is in (the cloud's audit rows carry the same ids).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'kysely';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { clinicMode, isDesktop, serverId } from '../edition/edition.js';
import { passwordField, setPassword } from '../identity/passwords.js';
import { activateCloud } from '../sync/activation.js';
import { applyChanges, withForeignKeysOff, type Change } from '../sync/apply.js';
import { normalisePairingCode, openPairingBox, sealPairingBox } from '../sync/pairingCode.js';
import { syncFetch } from '../sync/signature.js';
import { schemaName } from '../sync/state.js';
import { needsInstall } from '../system/install.js';
import { tablePlan, xorSums } from './scope.js';

/** Where the copy is, for the install page. */
export interface MoveProgress {
    phase: 'idle' | 'tables' | 'files' | 'finish' | 'mirror' | 'users' | 'done' | 'failed';
    clinicName: string | null;
    tablesDone: number;
    tablesTotal: number;
    rows: number;
    filesDone: number;
    filesTotal: number;
    /** Files the cloud could not read (listed in the log); the move goes on without them. */
    filesMissing: number;
    /** Persian, for the page: why it failed, or how the mirror pairing went. */
    message: string | null;
}

/** The cloud answered something the move cannot go on with. */
class MoveFailed extends Error {}

const IDLE: MoveProgress = { phase: 'idle', clinicName: null, tablesDone: 0, tablesTotal: 0, rows: 0, filesDone: 0, filesTotal: 0, filesMissing: 0, message: null };
/** Rounds of copying changed tables again before giving up (a busy table can keep changing during the hold). */
const FINISH_ROUNDS = 3;
const PAGE = 500;
const CALL_TIMEOUT_MS = 120_000;

let progress: MoveProgress = { ...IDLE };
let running = false;
/** The handover in progress or failed, so the owner can give it up. */
let current: { baseUrl: string; linkId: string; secret: string } | null = null;

/** Where the move is (a copy, so callers cannot change it). */
export function moveProgress(): MoveProgress {
    return { ...progress };
}

const moveSchema = z.object({
    url: z.string().trim().max(255),
    code: z.string().trim().min(1, 'کد انتقال را بنویسید.').max(40),
    owner_mobile: z.string().transform((v) => normalizeMobile(v) ?? '').refine((v) => v !== '', 'شماره موبایل معتبر نیست.'),
    owner_password: passwordField,
});

/** The cloud's base URL: https, or http only to this machine (tests and a cloud on the same PC). */
function cloudBaseUrl(input: string): string {
    let url: URL;
    try {
        url = new URL(input);
    } catch {
        throw ValidationError.of('url', 'نشانی نسخهٔ ابری درست نیست؛ مثلاً https://clinic.ortho.ir');
    }
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw ValidationError.of('url', 'نشانی نسخهٔ ابری باید با https شروع شود.');
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

interface Begun {
    handover_id: string;
    secret_box: string;
    clinic: { id: number; name: string };
    tables: Array<{ name: string; rows: number }>;
    files: { count: number; bytes: number };
}

/** A begun move: the cloud holds the clinic; `run` copies it. */
interface MoveJob {
    run(): Promise<void>;
}

/**
 * Begin moving a cloud clinic here and copy it in the background. Input: `url` (the cloud), `code` (from the
 * cloud's operator), `owner_mobile` (an owner of the clinic in the cloud) and `owner_password` (their new
 * password on this server). Resolves once the cloud has put the clinic on hold; the copy goes on after and its
 * end shows in `moveProgress()` (`done` or `failed`).
 * Throws ValidationError: bad input; this is not a fresh desktop install; a move already runs; the cloud cannot
 * be reached; a wrong or expired code (`code`); another version (`url`); not an owner (`owner_mobile`).
 * Side effects: those of `moveClinicIn`, later.
 */
export async function startMoveIn(input: unknown): Promise<void> {
    const job = await beginMove(input);
    void job.run();
}

/**
 * The whole move, awaited (the CLI-free path tests and `startMoveIn` share). Input and errors as `startMoveIn`.
 * Result: the progress at the end, `done` or `failed` with its message. Side effects: the clinic's rows and
 * files written here, the cloud's copy marked moved, this server paired with the cloud mirror when the cloud
 * names one (mode `primary`), the owner's password set; audit `clinic.moved_in`.
 */
export async function moveClinicIn(input: unknown): Promise<MoveProgress> {
    const job = await beginMove(input);
    await job.run();
    return moveProgress();
}

async function beginMove(input: unknown): Promise<MoveJob> {
    const v = parse(moveSchema, input);
    if (!isDesktop() || clinicMode() !== 'standalone') throw ValidationError.of('url', 'انتقال فقط روی سرور مطب تازه نصب‌شده انجام می‌شود.');
    if (running) throw ValidationError.of('url', 'انتقال در جریان است.');
    if (!(await needsInstall())) throw ValidationError.of('url', 'این سرور مطب دارد؛ انتقال فقط روی سرور تازه انجام می‌شود.');
    const baseUrl = cloudBaseUrl(v.url);
    running = true;
    try {
        const begun = await begin(baseUrl, v.code, v.owner_mobile);
        current = { baseUrl, linkId: begun.handover_id, secret: openPairingBox(v.code, 'sync-secret', begun.secret_box) };
        progress = { ...IDLE, phase: 'tables', clinicName: begun.clinic.name, tablesTotal: begun.tables.length, filesTotal: begun.files.count };
        const target = current;
        return {
            run: () =>
                copy(target, begun, v.owner_mobile, v.owner_password)
                    .catch((e) => {
                        logger.error({ err: e }, 'moving the clinic from the cloud failed');
                        progress = { ...progress, phase: 'failed', message: e instanceof MoveFailed || e instanceof ValidationError ? e.message : 'انتقال کامل نشد؛ دوباره تلاش کنید یا انتقال را لغو کنید.' };
                    })
                    .finally(() => (running = false)),
        };
    } catch (e) {
        running = false;
        throw e;
    }
}

/** The code-authenticated start; the cloud's refusals as the form's field errors. */
async function begin(baseUrl: string, code: string, ownerMobile: string): Promise<Begun> {
    const body = { code, server_id: serverId(), schema: await schemaName(), app_key_box: sealPairingBox(normalisePairingCode(code), 'app-key', config.appKey), owner_mobile: ownerMobile };
    let res: Response;
    try {
        res = await fetch(`${baseUrl}/api/sync/v1/handover/begin`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    } catch {
        throw ValidationError.of('url', 'نسخهٔ ابری در دسترس نیست؛ نشانی و اینترنت را بررسی کنید.');
    }
    const answer = (await res.json().catch(() => ({}))) as Partial<Begun> & { error?: string };
    if (res.ok && answer.handover_id) return answer as Begun;
    if (answer.error === 'bad_code') throw ValidationError.of('code', 'کد انتقال درست نیست یا منقضی شده است.');
    if (answer.error === 'schema_mismatch') throw ValidationError.of('url', 'نسخهٔ این سرور با نسخهٔ ابری یکی نیست؛ اول هر دو را به یک نسخه به‌روز کنید.');
    if (answer.error === 'not_owner') throw ValidationError.of('owner_mobile', 'این شماره مدیر این مطب در نسخهٔ ابری نیست.');
    if (answer.error === 'not_cloud' || res.status === 404) throw ValidationError.of('url', 'این نشانی نسخهٔ ابری چندمطبی نیست.');
    if (res.status === 429) throw ValidationError.of('code', 'تلاش‌ها زیاد بود؛ چند دقیقه بعد دوباره امتحان کنید.');
    throw ValidationError.of('url', 'نسخهٔ ابری انتقال را نپذیرفت.');
}

type Target = { baseUrl: string; linkId: string; secret: string };

/** One signed call; the answer's JSON, or MoveFailed for any refusal. */
async function call<T>(target: Target, path: string, body: object): Promise<{ status: number; body: T }> {
    const res = await syncFetch(target, 'POST', `/api/sync/v1/handover/${path}`, body, { timeoutMs: CALL_TIMEOUT_MS });
    const answer = res.json<T & { error?: string }>();
    if (res.status === 200 || (res.status === 409 && answer.error === 'changed')) return { status: res.status, body: answer };
    throw new MoveFailed(answer.error === 'not_running' ? 'انتقال در نسخهٔ ابری لغو شده است؛ از پشتیبانی کد تازه بگیرید.' : `نسخهٔ ابری پاسخ نداد (${answer.error ?? res.status}).`);
}

/** What was copied of each table: rows, and the XOR of the cloud's page fingerprints (sent back at `finish`). */
interface Copied {
    rows: Map<string, number>;
    sums: Map<string, string>;
}

async function copy(target: Target, begun: Begun, ownerMobile: string, ownerPassword: string): Promise<void> {
    const copied: Copied = { rows: new Map(), sums: new Map() };
    // Only tables this server would hand over itself: the cloud must never empty or write this server's own
    // machinery (deployment, sync_link, sessions…), whatever names it sends.
    const known = new Set((await tablePlan()).map((t) => t.name));
    let users: Array<Record<string, unknown>> = [];
    const copyTable = async (table: string) => {
        if (!known.has(table)) throw new MoveFailed(`نسخهٔ ابری جدول ناشناخته‌ای فرستاد (${table}).`);
        const sums: string[] = [];
        let n = 0;
        if (table === 'users') {
            users = [];
            await eachPage(target, table, async (rows, sum) => {
                users.push(...rows);
                sums.push(sum);
            });
            n = users.length;
        } else {
            await withForeignKeysOff((tx) => sql`DELETE FROM ${sql.table(table)}`.execute(tx));
            await eachPage(target, table, async (rows, sum) => {
                await withForeignKeysOff((tx) => applyChanges(tx, rows.map((row): Change => ({ table, op: 'insert', pk: {}, row }))));
                sums.push(sum);
                n += rows.length;
                progress.rows += rows.length;
            });
        }
        copied.rows.set(table, n);
        copied.sums.set(table, xorSums(sums));
    };
    for (const t of begun.tables) {
        await copyTable(t.name);
        progress.tablesDone++;
    }
    progress.phase = 'files';
    await copyFiles(target, begun.clinic.id);
    progress.phase = 'finish';
    const finished = await finish(target, copied, copyTable);
    await pairMirror(finished.mirror);
    progress.phase = 'users';
    await writeUsers(users, ownerMobile, ownerPassword);
    await audit('clinic.moved_in', { type: 'clinic', id: begun.clinic.id }, { rows: progress.rows, files: progress.filesDone, missing: progress.filesMissing, mirror: !!finished.mirror });
    current = null;
    progress.phase = 'done';
}

async function eachPage(target: Target, table: string, use: (rows: Array<Record<string, unknown>>, sum: string) => Promise<void>): Promise<void> {
    let after: Record<string, unknown> | null = null;
    do {
        const page: { body: { rows: Array<Record<string, unknown>>; sum: string; next: Record<string, unknown> | null } } = await call(target, 'rows', { table, after, limit: PAGE });
        if (page.body.rows.length) await use(page.body.rows, page.body.sum);
        after = page.body.next;
    } while (after);
}

/** `finish`, copying again the tables the cloud says changed during the hold. */
async function finish(target: Target, copied: Copied, copyTable: (t: string) => Promise<void>): Promise<{ mirror: { url: string; code: string } | null }> {
    for (let round = 0; round < FINISH_ROUNDS; round++) {
        const body = { rows: Object.fromEntries(copied.rows), sums: Object.fromEntries(copied.sums), files: progress.filesDone };
        const r = await call<{ mirror: { url: string; code: string } | null; tables?: string[] }>(target, 'finish', body);
        if (r.status === 200) return { mirror: r.body.mirror };
        for (const t of r.body.tables ?? []) await copyTable(t);
    }
    throw new MoveFailed('داده‌های مطب در نسخهٔ ابری هنگام انتقال تغییر می‌کرد؛ دوباره تلاش کنید.');
}

/** A stored path the cloud named, checked: inside this clinic's folder, nothing that climbs out. */
function safeTarget(clinicId: number, to: string): string | null {
    if (!to.startsWith(`clinics/${clinicId}/`) || to.includes('..') || !/^[A-Za-z0-9_./-]+$/.test(to)) return null;
    return path.join(config.storageDir, to);
}

async function copyFiles(target: Target, clinicId: number): Promise<void> {
    let after: string | null = null;
    do {
        const page: { body: { files: Array<{ path: string; to: string }>; next: string | null } } = await call(target, 'files', { after, limit: PAGE });
        for (const f of page.body.files) await copyFile(target, clinicId, f);
        after = page.body.next;
    } while (after);
}

async function copyFile(target: Target, clinicId: number, f: { path: string; to: string }): Promise<void> {
    const full = safeTarget(clinicId, f.to);
    if (!full) throw new MoveFailed('نسخهٔ ابری مسیر فایل نادرستی فرستاد.');
    // A file a failed attempt already brought is sealed with this server's key: keep it.
    if (await fs.stat(full).then((s) => s.size > 0, () => false)) {
        progress.filesDone++;
        return;
    }
    const res = await syncFetch(target, 'GET', `/api/sync/v1/handover/file?path=${encodeURIComponent(f.path)}`, undefined, { timeoutMs: CALL_TIMEOUT_MS });
    if (res.status === 404) {
        // As the owner's export does: one unreadable file must not stop the move (decisions/0015).
        logger.warn({ to: f.to }, 'moving the clinic: the cloud could not read a file');
        progress.filesMissing++;
        return;
    }
    if (res.status !== 200) throw new MoveFailed(`نسخهٔ ابری فایل را نفرستاد (${res.status}).`);
    await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await fs.writeFile(`${full}.part`, res.bytes(), { mode: 0o600 });
    await fs.rename(`${full}.part`, full);
    progress.filesDone++;
}

/** Pairs with the cloud mirror the cloud named; a failure leaves this server standalone, to activate later. */
async function pairMirror(mirror: { url: string; code: string } | null): Promise<void> {
    if (!mirror) return;
    progress.phase = 'mirror';
    try {
        await activateCloud(mirror.url, mirror.code);
        progress.message = 'نسخهٔ ابری به این سرور وصل شد.';
    } catch (e) {
        logger.warn({ err: e }, 'moving the clinic: pairing with the cloud mirror failed');
        progress.message = 'مطب منتقل شد، اما نسخهٔ ابری وصل نشد؛ از «تنظیمات ← نسخهٔ ابری» دوباره فعالش کنید.';
    }
}

/** The clinic's people last (the server counts as installed from here), and the owner's password on this server. */
async function writeUsers(users: Array<Record<string, unknown>>, ownerMobile: string, ownerPassword: string): Promise<void> {
    if (!users.length) throw new MoveFailed('نسخهٔ ابری کاربری برای این مطب نفرستاد.');
    await withForeignKeysOff(async (tx) => {
        await applyChanges(tx, users.map((row): Change => ({ table: 'users', op: 'insert', pk: {}, row })));
        const owner = users.find((u) => u.mobile === ownerMobile);
        if (!owner) throw new MoveFailed('مدیر مطب در کاربران رسیده پیدا نشد.');
        await setPassword(Number(owner.id), ownerPassword, tx, null);
    });
}

/**
 * Give up a move that failed: the cloud hosts the clinic again and its staff work there as before. The rows
 * already copied here stay until the next attempt replaces them (the server is still not installed).
 * Throws ValidationError when no failed move is waiting or the cloud cannot be reached.
 */
export async function cancelMoveIn(): Promise<void> {
    if (running || !current) throw ValidationError.of('url', 'انتقالی برای لغو نیست.');
    try {
        await call(current, 'cancel', {});
    } catch {
        throw ValidationError.of('url', 'نسخهٔ ابری در دسترس نیست؛ کمی بعد دوباره لغو کنید.');
    }
    current = null;
    progress = { ...IDLE };
}
