/**
 * Command line: `node dist/cli.js <command>` (or `npm run cli -- <command>` in development).
 *   migrate        apply pending database migrations
 *   create-clinic  multi-clinic servers only (decisions/0372): add a clinic with its owner and the starter set:
 *                  create-clinic "<clinic name>" "<owner name>" <owner mobile> [--not-clinician]
 *   password       set a staff member's password (asked for on the terminal, or from PASSWORD):
 *                  password <mobile>; in Ortho Core when CORE_SIGN_IN is on (decisions/0031)
 *   login-link     print a one-time sign-in link (10 minutes) for a staff member while Ortho Core
 *                  is down (break-glass, decisions/0031): login-link <mobile>
 *   worker         run timers and booking expiry (when the web process has RUN_WORKER=false),
 *                  and the Ortho Core agent when ORTHO_CORE_AGENT_KEY is set (decisions/0030)
 *   key:generate   print a new APP_KEY
 *   key:rotate-data  make a new data key for the sealed fields, current in five minutes; APP_KEY
 *                  stays the same (decisions/0125)
 *   key:reseal     re-seal every sealed field with the current data key (after key:rotate-data)
 *   sync:triggers  recreate the change-capture triggers of every synced table on a primary (drop them
 *                  elsewhere) and print how many tables are captured (decisions/0361)
 *   sync:status    the clinic server's push to its cloud mirror: mode, checkpoint, pending changes, lag and
 *                  the last error (decisions/0362); the worker command also runs the sync loop
 *   mirror:pair-code  on a new, empty cloud mirror (EDITION=cloud): make it a mirror and print the one-time
 *                  code (24 hours) the clinic's owner types in «نسخهٔ ابری» on the clinic server (decisions/0366)
 *   clinic:handover-code  multi-clinic servers only (decisions/0372): the one-time code that moves a clinic to
 *                  its own clinic server (decisions/0367):
 *                  clinic:handover-code <clinicId> [--mirror-url URL --mirror-code CODE]; --cancel puts a
 *                  held clinic back
 *   desktop-backup:now     back up now into the chosen folder (desktop, decisions/0369): desktop-backup:now [--reason manual|update];
 *                  exit code 1 when it failed (the Windows updater stops there)
 *   desktop-backup:list    the dumps in the backup folder, newest first
 *   desktop-backup:restore replace the database with a dump: desktop-backup:restore <dump> [--dry-run] [--yes];
 *                  without --yes it asks for the database's name; stop OrthoClinicServer first
 *   drill-check    check a restored backup in a scratch database (restore drill, decisions/0028):
 *                  drill-check <database>; exit code 1 when it is not usable
 *   lan:cert       desktop edition: make or renew the LAN certificates and print the CA
 *                  fingerprint and the certificate's path (decisions/0368)
 *   backup:decrypt open a clinic's encrypted backup copied off its destination into a plain folder
 *                  (decisions/0342, docs/backup-format.md): backup:decrypt <folder> --out <folder>
 *                  [--snapshot <name>] [--key-file <file> | --key <text>]; the key may also come from BACKUP_KEY;
 *                  without one, the snapshot's recovery copy is opened with this server's APP_KEY
 *   backup:restore restore a clinic's FULL encrypted snapshot (decisions/0346, docs/operations/backup.md):
 *                  backup:restore <folder | dest:<ref>> --clinic <id> (--into-database <name> | --replace --confirm)
 *                  [--snapshot <name>] [--key-file <file> | --key <text>]; --into-database loads it into an existing
 *                  empty scratch database and compares it; --replace takes a fresh backup, then replaces the clinic's
 *                  rows in one transaction; a filtered snapshot is refused; exit code 1 when anything does not match
 */
import crypto from 'node:crypto';
import { closeDb, db } from './db/index.js';
import { migrate } from './db/migrator.js';

