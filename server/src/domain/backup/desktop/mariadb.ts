/**
 * The MariaDB command-line tools the desktop backup runs (decisions/0369): `mysqldump` into a gzip
 * file and `mysql` reading a gzip dump back. On Windows they are the bundled MariaDB's, in
 * MARIADB_BIN_DIR (the installer writes it); elsewhere PATH's.
 *
 * Guarantees: the password reaches the child only through its environment (MYSQL_PWD), never its
 * command line (other users can list command lines) or a file on disk; the tools run without a
 * shell, with fixed arguments. A failed tool rejects with its exit code and the end of its stderr.
 * Never: run anything but these two tools, or take a tool path from a request.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { config } from '../../../config.js';

/** Who a tool connects as: the app's own user, or root when the restore has DB_ROOT_PASSWORD. */
interface Login {
    user: string;
    password: string;
}

/** The full path of a MariaDB tool: in MARIADB_BIN_DIR when set (`.exe` on Windows), else the bare name for PATH. */
export function mariadbTool(name: 'mysqldump' | 'mysql'): string {
    const dir = config.desktopBackup.mariadbBinDir;
    return dir ? path.join(dir, process.platform === 'win32' ? `${name}.exe` : name) : name;
}

/**
 * Dump `database` into `file`, gzipped. The options are the contract's (§13.4): one consistent
 * snapshot without locking the clinic's work (`--single-transaction`), no triggers (the sync
 * triggers are made again at start), the routines kept. Returns the file's size in bytes.
 * Errors: the tool is missing or exits non-zero; the partly written file is then removed.
 */
export async function dumpDatabase(file: string, database = config.db.database): Promise<number> {
    const args = ['--single-transaction', '--skip-triggers', '--no-tablespaces', '--routines', '--default-character-set=utf8mb4', ...connectionArgs(appLogin()), database];
    const child = spawnTool('mysqldump', args);
    try {
        await bothDone(pipeline(child.stdout, zlib.createGzip(), fs.createWriteStream(file)), exitOf(child, 'mysqldump'));
    } catch (err) {
        fs.rmSync(file, { force: true });
        throw err;
    }
    return fs.statSync(file).size;
}

/**
 * Feed `prefix` and then the gzip dump `file` to the mysql client on `database`. The client runs
 * as root when DB_ROOT_PASSWORD is set, else as the app's user. Errors: the tool is missing or a
 * statement fails (the client stops at the first error).
 */
export async function loadDump(file: string, prefix: string, database: string): Promise<void> {
    const login = config.desktopBackup.rootPassword ? { user: 'root', password: config.desktopBackup.rootPassword } : appLogin();
    const child = spawnTool('mysql', [...connectionArgs(login), '--default-character-set=utf8mb4', database], login);
    async function* input() {
        yield Buffer.from(prefix);
        yield* fs.createReadStream(file).pipe(zlib.createGunzip());
    }
    await bothDone(pipeline(Readable.from(input()), child.stdin), exitOf(child, 'mysql'));
}

/**
 * Wait for the stream and the tool both, then report the tool's own error first: when mysql stops
 * at a bad statement the stream only sees a broken pipe, which would hide the reason.
 */
async function bothDone(stream: Promise<void>, exit: Promise<void>): Promise<void> {
    const [s, e] = await Promise.allSettled([stream, exit]);
    if (e.status === 'rejected') throw e.reason;
    if (s.status === 'rejected') throw s.reason;
}

function appLogin(): Login {
    return { user: config.db.user, password: config.db.password };
}

function connectionArgs(login: Login): string[] {
    return [`--host=${config.db.host}`, `--port=${config.db.port}`, `--user=${login.user}`];
}

function spawnTool(name: 'mysqldump' | 'mysql', args: string[], login: Login = appLogin()) {
    // MYSQL_PWD keeps the password out of the process list; the child's environment is readable
    // only by the same account and administrators, who can read .env anyway.
    return spawn(mariadbTool(name), args, { env: { ...process.env, MYSQL_PWD: login.password }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
}

/** Resolves when the tool exits 0; rejects with the end of its stderr otherwise, or when it cannot start. */
function exitOf(child: ReturnType<typeof spawn>, name: string): Promise<void> {
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-400);
    });
    return new Promise((resolve, reject) => {
        child.once('error', (err) => reject(new Error(`${name} could not start: ${err.message}`)));
        child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`${name} exited with ${code}: ${stderr.trim()}`))));
    });
}
