/**
 * Updates ordered from Ortho Core (decisions/0030): the web app's part ends at "this package is
 * genuine, here it is"; a root-owned updater installs it.
 *
 * Flow:
 * 1. The heartbeat answers `update: { id, version }` (the team pressed «نصب» in Core).
 * 2. `receiveUpdate` reports `installing`, downloads `GET /updates/:id/package` into
 *    UPDATES_DIR/incoming with the kit, which checks the SHA-256 Core announced and the detached
 *    Ed25519 signature (the clinic's release format, `detached_sig`) against the keys the installer pinned in
 *    /etc/ortho-clinic/release-keys.pem and Ortho Core's updates key (/etc/ortho-core/updates-key.pem,
 *    decisions/0041: Core signs what it takes from git or an owner uploads), then drops the
 *    package, its signature and a `request` file into UPDATE_REQUEST_DIR (production:
 *    /srv/ortho-clinic/shared/update-request).
 * 3. The root systemd path unit (deploy/systemd/ortho-clinic-update.path) sees `request` and runs
 *    deploy/ortho-clinic-update.sh, which verifies again, runs the installer
 *    (deploy/install-clinic.sh, with its backup and automatic rollback) and writes its progress to
 *    a root-owned status file (UPDATE_STATUS_FILE).
 *    On the Windows desktop edition (decisions/0368, contract §13.3) the same request folder is
 *    read by deploy/windows/update.ps1, run every minute as SYSTEM by a scheduled task: the
 *    package is `<id>.zip` (`ortho-clinic-win-<version>.zip` in Core) and that script checks the
 *    signature again, backs up, swaps `app` and rolls back on failure.
 * «برگشت به نسخهٔ قبل» (Core decisions/0046, decisions/0379) is an order with `action: 'rollback'`
 * and no package: `receiveUpdate` checks it names an older version and writes a request with
 * `action=rollback`; the root updater starts the release the idle blue-green slot kept, or refuses
 * (`no_blue_green`, `not_previous`). The Windows edition keeps no second release and refuses it here.
 * 4. `syncUpdateResult` reads that file (in the new version after a successful install, or the old
 *    one after a rollback) and reports each new status to Core once.
 *
 * Why the web app never installs: it faces the internet and runs without rights over its own
 * code. If it could unpack and start a package, one bug in it would become code running with the
 * rights to replace the clinic. So it only fetches and checks bytes; the updater, with root's
 * rights, trusts only its own pinned keys and Core's updates key (root-owned files) and checks
 * everything again. The only bridge between
 * them is the request folder: no sudo rule, no socket, no command the web app can run.
 *
 * Never: extract, import or run anything from a package; follow a request already waiting; keep a
 * refused package; send Core more than a code and a short sentence.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import {
    compareVersions,
    CoreUnreachableError,
    downloadPackage,
    PackageError,
    reportUpdateResult,
    verifyDownloaded,
    type CheckState,
    type HandleUpdateOptions,
    type UpdateClient,
    type UpdateOrder,
    type UpdateResult,
    type UpdateStatus,
} from '../../connector/index.js';
import { logger } from '../../lib/logger.js';
import { isDesktop } from '../edition/edition.js';

/** The clinic's releases are about 30 MB; anything far larger is not one. */
const MAX_PACKAGE_BYTES = 300 * 1024 * 1024;
/** The same versions build-release.sh accepts; it also keeps the version safe in a file name. */
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$/;
const STATUSES: UpdateStatus[] = ['installing', 'installed', 'rolled_back', 'failed'];

/** What the root updater wrote in the status file. */
export interface UpdaterStatus {
    id: string;
    status: UpdateStatus;
    version?: string;
    message?: string;
}

/** How `receiveUpdate` ended, for the log and tests. */
export type ReceiveOutcome = 'handed_off' | 'skipped' | 'failed';

const requestDir = () => config.core.updateRequestDir;
const incomingDir = () => path.join(config.core.updatesDir, 'incoming');
const reportedFile = () => path.join(config.core.updatesDir, 'reported.json');

/**
 * `ok` when the root updater is installed (the installer made its status folder), else `off`:
 * without it an ordered update fails at once with `no_updater` instead of waiting forever.
 */
export function updaterState(): CheckState {
    return fs.existsSync(path.dirname(config.core.updateStatusFile)) && fs.existsSync(requestDir()) ? 'ok' : 'off';
}

/**
 * Takes an update Core ordered (the agent's `onUpdate`). Reports `installing`, downloads and
 * verifies the package and hands it to the root updater; reports `failed` with a code when
 * anything refuses (`no_updater`, `downgrade`, `order_closed`, `package_gone`, `hash_mismatch`,
 * `bad_signature`, `no_trusted_key`, `busy`, …). An order this server already took (a request is
 * waiting, or the updater wrote about it) is not taken twice: its status is reported instead.
 * Never throws.
 */