const commands: Record<string, (args: string[]) => Promise<void>> = {
    async migrate() {
        const { dropCaptureBeforeMigrations } = await import('./domain/sync/capture.js');
        await dropCaptureBeforeMigrations();
        const applied = await migrate(db(), console.log);
        if (!applied.length) console.log('Nothing to migrate.');
        await syncTriggers();
        await loadKeys();
        // A mirror gets sealed rows from its clinic server; writing them here would be refused (decisions/0364).
        const { isWriter } = await import('./domain/edition/edition.js');
        if (!isWriter()) return;
        const { sealLegacyPatients } = await import('./domain/patients/patients.js');
        const sealed = await sealLegacyPatients();
        if (sealed) console.log(`Encrypted ${sealed} patient records.`);
    },
    async password(args) {
        const { normalizeMobile } = await import('./lib/text.js');
        const { passwordField, setPassword } = await import('./domain/identity/passwords.js');
        const { coreSignInEnabled, refreshCoreSignInLock } = await import('./domain/identity/coreSignIn.js');
        await refreshCoreSignInLock();
        const mobile = normalizeMobile(args[0] ?? '');
        const user = mobile ? await db().selectFrom('users').select(['id', 'name']).where('mobile', '=', mobile).executeTakeFirst() : undefined;
        if (!user) throw new Error('No account with this mobile.');
        const plain = process.env.PASSWORD ?? (await ask(`New password for ${user.name}: `));
        const p = passwordField.safeParse(plain);
        if (!p.success) throw new Error(p.error.issues[0].message);
        if (coreSignInEnabled()) {
            // Only Core holds passwords once sign-in goes through it; Core may refuse for a person
            // who also uses another Ortho app (they set it themselves, spec §4-6).
            const { setPasswordInCore } = await import('./domain/identity/coreAccounts.js');
            const r = await setPasswordInCore(user.id, p.data, { ref: 'cli', name: 'ortho-clinic-cli' });
            if (r === 'core_down') throw new Error('Ortho Core did not answer; nothing was changed.');
            console.log(`Password set in Ortho Core for user #${user.id}.`);
            return;
        }
        await setPassword(user.id, p.data, db(), null);
        console.log(`Password set for user #${user.id}.`);
    },
    async 'sync:triggers'() {
        const tables = await syncTriggers();
        console.log(tables ? `Capture triggers made for ${tables} tables.` : 'Not a primary: no capture triggers.');
    },
    async 'mirror:pair-code'() {
        const { loadDeployment } = await import('./domain/edition/edition.js');
        const { makePairingCode } = await import('./domain/sync/pairing.js');
        await loadDeployment();
        const { code, expiresAt } = await makePairingCode();
        console.log(`Pairing code for the clinic server (valid until ${expiresAt.toISOString()}, single use):`);
        console.log(code);
    },
    async 'login-link'(args) {
        const { createLoginLink } = await import('./domain/identity/loginLinks.js');
        const link = await createLoginLink(args[0] ?? '');
        console.log(`One-time sign-in link for user #${link.userId}, valid until ${link.expiresAt.toISOString()}:`);
        console.log(link.url);
    },
    async worker() {
        const { startWorker } = await import('./domain/system/worker.js');
        const { config } = await import('./config.js');
        const { loadCachedCoreSettings } = await import('./domain/system/coreSettings.js');
        const { startCoreAgent } = await import('./domain/system/coreAgent.js');
        // The worker's process also runs the Ortho Core agent (decisions/0030): one per server.
        const appliedSettingsVersion = config.core.agentKey ? await loadCachedCoreSettings() : null;
        const { startDataKeys } = await import('./domain/system/dataKeys.js');
        const stopDataKeys = await startDataKeys();
        // The worker's steps depend on the clinic mode (a mirror runs almost none, decisions/0358).
        const { loadDeployment, startDeploymentRefresh } = await import('./domain/edition/edition.js');
        await loadDeployment();
        const stopDeploymentRefresh = startDeploymentRefresh();
        const stopWorker = startWorker();
        const { startSyncLoop } = await import('./domain/sync/loop.js');
        const stopSync = startSyncLoop();
        const agent = startCoreAgent({ appliedSettingsVersion });
        let keepAlive: NodeJS.Timeout | undefined;
        await new Promise<void>((resolve) => {
            process.on('SIGTERM', resolve);
            process.on('SIGINT', resolve);
            process.on('SIGBREAK', resolve); // Windows (decisions/0368)
            keepAlive = setInterval(() => {}, 1 << 30);
        });
        clearInterval(keepAlive);
        stopSync();
        // The tick in flight finishes first, so no send is cut between its claim and its result (review 2026-11-15).
        await stopWorker();
        stopDataKeys();
        stopDeploymentRefresh();
        await agent?.stop();
    },
    async 'sync:status'() {
        const { clinicMode, loadDeployment, syncLink } = await import('./domain/edition/edition.js');
        const { changesStatus } = await import('./domain/sync/state.js');
        await loadDeployment();
        const link = await syncLink();
        const status = { mode: clinicMode(), link: link && { peerUrl: link.peerUrl, state: link.state, pairedAt: link.pairedAt }, changes: await changesStatus() };
        console.log(JSON.stringify(status, null, 2));
    },
    async 'desktop-backup:now'(args) {
        const { runBackup } = await import('./domain/backup/desktop/backup.js');
        const reason = args.includes('--reason') && args[args.indexOf('--reason') + 1] === 'update' ? 'update' : 'manual';
        const run = await runBackup(reason);
        if (run.status !== 'ok') {
            console.error(`Backup #${run.id} failed: ${run.error}`);
            process.exitCode = 1;
            return;
        }
        console.log(`Backup #${run.id}: ${run.dumpFile} (${run.dumpBytes} bytes), ${run.filesCopied} new files copied.`);
        // The updater reads the dump's path from the last line to restore it if the update fails (contract §13.3).
        console.log(run.dumpFile);
    },
    async 'desktop-backup:list'() {
        const { listDumps } = await import('./domain/backup/desktop/backup.js');
        const dumps = await listDumps();
        if (!dumps.length) console.log('No backups in the backup folder.');
        for (const d of dumps) console.log(`${d.mtime.toISOString()}  ${String(d.bytes).padStart(12)}  ${d.file}`);
    },
    async 'desktop-backup:restore'(args) {
        const { inspectDump, restoreDump } = await import('./domain/backup/desktop/restore.js');
        const { config } = await import('./config.js');
        const file = args.find((a) => !a.startsWith('--'));
        if (!file) throw new Error('Usage: desktop-backup:restore <dump> [--dry-run] [--yes]');
        const report = await inspectDump(file);
        console.log(`Dump: ${report.file} (${report.bytes} bytes), ${report.tables} tables, newest migration ${report.lastMigration ?? 'none'}, ${report.complete ? 'complete' : 'NOT complete'}.`);
        console.log(`Target: database ${report.target.database}, ${report.target.tables} tables now; every one is replaced.`);
        if (args.includes('--dry-run')) return;
        if (!report.complete) throw new Error('The dump is not complete; nothing was changed.');
        if (!args.includes('--yes')) {
            const answer = await askVisible(`Stop OrthoClinicServer first. Type the database name (${config.db.database}) to restore: `);
            if (answer.trim() !== config.db.database) throw new Error('Not confirmed; nothing was changed.');
        }
        await restoreDump(file);
        console.log('Restored. Start OrthoClinicServer again; it makes the sync triggers and loads the data keys at start.');
    },
    async 'drill-check'(args) {
        const { checkRestoredDatabase } = await import('./domain/system/drill.js');
        if (!args[0]) throw new Error('Usage: drill-check <database>');
        const r = await checkRestoredDatabase(args[0]);
        console.log(JSON.stringify(r, null, 2));
        if (!r.ok) process.exitCode = 1;
    },
    async 'lan:cert'() {
        const { ensureLanCertificates, groupFingerprint } = await import('./domain/system/lan.js');
        const c = await ensureLanCertificates();
        console.log(`CA fingerprint (SHA-256): ${groupFingerprint(c.caFingerprint)}`);
        console.log(`Server certificate: ${c.certFile}${c.serverIssued ? ' (new)' : ''}`);
    },
    async 'backup:decrypt'(args) {
        const { decryptFolder } = await import('./domain/backup/reader.js');
        const opt = (name: string) => {
            const i = args.indexOf(name);
            return i >= 0 ? args[i + 1] : undefined;
        };
        const dir = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
        const out = opt('--out');
        if (!dir || !out) throw new Error('Usage: backup:decrypt <folder> --out <folder> [--snapshot <name>] [--key-file <file> | --key <text>]');
        const keyFile = opt('--key-file');
        const fs = await import('node:fs/promises');
        const keyText = keyFile ? (await fs.readFile(keyFile, 'utf8')).trim() : (opt('--key') ?? process.env.BACKUP_KEY);
        const r = await decryptFolder(dir, { out, keyText, snapshot: opt('--snapshot') });
        console.log(`Snapshot ${r.snapshot}: ${r.files} files written to ${out}.`);
        for (const f of r.failed) console.error(`Not written: ${f}`);
        if (r.failed.length) process.exitCode = 1;
    },
    async 'backup:restore'(args) {
        const { restoreClinic, restoreSource } = await import('./domain/backup/restore.js');
        const opt = (name: string) => {
            const i = args.indexOf(name);
            return i >= 0 ? args[i + 1] : undefined;
        };
        const usage = 'Usage: backup:restore <folder | dest:<ref>> --clinic <id> (--into-database <name> | --replace --confirm) [--snapshot <name>] [--key-file <file> | --key <text>]';
        const from = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
        const clinicId = Number(opt('--clinic'));
        const database = opt('--into-database');
        const replace = args.includes('--replace');
        if (!from || !Number.isInteger(clinicId) || clinicId <= 0 || (!database && !replace) || (database && replace)) throw new Error(usage);
        // Replacing live data is never the default: both words must be typed (owner's go 2026-11-15, decisions/0346).
        if (replace && !args.includes('--confirm')) throw new Error('--replace replaces the clinic\'s live data; add --confirm to do it (a fresh backup is taken first).');
        const keyFile = opt('--key-file');
        const fs = await import('node:fs/promises');
        const keyText = keyFile ? (await fs.readFile(keyFile, 'utf8')).trim() : (opt('--key') ?? process.env.BACKUP_KEY);
        const source = await restoreSource(from, clinicId);
        const r = await restoreClinic(source, clinicId, database ? { kind: 'database', database } : { kind: 'replace' }, { snapshot: opt('--snapshot'), keyText });
        console.log(`Snapshot ${r.snapshot} restored into ${r.database}: ${r.tables} tables, ${r.rows} rows; files checked ${r.files.checked}, put back ${r.files.restored}.`);
        if (r.backupRunId) console.log(`The clinic's data as it was is in backup run #${r.backupRunId}.`);
        for (const p of r.problems) console.error(`Problem: ${p}`);
        if (r.problems.length) process.exitCode = 1;
    },
    async 'key:generate'() {
        console.log(crypto.randomBytes(32).toString('base64'));
    },
    async 'key:rotate-data'() {
        const { rotateDataKey } = await import('./domain/system/dataKeys.js');
        const k = await rotateDataKey();
        console.log(`Data key ${k.id} made; new values are sealed with it from ${k.activeFrom.toISOString()}.`);
        console.log('After that time run key:reseal to move older values to it. APP_KEY has not changed.');
    },
    async 'key:reseal'() {
        const { resealData } = await import('./domain/system/dataKeys.js');
        const r = await resealData();
        for (const [column, n] of Object.entries(r.byColumn)) console.log(`${column}: ${n}`);
        console.log(`Re-sealed ${r.resealed} values with data key ${r.key}; ${r.skipped} could not be opened and were left as they were.`);
    },
};

