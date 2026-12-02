import { sql } from 'kysely';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { db, transaction } from '../src/db/index.js';
import {
    clinicHosting,
    clinicMode,
    isDesktop,
    isMirror,
    isPrimary,
    isWriter,
    loadDeployment,
    publicUrl,
    saveSyncLink,
    serverId,
    setClinicHosting,
    setClinicMode,
    syncLink,
    syncSecret,
    syncsData,
} from '../src/domain/edition/edition.js';
import { forgetPresentTables, shellSyncState, syncStatus, type SyncStatusView } from '../src/domain/edition/status.js';
import { beat } from '../src/domain/system/health.js';
import { World } from './world.js';

/** Edition and clinic mode, the sync status and the shell's status JSON (decisions/0358). */
describe('edition and clinic mode', () => {
    let w: World;
    const appUrl = config.appUrl;

    beforeAll(async () => {
        w = await World.build();
    });

    /** Back to a fresh cloud server between tests. */
    afterEach(async () => {
        config.edition = 'cloud';
        await db().deleteFrom('deployment').execute();
        await db().deleteFrom('sync_link').execute();
        await loadDeployment();
    });

    /** Make this process a desktop on a database whose deployment row is new. */
    async function asDesktop() {
        config.edition = 'desktop';
        await db().deleteFrom('deployment').execute();
        await loadDeployment();
    }

    describe('configuration', () => {
        afterEach(() => {
            vi.unstubAllEnvs();
            vi.resetModules();
        });

        it('refuses an EDITION other than cloud or desktop', async () => {
            vi.stubEnv('EDITION', 'desktpo');
            vi.resetModules();
            await expect(import('../src/config.js')).rejects.toThrow(/EDITION must be cloud or desktop/);
        });

        it('listens on every interface on a desktop, on loopback in the cloud, unless HOST says otherwise', async () => {
            vi.stubEnv('HOST', undefined as unknown as string);
            vi.stubEnv('EDITION', 'desktop');
            vi.resetModules();
            expect((await import('../src/config.js')).config).toMatchObject({ edition: 'desktop', host: '0.0.0.0' });
            vi.stubEnv('EDITION', 'cloud');
            vi.resetModules();
            expect((await import('../src/config.js')).config).toMatchObject({ edition: 'cloud', host: '127.0.0.1' });
            vi.stubEnv('HOST', '10.0.0.5');
            vi.stubEnv('EDITION', 'desktop');
            vi.resetModules();
            expect((await import('../src/config.js')).config.host).toBe('10.0.0.5');
        });
    });

    it('starts a new cloud database as cloud, with a stable server id', async () => {
        expect(await loadDeployment()).toBe('cloud');
        const id = serverId();
        expect(id).toMatch(/^[0-9a-f]{32}$/);
        await loadDeployment();
        expect(serverId()).toBe(id);
        expect({ desktop: isDesktop(), writer: isWriter(), mirror: isMirror(), syncs: syncsData() }).toEqual({ desktop: false, writer: true, mirror: false, syncs: false });
    });

    it('starts a new desktop database as standalone', async () => {
        await asDesktop();
        expect(clinicMode()).toBe('standalone');
        expect({ desktop: isDesktop(), writer: isWriter(), primary: isPrimary(), syncs: syncsData() }).toEqual({ desktop: true, writer: true, primary: false, syncs: false });
    });

    it('changes the mode only to one the edition can have, audits it and keeps it across loads', async () => {
        await expect(setClinicMode('standalone')).rejects.toThrow();
        await setClinicMode('mirror');
        expect({ mirror: isMirror(), writer: isWriter(), syncs: syncsData() }).toEqual({ mirror: true, writer: false, syncs: true });
        expect(await loadDeployment()).toBe('mirror');
        const a = await db().selectFrom('audit_logs').select('data').where('action', '=', 'deployment.mode_changed').orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(JSON.stringify(a.data)).toContain('"to":"mirror"');
    });

    it('refuses to start when the stored mode belongs to the other edition', async () => {
        await setClinicMode('mirror');
        config.edition = 'desktop';
        await expect(loadDeployment()).rejects.toThrow(/mirror/);
    });

    it('changes the memory only when the transaction commits', async () => {
        await expect(
            transaction(async (tx) => {
                await setClinicMode('mirror', tx);
                expect(isMirror()).toBe(false);
                throw new Error('roll back');
            }),
        ).rejects.toThrow('roll back');
        expect(isMirror()).toBe(false);
        expect(await loadDeployment()).toBe('cloud');
        await transaction((tx) => setClinicMode('mirror', tx));
        expect(isMirror()).toBe(true);
    });

    it('seals the link secret and opens it only for the live link id', async () => {
        await saveSyncLink({ linkId: 'a'.repeat(32), state: 'live', secret: 'the-shared-secret', peerUrl: null });
        const raw = await db().selectFrom('sync_link').selectAll().executeTakeFirstOrThrow();
        expect(raw.secret_sealed).not.toContain('the-shared-secret');
        expect(raw.role).toBe('mirror');
        expect(await syncSecret('a'.repeat(32))).toBe('the-shared-secret');
        expect(await syncSecret('b'.repeat(32))).toBeNull();
        expect(JSON.stringify(await syncLink())).not.toContain('the-shared-secret');
        await saveSyncLink({ state: 'off' });
        expect(await syncSecret('a'.repeat(32))).toBeNull();
        expect((await syncLink())?.linkId).toBe('a'.repeat(32));
    });

    it("points patients' links at the mirror while the desktop is a primary", async () => {
        await asDesktop();
        await saveSyncLink({ role: 'primary', state: 'live', peerUrl: 'https://cloud.example.ir/' });
        expect(publicUrl()).toBe(appUrl);
        await setClinicMode('primary');
        expect(publicUrl()).toBe('https://cloud.example.ir');
        expect(config.appUrl).toBe('https://cloud.example.ir');
        await setClinicMode('standalone');
        expect(config.appUrl).toBe(appUrl);
    });

    it("keeps a clinic's hosting: here without a row, hold and moved with their details", async () => {
        expect(await clinicHosting(w.clinicId)).toEqual({ state: 'here', movedToUrl: null });
        await setClinicHosting(w.clinicId, 'hold', { handover_id: 'c'.repeat(32) });
        expect((await clinicHosting(w.clinicId)).state).toBe('hold');
        await setClinicHosting(w.clinicId, 'moved', { moved_to_url: 'https://clinic.example.ir' });
        expect(await clinicHosting(w.clinicId)).toEqual({ state: 'moved', movedToUrl: 'https://clinic.example.ir' });
        await expect(setClinicHosting(w.clinicId, 'hold', { clinic_id: 5 })).rejects.toThrow(/no column/);
        await setClinicHosting(w.clinicId, 'here');
        expect((await clinicHosting(w.clinicId)).state).toBe('here');
        expect((await clinicHosting(w.otherClinicId)).state).toBe('here');
    });

    describe('sync status', () => {
        afterEach(async () => {
            for (const t of ['sync_log', 'sync_state', 'sync_file_queue', 'sync_commands', 'sync_snapshot']) await sql`DROP TABLE IF EXISTS ${sql.table(t)}`.execute(db());
            forgetPresentTables();
        });

        it('is empty on a server that does not sync', async () => {
            expect(await syncStatus()).toEqual({ mode: 'cloud', link: null, changes: null, files: null, commands: null, snapshot: null });
        });

        it('leaves out the parts whose tables do not exist yet', async () => {
            await asDesktop();
            await saveSyncLink({ role: 'primary', state: 'live', peerUrl: 'https://cloud.example.ir' });
            await setClinicMode('primary');
            forgetPresentTables();
            const s = await syncStatus();
            expect(s.link).toMatchObject({ peerUrl: 'https://cloud.example.ir', state: 'live' });
            expect([s.changes, s.files, s.commands, s.snapshot]).toEqual([null, null, null, null]);
        });

        it("counts a primary's pending changes and files from the sync tables", async () => {
            await asDesktop();
            await saveSyncLink({ role: 'primary', state: 'live', peerUrl: 'https://cloud.example.ir' });
            await setClinicMode('primary');
            await createSyncTables();
            const now = new Date('2026-11-07T06:00:00Z');
            await sql`INSERT INTO sync_state (id, pushed_through, last_success_at, failures) VALUES (1, 1, ${new Date('2026-11-07T05:50:00Z')}, 2)`.execute(db());
            for (const at of ['2026-11-07T05:00:00Z', '2026-11-07T05:55:00Z', '2026-11-07T05:59:00Z']) await sql`INSERT INTO sync_log (table_name, pk, op, created_at) VALUES ('patients', '{"id":1}', 'update', ${new Date(at)})`.execute(db());
            await sql`INSERT INTO sync_file_queue (path, size, queued_at, sent_bytes) VALUES ('clinics/1/documents/${sql.raw('a'.repeat(32))}.bin', 3145728, ${now}, 1048576)`.execute(db());
            await sql`INSERT INTO sync_file_queue (path, size, queued_at, sent_at) VALUES ('clinics/1/documents/${sql.raw('b'.repeat(32))}.bin', 10, ${now}, ${now})`.execute(db());
            forgetPresentTables();
            const s = await syncStatus(now);
            expect(s.changes).toEqual({ pushedThrough: 1, appliedThrough: 0, pendingRows: 2, lastSuccessAt: '2026-11-07T05:50:00.000Z', lagSeconds: 300, failures: 2, lastError: null });
            expect(s.files).toEqual({ pending: 1, pendingBytes: 2097152, lastSentAt: now.toISOString() });
            expect(s.commands).toEqual({ pending: 0 });
            expect(s.snapshot).toBeNull();
            expect(shellSyncState(s, now)).toBe('behind');
        });

        it("reports a mirror's lag as the age of the last change it applied", async () => {
            await saveSyncLink({ role: 'mirror', state: 'live', linkId: 'd'.repeat(32) });
            await setClinicMode('mirror');
            await createSyncTables();
            await sql`INSERT INTO sync_state (id, applied_through, last_change_at) VALUES (1, 40, ${new Date('2026-11-07T05:58:00Z')})`.execute(db());
            forgetPresentTables();
            const s = await syncStatus(new Date('2026-11-07T06:00:00Z'));
            expect(s.changes).toMatchObject({ appliedThrough: 40, pendingRows: 0, lagSeconds: 120 });
            expect(shellSyncState(s)).toBe('ok');
        });
    });

    it('turns the sync view into the shell state', () => {
        const now = new Date('2026-11-07T06:00:00Z');
        const view = (link: SyncStatusView['link'], changes: Partial<NonNullable<SyncStatusView['changes']>> = {}): SyncStatusView => ({
            mode: 'primary',
            link,
            changes: { pushedThrough: 0, appliedThrough: 0, pendingRows: 0, lastSuccessAt: null, lagSeconds: 0, failures: 0, lastError: null, ...changes },
            files: null,
            commands: null,
            snapshot: null,
        });
        const live = { peerUrl: null, state: 'live' as const, pairedAt: null };
        expect(shellSyncState(view(null), now)).toBe('off');
        expect(shellSyncState(view({ ...live, state: 'pairing' }), now)).toBe('off');
        expect(shellSyncState(view({ ...live, state: 'snapshot' }), now)).toBe('snapshot');
        expect(shellSyncState(view({ ...live, state: 'paused' }), now)).toBe('paused');
        expect(shellSyncState(view(live, { failures: 5 }), now)).toBe('error');
        expect(shellSyncState(view(live, { pendingRows: 3, lagSeconds: 30 }), now)).toBe('ok');
        expect(shellSyncState(view(live, { pendingRows: 3, lagSeconds: 600, lastSuccessAt: '2026-11-07T05:59:30Z' }), now)).toBe('ok');
        expect(shellSyncState(view(live, { pendingRows: 3, lagSeconds: 600 }), now)).toBe('behind');
    });

    describe('http', () => {
        it('serves the status JSON before sign-in, with states only', async () => {
            await asDesktop();
            await beat();
            const r = await w.guest().get('/api/desktop/v1/status');
            expect(r.status).toBe(200);
            expect(r.headers['cache-control']).toBe('no-store');
            expect(r.body).toMatchObject({
                product: 'ortho-clinic',
                version: config.version,
                edition: 'desktop',
                mode: 'standalone',
                server_id: serverId(),
                database: { state: 'ok' },
                worker: { state: 'ok' },
                sync: { state: 'off', pending_rows: 0, lag_seconds: null, last_success_at: null, files_pending: 0 },
                backup: { folder_set: false },
                core: { reachable: null, cache_valid_until: null },
                tls: { ca_fingerprint: null },
            });
            expect(Object.keys(r.body).sort()).toEqual(['backup', 'core', 'database', 'edition', 'mode', 'product', 'server_id', 'server_time', 'sync', 'tls', 'version', 'worker']);
        });

        it('gives every page the deployment prop, held while the clinic is handed over', async () => {
            const owner = await w.as(w.owner);
            expect((await owner.page('/settings')).body.props.deployment).toEqual({ edition: 'cloud', mode: 'cloud', readOnly: false, lagSeconds: null, held: false });
            await setClinicHosting(w.clinicId, 'hold');
            expect((await owner.page('/settings')).body.props.deployment.held).toBe(true);
            await setClinicHosting(w.clinicId, 'here');
            await setClinicMode('mirror');
            expect((await owner.page('/settings')).body.props.deployment).toMatchObject({ mode: 'mirror', readOnly: true });
        });

        it('shows «نسخهٔ ابری» to those who manage settings', async () => {
            await asDesktop();
            const page = await (await w.as(w.owner)).page('/settings/cloud');
            expect(page.status).toBe(200);
            expect(page.body.component).toBe('Settings/Cloud');
            expect(page.body.props.status).toMatchObject({ mode: 'standalone', link: null });
            expect((await (await w.as(w.reception)).page('/settings/cloud')).status).toBe(403);
        });

        it('has no «نسخهٔ ابری» on a plain cloud server, only on a desktop or a mirror', async () => {
            const owner = await w.as(w.owner);
            expect((await owner.page('/settings/cloud')).status).toBe(404);
            await setClinicMode('mirror');
            expect((await owner.page('/settings/cloud')).body.props.status).toMatchObject({ mode: 'mirror' });
        });
    });
});

