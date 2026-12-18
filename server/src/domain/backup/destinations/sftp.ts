/**
 * The SFTP backup destination: a NAS in the clinic or another server reached over SSH, through the `ssh2` package
 * (decisions/0344: MIT, pure JavaScript, the library most Node SSH tools build on).
 *
 * Rules: every object lives under the configured `path` on the remote side, whose folders are made as needed (0700);
 * a write goes to `<key>.part-<random>` (0600) and is renamed into place, so a reader never sees half an object; one
 * SSH connection is kept while objects are moving and closed after a short idle time; every error is in Persian.
 * The server's host key (decisions/0346, the fix 0344 left open): with `hostKeySha256` set, a server presenting another
 * key is refused before any password or key is sent; without it, the key seen is handed to `onHostKey` once signed in,
 * so the caller pins it (trust on first use, settings.ts).
 * Never: put the password or the private key in an error or a log; follow a key out of `path`
 * (lib/objectKeys.ts refuses `..`, absolute keys and backslashes); sign in to a server whose key differs from the pin.
 */
import { createHash, randomBytes } from 'node:crypto';
import { posix } from 'node:path';
import ssh2 from 'ssh2';
import type { ConnectConfig, SFTPWrapper, Stats } from 'ssh2';
import { assertSafeKey, assertSafePrefix, isPartialUpload, prefixFolder } from '../../../lib/objectKeys.js';
import { publicAddressOf } from '../../../lib/publicAddress.js';
import { type BackupDestination, type DestinationConfig, type NetworkPolicy, PUBLIC_ONLY } from './types.js';

type SftpConfig = Extract<DestinationConfig, { kind: 'sftp' }>;

const CONNECT_TIMEOUT_MS = 20_000;
/** A backup run puts many objects one after another; a fresh SSH handshake for each would be most of the time. */
const IDLE_CLOSE_MS = 15_000;
/** SFTP status codes (draft-ietf-secsh-filexfer-02 §7). */
const NO_SUCH_FILE = 2;
const PERMISSION_DENIED = 3;

interface Session {
    sftp: SFTPWrapper;
    end(): void;
    /** Remote folders known to exist on this connection, so a run does not stat them for every object. */
    folders: Set<string>;
}

/** What the SFTP destination tells its caller. */
export interface SftpHooks {
    /** The server's host key fingerprint (base64 SHA-256), after a sign-in to a server that had no pin. */
    onHostKey?: (fingerprint: string) => void;
}

/**
 * A host key fingerprint as people paste it (`SHA256:abc…=` or `abc…`), as the base64 SHA-256 without prefix or
 * padding; null when it is not one (43 base64 characters).
 */
export function normalizeFingerprint(text: string): string | null {
    const v = text.trim().replace(/^SHA256:/i, '').replace(/=+$/, '');
    return /^[A-Za-z0-9+/]{43}$/.test(v) ? v : null;
}

/** The fingerprint of a host key in SSH wire form, as `ssh-keygen -lf` prints it (without `SHA256:`). */
export const fingerprintOf = (key: Buffer) => createHash('sha256').update(key).digest('base64').replace(/=+$/, '');

/**
 * The SFTP destination for `config`.
 * @throws Error (Persian) at once when the host, user, credentials, path or pinned fingerprint are malformed.
 */
export function sftpDestination(config: SftpConfig, hooks: SftpHooks = {}, network: NetworkPolicy = PUBLIC_ONLY): BackupDestination {
    validate(config);
    const root = config.path.replace(/\/+$/, '') || '/';
    const connection = connectionKeeper(config, hooks, network);
    const remoteOf = (key: string) => {
        assertSafeKey(key);
        return posix.join(root, key);
    };

    return {
        kind: 'sftp',

        put: (key, body) => connection.use(async (session) => {
            const file = remoteOf(key);
            await makeFolders(session, posix.dirname(file));
            const partial = `${file}.part-${randomBytes(6).toString('hex')}`;
            try {
                await call<void>((cb) => session.sftp.writeFile(partial, Buffer.from(body.buffer, body.byteOffset, body.byteLength), { mode: 0o600 }, cb));
                await renameOver(session.sftp, partial, file);
            } catch (error) {
                await call<void>((cb) => session.sftp.unlink(partial, cb)).catch(() => undefined);
                throw remoteError(error, key);
            }
        }),

        get: (key) => connection.use(async (session) => {
            try {
                return new Uint8Array(await call<Buffer>((cb) => session.sftp.readFile(remoteOf(key), cb)));
            } catch (error) {
                throw remoteError(error, key);
            }
        }),

        has: (key) => connection.use(async (session) => {
            const stats = await statOrNull(session.sftp, remoteOf(key));
            return stats?.isFile() ?? false;
        }),

        list: (prefix) => connection.use(async (session) => {
            assertSafePrefix(prefix);
            const start = prefixFolder(prefix);
            const keys: string[] = [];
            await walk(session.sftp, start ? posix.join(root, start) : root, start, keys);
            return keys.filter((key) => key.startsWith(prefix)).sort();
        }),

        remove: (key) => connection.use(async (session) => {
            try {
                await call<void>((cb) => session.sftp.unlink(remoteOf(key), cb));
            } catch (error) {
                if (statusOf(error) !== NO_SUCH_FILE) throw remoteError(error, key);
            }
        }),

        async check() {
            const probe = `.ortho-probe-${randomBytes(6).toString('hex')}`;
            try {
                await this.put(probe, new TextEncoder().encode('ortho-clinic backup probe'));
                await this.remove(probe);
            } catch (error) {
                throw new Error(`نوشتن روی سرور SFTP ممکن نشد: ${(error as Error).message}`);
            }
        },
    };
}