export async function receiveUpdate(order: UpdateOrder, client: UpdateClient): Promise<ReceiveOutcome> {
    const id = String(order.id);
    if (fs.existsSync(path.join(requestDir(), 'request')) || readUpdaterStatus()?.id === id) {
        await syncUpdateResult(client);
        return 'skipped';
    }
    if (order.version === config.version) {
        // The ordered version already runs (its "installed" report was lost): say so, do not reinstall.
        await reportUpdateResult(client, id, { status: 'installed', version: config.version });
        return 'skipped';
    }
    if (order.action === 'rollback') return requestRollback(order, client);
    let staged: string | null = null;
    try {
        refuseEarly(order);
        if (!(await reportUpdateResult(client, id, { status: 'installing', message: 'downloading' }))) {
            // Core refused (e.g. 409 order_closed: the team cancelled) or cannot be told: do not start.
            logger.warn({ id }, 'Ortho Core update: Core did not take «installing»; not starting');
            return 'skipped';
        }
        const opts = kitOptions(order, client);
        const downloaded = await downloadPackage(opts);
        staged = downloaded.file;
        await verifyDownloaded(downloaded, opts);
        handOff(order, downloaded.file, downloaded.headers.signature ?? '');
        staged = null;
        await reportUpdateResult(client, id, { status: 'installing', message: 'handed to the updater', version: order.version });
        logger.info({ id, version: order.version }, 'Ortho Core update: package verified and handed to the updater');
        return 'handed_off';
    } catch (e) {
        const { code, message } = describe(e);
        logger.error({ id, code, message }, 'Ortho Core update: refused');
        await reportUpdateResult(client, id, { status: 'failed', message: `${code}: ${message}` });
        return 'failed';
    } finally {
        if (staged) fs.rmSync(staged, { force: true });
    }
}

/**
 * Hands a rollback order to the root updater: a request with `action=rollback` and no package.
 * Refuses (`no_updater`, `rollback_unsupported` on Windows, `bad_version`, `not_previous` for a
 * version not older than the running one, `busy`) and tells Core. Never throws.
 */
async function requestRollback(order: UpdateOrder, client: UpdateClient): Promise<ReceiveOutcome> {
    const id = String(order.id);
    try {
        refuseRollbackEarly(order);
        if (!(await reportUpdateResult(client, id, { status: 'installing', message: 'going back' }))) return 'skipped';
        clearRequestDir();
        writeRequest(order, ['action=rollback']);
        await reportUpdateResult(client, id, { status: 'installing', message: 'handed to the updater', version: order.version });
        logger.info({ id, version: order.version }, 'Ortho Core update: rollback handed to the updater');
        return 'handed_off';
    } catch (e) {
        const { code, message } = describe(e);
        logger.error({ id, code, message }, 'Ortho Core update: rollback refused');
        await reportUpdateResult(client, id, { status: 'failed', message: `${code}: ${message}` });
        return 'failed';
    }
}

function refuseRollbackEarly(order: UpdateOrder): void {
    if (updaterState() !== 'ok') throw new PackageError('no_updater', 'the root updater is not installed on this server (run install-clinic.sh once)');
    // The Windows updater swaps one folder and keeps no second release running to go back to.
    if (isDesktop()) throw new PackageError('rollback_unsupported', 'the Windows edition goes back only by installing a release');
    if (!VERSION.test(order.version)) throw new PackageError('bad_version', 'the ordered version is not a release version');
    if (compareVersions(order.version, config.version) >= 0) throw new PackageError('not_previous', `version ${order.version} is not older than the running ${config.version}`);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(String(order.id))) throw new PackageError('bad_order', 'the order id is not usable');
}

/**
 * Reports the root updater's latest status to Core when it is new (each id and status once;
 * what was reported is kept in UPDATES_DIR/reported.json, the app's own folder). Called at start
 * and every few seconds by the agent. Never throws.
 */
export async function syncUpdateResult(client: UpdateClient): Promise<void> {
    const status = readUpdaterStatus();
    if (!status || isLocalUpdate(status.id)) return;
    const reported = readJson(reportedFile());
    if (reported?.id === status.id && reported?.status === status.status) return;
    const result: UpdateResult = { status: status.status };
    if (status.message) result.message = status.message;
    if (status.version) result.version = status.version;
    if (await reportUpdateResult(client, status.id, result)) {
        try {
            fs.writeFileSync(reportedFile(), JSON.stringify({ id: status.id, status: status.status }), { mode: 0o600 });
        } catch (err) {
            logger.warn({ reason: err instanceof Error ? err.message : 'unwritable' }, 'Ortho Core update: could not note the report');
        }
    }
}

/**
 * True for an install the operator started on the server from git (`sudo ortho-clinic-update
 * <version>`, decisions/0040): its id starts with `local-` and Core never ordered it, so it is not
 * reported (Core would refuse an unknown order on every sync). Core sees the new version in the
 * next heartbeat instead.
 */
export function isLocalUpdate(id: string): boolean {
    return id.startsWith('local-');
}

