import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Where the desktop edition keeps everything (docs/desktop/contract.md §3, §13.1; decisions/0368). */
describe('desktop folders', () => {
    const saved = { ...process.env };
    afterEach(() => {
        process.env = { ...saved };
        vi.resetModules();
    });

    async function load(env: Record<string, string | undefined>) {
        vi.resetModules();
        for (const k of ['EDITION', 'DATA_DIR', 'STORAGE_DIR', 'TLS_DIR', 'LAN_TLS', 'MDNS', 'RELEASE_KEYS_FILE', 'CORE_UPDATES_KEY_FILE', 'UPDATES_DIR', 'UPDATE_REQUEST_DIR', 'UPDATE_STATUS_FILE']) delete process.env[k];
        Object.assign(process.env, { ENV_FILE: '/nonexistent/.env' }, env);
        return (await import('../src/config.js')).config;
    }

    it('puts storage, keys, certificates and the updater folders under DATA_DIR on the desktop', async () => {
        const c = await load({ EDITION: 'desktop', DATA_DIR: '/data/OrthoClinic' });
        expect(c.desktop).toEqual({ dataDir: '/data/OrthoClinic', lanTls: true, tlsDir: '/data/OrthoClinic/tls', mdns: true });
        expect(c.storageDir).toBe('/data/OrthoClinic/storage');
        expect(c.core.releaseKeysFile).toBe('/data/OrthoClinic/config/release-keys.pem');
        expect(c.core.updatesKeyFile).toBe('/data/OrthoClinic/config/core-updates-key.pem');
        expect(c.core.updatesDir).toBe('/data/OrthoClinic/updates');
        expect(c.core.updateRequestDir).toBe('/data/OrthoClinic/update-request');
        expect(c.core.updateStatusFile).toBe('/data/OrthoClinic/update-status/result.json');
    });

    it('defaults DATA_DIR to %ProgramData%\\OrthoClinic', async () => {
        const c = await load({ EDITION: 'desktop', ProgramData: '/programdata' });
        expect(c.desktop.dataDir).toBe(path.join('/programdata', 'OrthoClinic'));
    });

    it('leaves the cloud edition as it was: no LAN TLS, no mDNS, root-owned key files', async () => {
        const c = await load({});
        expect(c.desktop.lanTls).toBe(false);
        expect(c.desktop.mdns).toBe(false);
        expect(c.core.releaseKeysFile).toBe('/etc/ortho-clinic/release-keys.pem');
        expect(c.core.updatesKeyFile).toBe('/etc/ortho-core/updates-key.pem');
        expect(c.storageDir.endsWith(`${path.sep}storage`)).toBe(true);
    });

    it('lets the operator turn TLS and mDNS off on the desktop', async () => {
        const c = await load({ EDITION: 'desktop', DATA_DIR: '/d', LAN_TLS: 'off', MDNS: 'off' });
        expect(c.desktop.lanTls).toBe(false);
        expect(c.desktop.mdns).toBe(false);
    });
});