/** Commands that run before the data keys table exists, or need no database. */
const WITHOUT_KEYS = new Set(['migrate', 'key:generate']);

/** Load the data keys once, so a one-shot command reads and seals like the web server (decisions/0125). */
async function loadKeys(): Promise<void> {
    const { loadDataKeys } = await import('./domain/system/dataKeys.js');
    await loadDataKeys();
}

/**
 * Make the change-capture triggers match the clinic mode after migrations (decisions/0361): made on a primary,
 * dropped elsewhere. Returns the number of tables captured (0 when not primary).
 */
async function syncTriggers(): Promise<number> {
    const { loadDeployment } = await import('./domain/edition/edition.js');
    const { matchCaptureToMode } = await import('./domain/sync/capture.js');
    await loadDeployment();
    return (await matchCaptureToMode()).tables;
}

/** Read a line from the terminal without echoing it. */
async function ask(prompt: string): Promise<string> {
    const { createInterface } = await import('node:readline');
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let shown = false;
    out._writeToOutput = (s: string) => {
        if (!shown) out.output.write(s);
        shown = true;
    };
    return new Promise((resolve) => rl.question(prompt, (a) => (rl.close(), process.stdout.write('\n'), resolve(a))));
}

/** Read a line from the terminal, shown as typed (a confirmation, not a secret). */
async function askVisible(prompt: string): Promise<string> {
    const { createInterface } = await import('node:readline');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => rl.question(prompt, (a) => (rl.close(), resolve(a))));
}

const name = process.argv[2] ?? '';
// The multi-clinic package's commands exist only where it is in the build and this is no desktop server (decisions/0372).
const { multiClinic } = await import('./multiClinic/index.js');
const { multiClinicOn } = await import('./multiClinic/on.js');
const allCommands = multiClinicOn() ? { ...commands, ...multiClinic.commands } : commands;
const cmd = allCommands[name];
if (!cmd) {
    console.error(`Usage: cli <${Object.keys(allCommands).join('|')}>`);
    process.exit(2);
}
try {
    if (!WITHOUT_KEYS.has(name) && name !== 'worker') await loadKeys();
    await cmd(process.argv.slice(3));
} catch (e) {
    const { ValidationError } = await import('./lib/errors.js');
    console.error(e instanceof ValidationError ? JSON.stringify(e.errors) : e instanceof Error ? e.message : e);
    process.exitCode = 1;
} finally {
    await closeDb();
}