/** The sync streams' tables as docs/desktop/contract.md pins them, for the status to read. */
async function createSyncTables() {
    await sql`CREATE TABLE sync_log (seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, table_name VARCHAR(64) NOT NULL, pk LONGTEXT NOT NULL, op VARCHAR(6) NOT NULL, row_data LONGTEXT NULL, created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3))`.execute(db());
    await sql`CREATE TABLE sync_state (id TINYINT UNSIGNED NOT NULL PRIMARY KEY, pushed_through BIGINT UNSIGNED NOT NULL DEFAULT 0, applied_through BIGINT UNSIGNED NOT NULL DEFAULT 0, last_change_at DATETIME(3) NULL, last_attempt_at DATETIME(3) NULL, last_success_at DATETIME(3) NULL, next_attempt_at DATETIME(3) NULL, failures INT UNSIGNED NOT NULL DEFAULT 0, last_error VARCHAR(500) NULL)`.execute(db());
    await sql`CREATE TABLE sync_file_queue (path VARCHAR(255) CHARACTER SET ascii NOT NULL PRIMARY KEY, size BIGINT UNSIGNED NOT NULL, priority TINYINT UNSIGNED NOT NULL DEFAULT 0, queued_at DATETIME(3) NOT NULL, sent_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0, attempts INT UNSIGNED NOT NULL DEFAULT 0, next_attempt_at DATETIME(3) NULL, sent_at DATETIME(3) NULL, last_error VARCHAR(500) NULL)`.execute(db());
    await sql`CREATE TABLE sync_commands (id VARCHAR(32) NOT NULL PRIMARY KEY, clinic_id INT UNSIGNED NOT NULL, status VARCHAR(8) NOT NULL)`.execute(db());
}
