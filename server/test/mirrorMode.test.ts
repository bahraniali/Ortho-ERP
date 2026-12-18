import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { db, sql } from '../src/db/index.js';
import { MIRROR_BANNER, MirrorWriteRefused, asReplication } from '../src/db/mirrorWrites.js';
import { audit } from '../src/domain/audit/audit.js';
import { setClinicMode } from '../src/domain/edition/edition.js';
import { enqueueCommand } from '../src/domain/sync/commands.js';
import { applyAuditEvent, MIRROR_WRITE_ALLOW } from '../src/domain/sync/mirror.js';
import { tick } from '../src/domain/system/worker.js';
import type { Request, Response } from 'express';
import { mirrorWriteAllowed, refuseOnMirror } from '../src/http/mirrorGuard.js';
import { assetVersion } from '../src/http/inertia.js';
import { runWithContext } from '../src/lib/context.js';
import { World, xsrf } from './world.js';

// The commands stream owns the queue; here only what mirror mode hands it matters.
vi.mock('../src/domain/sync/commands.js', async (original) => ({
    ...(await original<typeof import('../src/domain/sync/commands.js')>()),
    enqueueCommand: vi.fn(async () => ({ id: 'c1', created: true })),
}));
const enqueued = vi.mocked(enqueueCommand);

let w: World;
beforeAll(async () => {
    w = await World.build();
});
afterEach(async () => {
    await setClinicMode('cloud');
    enqueued.mockClear();
});

describe('the database plugin', () => {
    it('refuses builder writes to captured tables on a mirror, in every form', async () => {
        await setClinicMode('mirror');
        await expect(db().insertInto('audit_logs').values({ action: 'x' }).execute()).rejects.toBeInstanceOf(MirrorWriteRefused);
        await expect(db().updateTable('patients').set({ first_name: 'x' }).where('id', '=', 0).execute()).rejects.toBeInstanceOf(MirrorWriteRefused);
        await expect(db().deleteFrom('patients as p').where('p.id', '=', 0).execute()).rejects.toBeInstanceOf(MirrorWriteRefused);
        await expect(db().replaceInto('audit_logs').values({ action: 'x' }).execute()).rejects.toBeInstanceOf(MirrorWriteRefused);
        await expect(db().transaction().execute((tx) => tx.updateTable('users').set({ name: 'x' }).where('id', '=', 0).execute())).rejects.toBeInstanceOf(MirrorWriteRefused);
    });

    it('lets mirror-local tables, reads, raw SQL and replication through', async () => {
        await setClinicMode('mirror');
        await db().insertInto('system_heartbeats').values({ name: 'probe', beat_at: new Date() }).onDuplicateKeyUpdate({ beat_at: new Date() }).execute();
        // A write to a local table whose WHERE reads a captured one only reads it.
        await db().deleteFrom('system_heartbeats').where('name', 'in', db().selectFrom('users').select('name').where('id', '=', 0)).execute();
        expect(await db().selectFrom('patients').select('id').execute()).toEqual([]);
        await sql`UPDATE users SET name = name WHERE id = 0`.execute(db());
        await asReplication(() => db().updateTable('users').set({ name: 'x' }).where('id', '=', 0).execute());
    });

    it('lets everything through on a writer', async () => {
        await db().updateTable('users').set({ name: sql`name` }).where('id', '=', 0).execute();
    });
});

