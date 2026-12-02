/**
 * The folder backup destination (decisions/0344) on a temporary folder: atomic writes with private modes, listings,
 * and the refusals (relative paths, the app's own folders, STORAGE_DIR, keys that would leave the folder, a missing
 * disk).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config, SERVER_ROOT } from '../src/config.js';
import { folderDestination } from '../src/domain/backup/destinations/folder.js';

describe('folderDestination', () => {
    let root = '';
    beforeAll(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'ortho-backup-folder-')); });
    afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

    it('writes atomically with private modes, reads, lists and removes', async () => {
        const store = folderDestination({ kind: 'folder', path: root });
        const keys = ['clinic-12/objects/ab/ab01', 'clinic-12/objects/cd/cd01', 'clinic-12/snapshots/20261115T020000Z/data.ocb'];
        for (const key of keys) await store.put(key, new TextEncoder().encode(key));
        await store.put(keys[0], new TextEncoder().encode('again'));

        const file = path.join(root, 'clinic-12/objects/ab/ab01');
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
        expect(new TextDecoder().decode(await store.get(keys[0]))).toBe('again');
        expect(fs.readdirSync(path.dirname(file))).toEqual(['ab01']);

        fs.writeFileSync(`${file}.part-abc123`, 'half');
        expect(await store.list('clinic-12/')).toEqual(keys);
        expect(await store.list('clinic-12/objects/a')).toEqual([keys[0]]);
        expect(await store.list('clinic-99/')).toEqual([]);
        expect(await store.has(keys[1])).toBe(true);
        await store.remove(keys[1]);
        await store.remove(keys[1]);
        expect(await store.has(keys[1])).toBe(false);
        await expect(store.get(keys[1])).rejects.toThrow('پیدا نشد');
    });

    it('check() leaves nothing behind', async () => {
        const store = folderDestination({ kind: 'folder', path: root });
        const before = fs.readdirSync(root);
        await store.check();
        expect(fs.readdirSync(root)).toEqual(before);
    });

    it('refuses keys that would leave the folder', async () => {
        const store = folderDestination({ kind: 'folder', path: root });
        for (const key of ['../x', '/etc/x', 'a/../../x', 'a\\..\\x', 'a//b', '']) {
            await expect(store.put(key, new Uint8Array())).rejects.toThrow('مجاز نیست');
        }
        await expect(store.get('../../etc/passwd')).rejects.toThrow('مجاز نیست');
    });

    it('refuses relative paths, the app\'s folders and STORAGE_DIR', () => {
        expect(() => folderDestination({ kind: 'folder', path: 'backups' })).toThrow('کامل');
        expect(() => folderDestination({ kind: 'folder', path: path.join(SERVER_ROOT, 'backups') })).toThrow('داخل پوشه‌های خود برنامه');
        expect(() => folderDestination({ kind: 'folder', path: path.join(config.storageDir, 'b') })).toThrow('داخل پوشه‌های خود برنامه');
    });

    it('fails instead of creating the folder of a disk that is not mounted', async () => {
        const missing = path.join(root, 'not-mounted');
        await expect(folderDestination({ kind: 'folder', path: missing }).check()).rejects.toThrow('وجود ندارد');
        expect(fs.existsSync(missing)).toBe(false);
    });
});