/** The status file the root updater writes, or null when there is none or it is not well formed. */
export function readUpdaterStatus(): UpdaterStatus | null {
    const raw = readJson(config.core.updateStatusFile);
    if (!raw || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(raw.id)) return null;
    if (!STATUSES.includes(raw.status as UpdateStatus)) return null;
    return {
        id: raw.id,
        status: raw.status as UpdateStatus,
        ...(typeof raw.version === 'string' && VERSION.test(raw.version) ? { version: raw.version } : {}),
        ...(typeof raw.message === 'string' && raw.message ? { message: raw.message.slice(0, 500) } : {}),
    };
}

function refuseEarly(order: UpdateOrder): void {
    if (updaterState() !== 'ok') throw new PackageError('no_updater', isDesktop() ? 'the Windows updater is not installed on this server (run the installer again)' : 'the root updater is not installed on this server (run install-clinic.sh once)');
    if (!VERSION.test(order.version)) throw new PackageError('bad_version', 'the ordered version is not a release version');
    if (compareVersions(order.version, config.version) < 0) throw new PackageError('downgrade', `version ${order.version} is older than the running ${config.version}`);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(String(order.id))) throw new PackageError('bad_order', 'the order id is not usable');
}

/**
 * The kit's download and verification, set for the clinic: only `detached_sig` packages (the
 * clinic's signed tar.gz), checked against the trusted keys (`trustedKeys`), newer than the running
 * version. `handOff` is the kit's hook for `handleUpdate`, which the clinic does not use (it needs
 * the signature too, see `handOff` below), so it is never called.
 */
function kitOptions(order: UpdateOrder, client: UpdateClient): HandleUpdateOptions {
    return {
        ...client,
        order,
        stagingDir: incomingDir(),
        verify: { publicKeys: trustedKeys(), product: 'ortho-clinic', currentVersion: config.version },
        formats: ['detached_sig'],
        maxBytes: MAX_PACKAGE_BYTES,
        handOff: async () => {
            throw new PackageError('not_used', 'the clinic hands packages off itself');
        },
    };
}

/**
 * Moves the verified package and its raw signature into the request folder and writes `request`
 * last (by rename, so the root updater never sees half of it). One request at a time.
 */
function handOff(order: UpdateOrder, file: string, signature: string): void {
    const dir = clearRequestDir();
    const base = path.join(dir, packageName(order));
    moveFile(file, base);
    fs.writeFileSync(`${base}.sig`, Buffer.from(signature, 'base64'), { mode: 0o600 });
    writeRequest(order);
}

/** The request folder emptied of an earlier request's leftovers; `busy` while a request waits. */
function clearRequestDir(): string {
    const dir = requestDir();
    if (fs.existsSync(path.join(dir, 'request'))) throw new PackageError('busy', 'another update is waiting for the updater');
    for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { force: true, recursive: true });
    return dir;
}

/** Writes `request` (id, version and any extra lines) by rename, so the updater never reads half of it. */
function writeRequest(order: UpdateOrder, extra: string[] = []): void {
    const dir = requestDir();
    const tmp = path.join(dir, '.request.tmp');
    fs.writeFileSync(tmp, [`id=${String(order.id)}`, `version=${order.version}`, ...extra].join('\n') + '\n', { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, 'request'));
}

/**
 * The package's name for the updater that reads the folder: the Linux root updater takes
 * `ortho-clinic-<version>.tar.gz`, the Windows updater `<id>.zip` (contract §13.3).
 */
function packageName(order: UpdateOrder): string {
    return isDesktop() ? `${String(order.id)}.zip` : `ortho-clinic-${order.version}.tar.gz`;
}

/** Rename, or copy and delete when the two folders are on different file systems. */
function moveFile(from: string, to: string): void {
    try {
        fs.renameSync(from, to);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
        fs.copyFileSync(from, to);
        fs.rmSync(from, { force: true });
    }
}

/**
 * The keys a package may be signed by: the ones the installer pinned, plus Ortho Core's updates
 * key when its file is there (decisions/0041, decided by the development team under the owner's go
 * 2026-10-26; to review). Why Core's key: the owner wants every app updated from Core («آپلود
 * بسته» and releases Core lists from git), and Core signs those with one key of its own. Its
 * owner and mode are not checked here: this side only decides whether to hand bytes over; the
 * root updater, which installs, refuses a key file that is not root's alone.
 */
export function trustedKeys(): string[] {
    return [...publicKeysIn(config.core.releaseKeysFile), ...publicKeysIn(config.core.updatesKeyFile)];
}

/** The PEM public keys in a file; none when it is missing or unreadable. */
function publicKeysIn(file: string): string[] {
    try {
        return fs.readFileSync(file, 'utf8').match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g) ?? [];
    } catch {
        return [];
    }
}

function readJson(file: string): Record<string, unknown> | null {
    try {
        const v = JSON.parse(fs.readFileSync(file, 'utf8'));
        return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch {
        return null;
    }
}

function describe(e: unknown): { code: string; message: string } {
    if (e instanceof PackageError) return { code: e.code, message: e.message };
    if (e instanceof CoreUnreachableError) return { code: 'core_unreachable', message: e.message };
    return { code: 'update_failed', message: e instanceof Error ? e.message.slice(0, 200) : 'the update could not go on' };
}