/** One shared SSH connection, opened on first use and closed after IDLE_CLOSE_MS without work or when it drops. */
function connectionKeeper(config: SftpConfig, hooks: SftpHooks, network: NetworkPolicy) {
    let session: Promise<Session> | null = null;
    let busy = 0;
    let idleTimer: NodeJS.Timeout | undefined;

    const close = () => {
        const closing = session;
        session = null;
        void closing?.then((s) => s.end(), () => undefined);
    };

    return {
        async use<T>(work: (session: Session) => Promise<T>): Promise<T> {
            clearTimeout(idleTimer);
            busy++;
            try {
                if (!session) {
                    const opening: Promise<Session> = openSession(config, hooks, network, () => {
                        if (session === opening) session = null;
                    });
                    session = opening;
                }
                const opened = session;
                return await work(await opened.catch((error) => {
                    if (session === opened) session = null;
                    throw error;
                }));
            } finally {
                busy--;
                if (busy === 0) {
                    idleTimer = setTimeout(close, IDLE_CLOSE_MS);
                    idleTimer.unref(); // an idle backup connection must never keep the process alive
                }
            }
        },
    };
}

async function openSession(config: SftpConfig, hooks: SftpHooks, network: NetworkPolicy, onClosed: () => void): Promise<Session> {
    // Connect to the very address that was checked, so a name cannot resolve elsewhere between check and connect.
    const host = network.privateAllowed ? config.host : await publicAddressOf(config.host, network.resolve);
    return new Promise((resolve, reject) => {
        const client = new ssh2.Client();
        let ready = false;
        const pinned = config.hostKeySha256 ? normalizeFingerprint(config.hostKeySha256) : null;
        let seen: string | null = null;
        client.on('ready', () => {
            ready = true;
            if (!pinned && seen) hooks.onHostKey?.(seen);
            // Each object is several small SFTP requests in a row; Nagle's delay would add tens of ms to each.
            client.setNoDelay(true);
            client.sftp((error, sftp) => {
                if (error) {
                    client.end();
                    reject(new Error('سرور SFTP اجازهٔ انتقال فایل (زیرسیستم sftp) را نمی‌دهد.'));
                    return;
                }
                resolve({ sftp, end: () => client.end(), folders: new Set() });
            });
        });
        client.on('error', (error) => {
            if (!ready) reject(pinned && seen && seen !== pinned ? hostKeyError(config, pinned, seen) : connectError(config, error));
            onClosed();
        });
        client.on('close', onClosed);
        const options: ConnectConfig = {
            host,
            port: config.port ?? 22,
            username: config.username,
            readyTimeout: CONNECT_TIMEOUT_MS,
            keepaliveInterval: 10_000,
            // Checked before authentication, so a server with another key never receives the password.
            hostVerifier: (key: Buffer) => {
                seen = fingerprintOf(key);
                return !pinned || seen === pinned;
            },
        };
        if (config.privateKey) options.privateKey = config.privateKey;
        if (config.password) options.password = config.password;
        try {
            client.connect(options);
        } catch {
            // ssh2 throws synchronously on a private key it cannot parse; its message may quote the key
            reject(new Error('کلید خصوصی SSH قابل خواندن نیست (کلید بدون گذرواژه در قالب OpenSSH یا PEM لازم است).'));
        }
    });
}

/** Renames over an existing object: OpenSSH's posix-rename when the server has it, otherwise remove then rename. */
async function renameOver(sftp: SFTPWrapper, from: string, to: string): Promise<void> {
    try {
        await call<void>((cb) => sftp.ext_openssh_rename(from, to, cb));
        return;
    } catch (error) {
        if (!/does not support/.test((error as Error).message)) throw error;
    }
    // Plain SFTP v3 refuses to rename onto an existing file. The short gap is acceptable: objects are written once
    // under content-derived names, so an overwrite only repeats identical bytes.
    await call<void>((cb) => sftp.unlink(to, cb)).catch((error) => {
        if (statusOf(error) !== NO_SUCH_FILE) throw error;
    });
    await call<void>((cb) => sftp.rename(from, to, cb));
}

async function makeFolders(session: Session, folder: string): Promise<void> {
    if (session.folders.has(folder) || folder === '/' || folder === '.') return;
    const stats = await statOrNull(session.sftp, folder);
    if (!stats) {
        await makeFolders(session, posix.dirname(folder));
        await call<void>((cb) => session.sftp.mkdir(folder, { mode: 0o700 }, cb)).catch(async (error) => {
            // Another run may have made it in the meantime.
            if (!(await statOrNull(session.sftp, folder))?.isDirectory()) throw error;
        });
    } else if (!stats.isDirectory()) {
        throw new Error(`«${folder}» روی سرور SFTP پوشه نیست.`);
    }
    session.folders.add(folder);
}

