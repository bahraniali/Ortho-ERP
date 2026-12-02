import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { loadDeployment } from '../src/domain/edition/edition.js';
import { ensureLanCertificates } from '../src/domain/system/lan.js';
import { World } from './world.js';

/** «سرور مطب» and the public CA certificate (docs/desktop/contract.md §13.2, decisions/0368). */
describe('server page and CA certificate', () => {
    let w: World;
    let dir: string;
    const originalEdition = config.edition;
    beforeAll(async () => {
        w = await World.build();
        // The page names this server by its id, which the server loads at start (decisions/0358).
        await loadDeployment();
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortho-lan-page-'));
        config.desktop.tlsDir = dir;
    });
    afterAll(() => {
        config.edition = originalEdition;
        config.desktop.lanTls = false;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('serves the CA certificate without sign-in once it exists', async () => {
        expect((await w.guest().get('/api/desktop/v1/ca.crt')).status).toBe(404);
        await ensureLanCertificates();
        const res = await w.guest().get('/api/desktop/v1/ca.crt');
        expect(res.status).toBe(200);
        expect(res.text).toContain('BEGIN CERTIFICATE');
        expect(res.text).not.toContain('PRIVATE KEY');
    });

    it('does not exist on the cloud edition', async () => {
        config.edition = 'cloud';
        expect((await (await w.as(w.owner)).page('/settings/server')).status).toBe(404);
    });

    it('shows the owner the fingerprint and the connect link on the desktop', async () => {
        config.edition = 'desktop';
        config.desktop.lanTls = true;
        const res = await (await w.as(w.owner)).page('/settings/server');
        expect(res.status).toBe(200);
        expect(res.body.component).toBe('Settings/Server');
        const props = res.body.props;
        expect(props.fingerprint.short).toMatch(/^([0-9A-F]{2}:){7}[0-9A-F]{2}$/);
        expect(props.fingerprint.grouped).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
        if (props.addresses.length) expect(props.link).toMatch(/^orthoclinic:\/\/connect\?url=https%3A%2F%2F.+&fp=[0-9a-f]{64}&id=/);
    });
});
