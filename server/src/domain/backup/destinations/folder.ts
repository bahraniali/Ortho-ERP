/**
 * The folder backup destination: a directory on this server, usually a mounted NAS or a second disk
 * (decisions/0344).
 *
 * Rules: the folder is an absolute path that already exists (an unmounted disk must fail, not fill the system disk)
 * and lies outside the app's own folders and STORAGE_DIR (an update or a cleanup there would take the backups with
 * it); every write goes to `<key>.part-<random>` first and is renamed into place, so a reader never sees half an
 * object; files are 0600 and folders 0700, because a backup holds every patient's data.
 * Never: follow a key out of the folder (`..`, absolute keys and backslashes are refused by lib/objectKeys.ts).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config as appConfig, SERVER_ROOT } from '../../../config.js';
import { assertSafeKey, assertSafePrefix, isPartialUpload, prefixFolder } from '../../../lib/objectKeys.js';
import type { BackupDestination, DestinationConfig } from './types.js';

type FolderConfig = Extract<DestinationConfig, { kind: 'folder' }>;

/**
 * The folder destination for `config`.
 * @throws Error (Persian) at once when the path is relative or inside the app's own folders or STORAGE_DIR.
 */
export function folderDestination(config: FolderConfig): BackupDestination {
    const root = usableRoot(config.path);
    const fileOf = (key: string) => {
        assertSafeKey(key);
        const file = path.join(root, ...key.split('/'));
        // Belt and braces after assertSafeKey: the joined path must still be under the root.
        if (!file.startsWith(root + path.sep)) throw new Error(`نام فایل پشتیبان «${key}» مجاز نیست.`);
        return file;
    };

    return {
        kind: 'folder',

        async put(key, body) {
            const file = fileOf(key);
            await assertRootPresent(root);
            await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
            const partial = `${file}.part-${randomBytes(6).toString('hex')}`;
            try {
                await fsp.writeFile(partial, body, { mode: 0o600, flag: 'wx' });
                await fsp.rename(partial, file);
            } catch (error) {
                await fsp.rm(partial, { force: true });
                throw new Error(`نوشتن «${key}» در پوشهٔ پشتیبان ممکن نشد (${(error as NodeJS.ErrnoException).code ?? 'خطا'}).`);
            }
        },

        async get(key) {
            try {
                return new Uint8Array(await fsp.readFile(fileOf(key)));
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`فایل پشتیبان «${key}» در پوشه پیدا نشد.`);
                throw error;
            }
        },

        async has(key) {
            try {
                return (await fsp.stat(fileOf(key))).isFile();
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
                throw error;
            }
        },

        async list(prefix) {
            assertSafePrefix(prefix);
            const start = prefixFolder(prefix);
            const keys: string[] = [];
            await walk(start ? path.join(root, ...start.split('/')) : root, start, keys);
            return keys.filter((key) => key.startsWith(prefix)).sort();
        },

        async remove(key) {
            await fsp.rm(fileOf(key), { force: true });
        },

        async check() {
            const probe = `.ortho-probe-${randomBytes(6).toString('hex')}`;
            await this.put(probe, new TextEncoder().encode('ortho-clinic backup probe'));
            await this.remove(probe);
        },
    };
}

/** The real path of the configured folder, refused when relative or inside the app's own folders. */
function usableRoot(configured: string): string {
    if (!path.isAbsolute(configured)) throw new Error('مسیر پوشهٔ پشتیبان باید کامل باشد (با / شروع شود).');
    const root = realOrResolved(configured);
    const inside = protectedFolders().find((folder) => root === folder || root.startsWith(folder + path.sep));
    if (inside) throw new Error('پوشهٔ پشتیبان نباید داخل پوشه‌های خود برنامه یا پوشهٔ فایل‌های بیماران باشد؛ یک دیسک یا پوشهٔ جدا انتخاب کنید.');
    return root;
}

/**
 * The app's folder, STORAGE_DIR and, on an installed server, the install base that holds both
 * (/srv/ortho-clinic: its old release folders are deleted by updates).
 */
function protectedFolders(): string[] {
    const appRoot = realOrResolved(path.dirname(SERVER_ROOT));
    const storage = realOrResolved(appConfig.storageDir);
    const folders = [appRoot, storage];
    const base = commonAncestor(appRoot, storage);
    // Only a real install base: '/' or a top-level folder such as /srv would forbid far too much.
    if (base.split(path.sep).filter(Boolean).length >= 2) folders.push(base);
    return folders;
}

function commonAncestor(a: string, b: string): string {
    const left = a.split(path.sep);
    const right = b.split(path.sep);
    let i = 0;
    while (i < left.length && i < right.length && left[i] === right[i]) i++;
    return left.slice(0, i).join(path.sep) || path.sep;
}

function realOrResolved(folder: string): string {
    try {
        return fs.realpathSync.native(folder);
    } catch {
        return path.resolve(folder);
    }
}

async function assertRootPresent(root: string): Promise<void> {
    const present = await fsp.stat(root).then((s) => s.isDirectory(), () => false);
    if (!present) throw new Error(`پوشهٔ پشتیبان «${root}» وجود ندارد یا در دسترس نیست؛ آیا دیسک یا NAS متصل است؟`);
}

/** Adds every complete file under `folder` to `keys` as a '/'-separated key starting with `keyPrefix`. */
async function walk(folder: string, keyPrefix: string, keys: string[]): Promise<void> {
    let entries: fs.Dirent[];
    try {
        entries = await fsp.readdir(folder, { withFileTypes: true });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
    }
    for (const entry of entries) {
        const key = keyPrefix ? `${keyPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(path.join(folder, entry.name), key, keys);
        else if (entry.isFile() && !isPartialUpload(entry.name)) keys.push(key);
    }
}