async function statOrNull(sftp: SFTPWrapper, file: string): Promise<Stats | null> {
    try {
        return await call<Stats>((cb) => sftp.stat(file, cb));
    } catch (error) {
        if (statusOf(error) === NO_SUCH_FILE) return null;
        throw error;
    }
}

/** Adds every complete file under `folder` to `keys` as a '/'-separated key starting with `keyPrefix`. */
async function walk(sftp: SFTPWrapper, folder: string, keyPrefix: string, keys: string[]): Promise<void> {
    let entries: Awaited<ReturnType<typeof readFolder>>;
    try {
        entries = await readFolder(sftp, folder);
    } catch (error) {
        if (statusOf(error) === NO_SUCH_FILE) return;
        throw remoteError(error, keyPrefix);
    }
    for (const entry of entries) {
        if (entry.filename === '.' || entry.filename === '..') continue;
        const key = keyPrefix ? `${keyPrefix}/${entry.filename}` : entry.filename;
        if (entry.attrs.isDirectory()) await walk(sftp, posix.join(folder, entry.filename), key, keys);
        else if (entry.attrs.isFile() && !isPartialUpload(entry.filename)) keys.push(key);
    }
}

function readFolder(sftp: SFTPWrapper, folder: string) {
    return call<Array<{ filename: string; attrs: Stats }>>((cb) => sftp.readdir(folder, cb));
}

function call<T>(start: (cb: (error: Error | null | undefined, value: T) => void) => void): Promise<T> {
    return new Promise((resolve, reject) => {
        try {
            start((error, value) => (error ? reject(error) : resolve(value)));
        } catch (error) {
            reject(error);
        }
    });
}

function statusOf(error: unknown): number | undefined {
    const code = (error as { code?: unknown })?.code;
    return typeof code === 'number' ? code : undefined;
}

function remoteError(error: unknown, key: string): Error {
    const status = statusOf(error);
    if (status === NO_SUCH_FILE) return new Error(`فایل پشتیبان «${key}» روی سرور SFTP پیدا نشد.`);
    if (status === PERMISSION_DENIED) return new Error(`کاربر SFTP اجازهٔ نوشتن یا خواندن «${key}» را ندارد؛ دسترسی پوشه را بررسی کنید.`);
    if (/[؀-ۿ]/.test((error as Error)?.message ?? '')) return error as Error;
    return new Error(`کار با «${key}» روی سرور SFTP ممکن نشد.`);
}

function hostKeyError(config: SftpConfig, pinned: string, seen: string): Error {
    return new Error(`کلید سرور SFTP (${config.host}:${config.port ?? 22}) با کلید ثبت‌شده یکی نیست (ثبت‌شده SHA256:${pinned}، دیده‌شده SHA256:${seen}). اگر کلید سرور را عمداً عوض کرده‌اید، اثر انگشت تازه را در تنظیمات این محل بنویسید؛ وگرنه ممکن است کسی میان راه باشد.`);
}

function connectError(config: SftpConfig, error: Error & { level?: string; code?: string }): Error {
    const where = `${config.host}:${config.port ?? 22}`;
    if (error.level === 'client-authentication') {
        return new Error(`ورود به سرور SFTP (${where}) ممکن نشد؛ نام کاربری، گذرواژه یا کلید را بررسی کنید.`);
    }
    if (error.level === 'client-timeout') return new Error(`سرور SFTP (${where}) در زمان مقرر پاسخ نداد.`);
    return new Error(`اتصال به سرور SFTP (${where}) برقرار نشد؛ نشانی، درگاه و دسترسی شبکه را بررسی کنید.`);
}

function validate(config: SftpConfig): void {
    if (!config.host.trim()) throw new Error('نشانی سرور SFTP را وارد کنید.');
    if (config.port !== undefined && !(Number.isInteger(config.port) && config.port > 0 && config.port < 65536)) {
        throw new Error('درگاه سرور SFTP معتبر نیست.');
    }
    if (!config.username.trim()) throw new Error('نام کاربری SFTP را وارد کنید.');
    if (!config.password && !config.privateKey) throw new Error('برای SFTP گذرواژه یا کلید خصوصی لازم است.');
    if (!config.path.trim()) throw new Error('مسیر پوشهٔ پشتیبان روی سرور SFTP را وارد کنید.');
    if (config.hostKeySha256 && !normalizeFingerprint(config.hostKeySha256)) throw new Error('اثر انگشت کلید سرور SFTP درست نیست (مثل SHA256:… که ssh-keygen -lf نشان می‌دهد).');
    if (/[\u0000-\u001f\\]/.test(config.path) || config.path.split('/').includes('..')) {
        throw new Error('مسیر پوشهٔ پشتیبان روی سرور SFTP مجاز نیست.');
    }
}