describe('the HTTP guard', () => {
    it('allows sign-in, sign-out and the sync API by name or prefix, nothing else', () => {
        expect(MIRROR_WRITE_ALLOW.routeNames.has('login.password')).toBe(true);
        expect(mirrorWriteAllowed('/login/password')).toBe(true);
        expect(mirrorWriteAllowed('/portal/login/code')).toBe(false);
        expect(mirrorWriteAllowed('/logout')).toBe(true);
        expect(mirrorWriteAllowed('/api/sync/v1/changes')).toBe(true);
        expect(mirrorWriteAllowed('/patients')).toBe(false);
        expect(mirrorWriteAllowed('/login/password/extra')).toBe(false);
    });

    it("lets the commands stream's entry points through", () => {
        // The web portal is closed (decisions/0391): its former writes are no entry point any more.
        expect(mirrorWriteAllowed('/portal/appointments')).toBe(false);
        expect(mirrorWriteAllowed('/portal/appointments/7/pay/online')).toBe(false);
        expect(mirrorWriteAllowed('/appointments')).toBe(false);
    });

    it('answers a refusal without a session (hooks, signed APIs) as JSON 423, never a crash on the flash', () => {
        const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
        refuseOnMirror({ get: () => undefined, xhr: false } as unknown as Request, res as unknown as Response);
        expect(res.status).toHaveBeenCalledWith(423);
        expect(res.json).toHaveBeenCalledWith({ message: MIRROR_BANNER, error: 'mirror_read_only' });
    });

    it('lets staff sign in and read on a mirror, writing nothing captured', async () => {
        await setClinicMode('mirror');
        const before = await db().selectFrom('users').select('last_login_at').where('id', '=', w.reception.id).executeTakeFirstOrThrow();
        const auditsBefore = await db().selectFrom('audit_logs').select(db().fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
        const as = await w.as(w.reception);
        expect((await as.page('/')).body.component).toBe('Dashboard');
        const patient = await asReplication(() => w.patient());
        // Opening a record is audited: on a mirror the line travels to the clinic server as a command.
        expect((await as.page(`/patients/${patient}`)).body.component).toBe('Patients/Show');
        const after = await db().selectFrom('users').select('last_login_at').where('id', '=', w.reception.id).executeTakeFirstOrThrow();
        expect(after.last_login_at).toEqual(before.last_login_at);
        const auditsAfter = await db().selectFrom('audit_logs').select(db().fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
        expect(Number(auditsAfter.n)).toBe(Number(auditsBefore.n));
        const actions = enqueued.mock.calls.map(([c]) => (c.type === 'audit.event' ? c.payload.action : c.type));
        expect(actions).toEqual(expect.arrayContaining(['auth.login', 'patient.viewed']));
    });

    it('refuses a write with 423 and the banner, or the banner as a flash and back', async () => {
        const as = await w.as(w.owner);
        await setClinicMode('mirror');
        const json = await as.post('/patients', { first_name: 'نیما', last_name: 'رضایی', mobile: '09350000001' });
        expect(json.status).toBe(423);
        expect(json.body).toEqual({ message: MIRROR_BANNER, error: 'mirror_read_only' });
        const agent = request.agent(w.app);
        await agent.get('/login');
        const form = await agent.post('/patients').set('X-XSRF-TOKEN', xsrf(agent)).set('X-Inertia', 'true').send({});
        expect([302, 303]).toContain(form.status);
        const next = await agent.get('/login').set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
        expect(next.body.props.flash.error).toBe(MIRROR_BANNER);
        expect(await db().selectFrom('patients').select('id').where('first_name', '=', 'نیما').execute()).toEqual([]);
    });

    it('answers a write that slipped past the guard with the same refusal', async () => {
        const as = await w.as(w.owner);
        await setClinicMode('mirror');
        // A route on the allow-list that still writes a captured table meets the plugin.
        MIRROR_WRITE_ALLOW.routeNames.add('patients.store');
        try {
            const r = await as.post('/patients', { first_name: 'نیما', last_name: 'رضایی', mobile: '09350000001', birth_date: '2010-01-01' });
            expect(r.status).toBe(423);
            expect(r.body.message).toBe(MIRROR_BANNER);
        } finally {
            MIRROR_WRITE_ALLOW.routeNames.delete('patients.store');
        }
    });

    it('passes every write on a writer', async () => {
        const as = await w.as(w.owner);
        const r = await as.post('/patients', { first_name: 'نیما', last_name: 'رضایی', mobile: '09350000001', birth_date: '2010-01-01' });
        expect(r.status).not.toBe(423);
    });
});

describe('audit lines on a mirror', () => {
    it('become audit.event commands with the context, and are written on the clinic server with their own time', async () => {
        await setClinicMode('mirror');
        await runWithContext({ userId: w.owner.id, clinicId: w.clinicId, ip: '10.0.0.9' }, () => audit('patient.viewed', { type: 'patient', id: 42 }, { tab: 'notes' }));
        expect(enqueued).toHaveBeenCalledTimes(1);
        const cmd = enqueued.mock.calls[0][0];
        expect(cmd).toMatchObject({ clinicId: w.clinicId, type: 'audit.event', actor: { kind: 'staff', userId: w.owner.id }, payload: { action: 'patient.viewed', subject: { type: 'patient', id: 42 }, data: { tab: 'notes' }, user_id: w.owner.id, ip: '10.0.0.9' } });
        expect(cmd.idempotencyKey).toMatch(/^audit:[0-9a-f]{32}$/);

        await setClinicMode('cloud');
        const at = '2026-11-01T08:30:00.000Z';
        const outcome = await db().transaction().execute((tx) =>
            applyAuditEvent({ id: 'c1', clinicId: w.clinicId, type: 'audit.event', payload: { ...cmd.payload, at }, idempotencyKey: cmd.idempotencyKey, actor: cmd.actor, createdAt: new Date(), hasFile: false }, tx),
        );
        expect(outcome).toEqual({ status: 'applied' });
        const row = await db().selectFrom('audit_logs').selectAll().where('action', '=', 'patient.viewed').where('subject_id', '=', 42).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ clinic_id: w.clinicId, user_id: w.owner.id, subject_type: 'patient', ip: '10.0.0.9' });
        expect(row.created_at.toISOString()).toBe(at);
    });
});

describe('the worker on a mirror', () => {
    it('only reloads keys, prunes nonces and beats', async () => {
        await setClinicMode('mirror');
        const now = new Date('2026-11-07T06:00:00.000Z');
        const r = await tick(now);
        expect(r).toEqual({ nonces: 0 });
        const beat = await db().selectFrom('system_heartbeats').select('beat_at').where('name', '=', 'worker').executeTakeFirstOrThrow();
        expect(beat.beat_at.toISOString()).toBe(now.toISOString());
    });
});
