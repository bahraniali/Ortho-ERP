import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { asReplication } from '../src/db/mirrorWrites.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { saveSyncLink, setClinicMode } from '../src/domain/edition/edition.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { handleSmileAction } from '../src/domain/smile/smile.js';
import { requestDoctorNote, SLOT_TAKEN } from '../src/domain/sync/commandIntake.js';
import { applyCommand, commandFromWire, commandStatus, commandsToPull, enqueueCommand, markCommandPending, pullCommands, registerCommandHandler, type WireCommand } from '../src/domain/sync/commands.js';
import { createTask } from '../src/domain/tasks/tasks.js';
import { ValidationError } from '../src/lib/errors.js';
import { signedHeaders, verifySyncRequest } from '../src/domain/sync/signature.js';
import { open, openBuffer, sealBuffer } from '../src/lib/crypto.js';
import { syncApi } from '../src/http/syncApi.js';
import { assetVersion } from '../src/http/inertia.js';
import { startFakeCore } from './fakeCore.js';
import { World, xsrf } from './world.js';

/**
 * Commands from the cloud (decisions/0365). One database plays both sides: the mode switches between `mirror`
 * (the entry points queue) and `primary` (the commands are applied), and the result rows the primary writes are
 * what the change sync would bring to the mirror.
 */
let w: World;
const LINK = 'a'.repeat(32);
const SECRET = 'S'.repeat(43);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

/** Each mode belongs to one edition (decisions/0358): a mirror is a cloud server, a primary a desktop one. */
async function inMode(mode: 'mirror' | 'primary' | 'cloud') {
    config.edition = mode === 'primary' ? 'desktop' : 'cloud';
    await setClinicMode(mode);
}
const asMirror = () => inMode('mirror');
const asPrimary = () => inMode('primary');

beforeAll(async () => {
    w = await World.build();
});
afterEach(async () => {
    await inMode('cloud');
    // Leaving mirror mode is audited on the mirror, so it queues an `audit.event` (decisions/0364); not under test here.
    await db().deleteFrom('sync_commands').where('type', '=', 'audit.event').execute();
});

/** A patient signed in to the portal. */
async function portalAs(mobile: string) {
    const agent = request.agent(w.app);
    await agent.get('/portal/login').expect(200);
    lastLoggedCode.delete(mobile);
    await agent.post('/portal/login/code').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile });
    await agent.post('/portal/login').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile, code: lastLoggedCode.get(mobile) });
    return {
        page: (url: string) => agent.get(url).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion()),
        json: (url: string) => agent.get(url).set('Accept', 'application/json'),
        post: (url: string, data: object = {}) => agent.post(url).set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send(data),
        get: (url: string) => agent.get(url),
    };
}

/** A patient on the fixed-appliance process with the monthly visit (self-bookable) open. */
async function patientAtAdjustment(name: string, mobile: string) {
    const owner = await w.user(w.owner);
    const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: name, last_name: 'رضایی', mobile, birth_date: '2009-01-01' }).executeTakeFirstOrThrow();
    const patient = Number(r.insertId);
    await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
    await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
    await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
    const stage = await w.openStage(patient);
    assert.equal(stage.stage_key, 'adjustment');
    return { patient, stage: stage.id };
}

/** The command queued with this key, pulled as the clinic server would get it. */
async function pulled(key: string): Promise<WireCommand> {
    const all = await commandsToPull('', 100);
    const found = all.find((c) => c.idempotency_key === key);
    assert.ok(found, `no pending command ${key}`);
    return found;
}

describe('the queue on the mirror', () => {
    it('queues once per key, seals the payload and the attachment, and refuses on a writer', async () => {
        await expect(enqueueCommand({ clinicId: w.clinicId, type: 'doctor.note', payload: {}, idempotencyKey: 'k1', actor: { kind: 'system' } })).rejects.toThrow();
        await asMirror();
        const first = await enqueueCommand({ clinicId: w.clinicId, type: 'app.photo', payload: { patient_id: 1, secret: 'نام بیمار' }, idempotencyKey: 'app:1', actor: { kind: 'staff', userId: w.owner.id }, file: sealBuffer(PNG) });
        const again = await enqueueCommand({ clinicId: w.clinicId, type: 'app.photo', payload: { patient_id: 1 }, idempotencyKey: 'app:1', actor: { kind: 'staff' }, file: sealBuffer(PNG) });
        expect(first.created).toBe(true);
        expect(again).toEqual({ id: first.id, created: false });
        expect(first.id).toMatch(/^[0-9a-z]{9}[0-9a-f]{16}$/);
        const row = await db().selectFrom('sync_commands').selectAll().where('id', '=', first.id).executeTakeFirstOrThrow();
        expect(row.payload_sealed).not.toContain('نام بیمار');
        expect(JSON.parse(open(row.payload_sealed)!)).toEqual({ patient_id: 1, secret: 'نام بیمار' });
        expect(await commandStatus(first.id)).toEqual({ status: 'pending', reason: null, result: null });

        const draft = await enqueueCommand({ clinicId: w.clinicId, type: 'payment.online', payload: { authority: 'A1' }, idempotencyKey: 'zarinpal:A1', actor: { kind: 'portal' }, status: 'draft' });
        expect((await commandsToPull('', 100)).map((c) => c.id)).not.toContain(draft.id);
        await markCommandPending(draft.id, { ref_id: '123' });
        await markCommandPending(draft.id, { ref_id: 'changed' });
        const wire = (await commandsToPull('', 100)).find((c) => c.id === draft.id)!;
        expect(wire.payload).toEqual({ authority: 'A1', ref_id: '123' });
        await db().deleteFrom('sync_commands').execute();
    });

    it('answers the pull and the file only to a signed call, only on a mirror, and skips answered commands', async () => {
        const app = express().use('/api/sync/v1', syncApi());
        const call = (method: 'post' | 'get', path: string, body?: object, secret = SECRET) => {
            const raw = Buffer.from(body ? JSON.stringify(body) : '');
            const r = request(app)[method](path).set(signedHeaders(secret, LINK, method.toUpperCase(), path, raw));
            return body ? r.set('Content-Type', 'application/json').send(raw.toString('utf8')) : r;
        };
        await asMirror();
        await saveSyncLink({ role: 'mirror', linkId: LINK, state: 'live', secret: SECRET });
        const a = await enqueueCommand({ clinicId: w.clinicId, type: 'app.photo', payload: { patient_id: 9 }, idempotencyKey: 'app:2', actor: { kind: 'staff' }, file: sealBuffer(PNG) });
        const b = await enqueueCommand({ clinicId: w.clinicId, type: 'doctor.note', payload: { patient_id: 9, text: 'x' }, idempotencyKey: 'note:1:x', actor: { kind: 'staff' } });

        expect((await request(app).post('/api/sync/v1/commands/pull').send({})).status).toBe(401);
        expect((await call('post', '/api/sync/v1/commands/pull', { after: '' }, 'wrong'.padEnd(43, 'x'))).status).toBe(401);
        const r = await call('post', '/api/sync/v1/commands/pull', { after: '', limit: 50 });
        expect(r.status).toBe(200);
        expect(r.body.commands.map((c: WireCommand) => c.id)).toEqual([a.id, b.id]);
        expect(r.body.commands[0]).toMatchObject({ clinic_id: w.clinicId, type: 'app.photo', payload: { patient_id: 9 }, idempotency_key: 'app:2', has_file: true });
        expect((await call('post', '/api/sync/v1/commands/pull', { after: a.id })).body.commands.map((c: WireCommand) => c.id)).toEqual([b.id]);
        const file = await call('get', `/api/sync/v1/commands/${a.id}/file`);
        expect(file.status).toBe(200);
        expect(openBuffer(file.body as Buffer).equals(PNG)).toBe(true);
        expect((await call('get', `/api/sync/v1/commands/${b.id}/file`)).status).toBe(404);
        expect((await db().selectFrom('sync_commands').select('taken_at').where('id', '=', a.id).executeTakeFirstOrThrow()).taken_at).not.toBeNull();

        // The clinic server's answer arrives by sync: the command is no longer offered.
        await asReplication(() => db().insertInto('sync_command_results').values({ command_id: a.id, clinic_id: w.clinicId, type: 'app.photo', status: 'applied', result: null, reason: null, applied_at: new Date() }).execute());
        expect((await call('post', '/api/sync/v1/commands/pull', {})).body.commands.map((c: WireCommand) => c.id)).toEqual([b.id]);

        await inMode('cloud');
        expect((await call('post', '/api/sync/v1/commands/pull', {})).body).toEqual({ error: 'not_mirror' });
        await db().deleteFrom('sync_commands').execute();
        await db().deleteFrom('sync_command_results').execute();
    });
});

describe('portal booking through the cloud copy', () => {
    it('queues the request, books it on the clinic server once, and lists it until then', async () => {
        const { patient, stage } = await patientAtAdjustment('آوا', '09351120001');
        await db().updateTable('appointment_types').set({ fee: 0 }).where('id', '=', await w.typeId('adjustment')).execute();
        const p = await portalAs('09351120001');
        const slots = await p.json(`/portal/slots?stage=${stage}`).expect(200);
        const day = slots.body.days[0].day as string;
        const start = slots.body.days[0].times[0] as string;

        await asMirror();
        const sent = await p.post('/portal/appointments', { stage_instance_id: stage, day, start, idempotency_key: 'client-key-1' });
        expect([302, 303]).toContain(sent.status);
        await p.post('/portal/appointments', { stage_instance_id: stage, day, start, idempotency_key: 'client-key-1' });
        expect(await db().selectFrom('appointments').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
        // A time that is plainly not free is refused at once.
        expect((await p.post('/portal/appointments', { stage_instance_id: stage, day, start: '03:00' })).status).toBe(422);
        const home = await p.page('/portal').expect(200);
        expect(home.body.props.requests).toEqual([expect.objectContaining({ patient_id: patient, day, start, status: 'pending', reason: null })]);

        const wire = await pulled('portal:09351120001:client-key-1');
        expect(wire.payload).toMatchObject({ patient_id: patient, stage_instance_id: stage, day, start, mobile: '09351120001' });
        await asPrimary();
        expect(await applyCommand(commandFromWire(wire))).toBe('applied');
        expect(await applyCommand(commandFromWire(wire))).toBe('skipped');
        const a = await db().selectFrom('appointments').select(['id', 'status', 'source', 'idempotency_key']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(a).toMatchObject({ status: 'confirmed', source: 'patient', idempotency_key: wire.id });
        expect(await commandStatus(wire.id)).toEqual({ status: 'applied', reason: null, result: { appointment_id: a.id, appointment_status: 'confirmed' } });
        // A retry after a crash between the booking and the result row books nothing new.
        await db().deleteFrom('sync_command_results').where('command_id', '=', wire.id).execute();
        expect(await applyCommand(commandFromWire(wire))).toBe('applied');
        expect((await db().selectFrom('appointments').select('id').where('patient_id', '=', patient).execute()).length).toBe(1);

        await asMirror();
        expect((await p.page('/portal').expect(200)).body.props.requests).toEqual([]);
    });

    it('rejects a request whose time was taken meanwhile with the fixed sentence, and tells the patient', async () => {
        const { patient, stage } = await patientAtAdjustment('رها', '09351120002');
        const p = await portalAs('09351120002');
        const slots = await p.json(`/portal/slots?stage=${stage}`).expect(200);
        const day = slots.body.days[0].day as string;
        const start = slots.body.days[0].times[0] as string;
        await asMirror();
        await p.post('/portal/appointments', { stage_instance_id: stage, day, start });
        const wire = await pulled(`portal:09351120002:${stage}:${day}:${start}`);

        // Reception fills every chair at that time on the clinic server before the request arrives.
        await asPrimary();
        const reception = await w.user(w.reception);
        for (let i = 0; i < 6; i++) {
            const other = await w.patient(w.clinicId, `پر ${i}`);
            await bookAppointment(reception, { patient_id: other, appointment_type_id: await w.typeId('adjustment'), day, start }).catch(() => undefined);
        }
        expect(await applyCommand(commandFromWire(wire))).toBe('rejected');
        expect(await commandStatus(wire.id)).toMatchObject({ status: 'rejected', reason: SLOT_TAKEN });
        expect(await db().selectFrom('appointments').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
        await asMirror();
        expect((await p.page('/portal').expect(200)).body.props.requests).toEqual([expect.objectContaining({ status: 'rejected', reason: SLOT_TAKEN })]);
    });
});

describe('online payment through the cloud copy', () => {
    it('verifies on the mirror, records once on the clinic server and confirms the visit', async () => {
        const { patient, stage } = await patientAtAdjustment('نیلا', '09351120003');
        await db().updateTable('appointment_types').set({ fee: 500_000 }).where('id', '=', await w.typeId('adjustment')).execute();
        const p = await portalAs('09351120003');
        const slots = await p.json(`/portal/slots?stage=${stage}`).expect(200);
        await p.post('/portal/appointments', { stage_instance_id: stage, day: slots.body.days[0].day, start: slots.body.days[0].times[0] });
        const a = await db().selectFrom('appointments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow();

        await asMirror();
        const go = await p.post(`/portal/appointments/${a.id}/pay/online`);
        expect(go.status).toBe(303);
        const back = new URL(go.headers.location);
        const authority = back.searchParams.get('Authority')!;
        expect(await db().selectFrom('payments').select('id').where('appointment_id', '=', a.id).execute()).toEqual([]);
        expect((await commandsToPull('', 100)).some((c) => c.idempotency_key === `zarinpal:${authority}`)).toBe(false);

        const returned = await p.get(back.pathname + back.search);
        expect(returned.status).toBe(302);
        await p.get(back.pathname + back.search);
        const wire = await pulled(`zarinpal:${authority}`);
        expect(wire.payload).toMatchObject({ appointment_id: a.id, patient_id: patient, amount_rials: 500_000, authority, ref_id: authority.slice(4, 14) });
        expect(await db().selectFrom('payments').select('id').where('appointment_id', '=', a.id).execute()).toEqual([]);

        await asPrimary();
        expect(await applyCommand(commandFromWire(wire))).toBe('applied');
        await db().deleteFrom('sync_command_results').where('command_id', '=', wire.id).execute();
        expect(await applyCommand(commandFromWire(wire))).toBe('applied');
        const paid = await db().selectFrom('payments').select(['status', 'amount', 'method', 'authority']).where('appointment_id', '=', a.id).execute();
        expect(paid).toEqual([{ status: 'paid', amount: 500_000, method: 'zarinpal', authority }]);
        expect((await db().selectFrom('appointments').select('status').where('id', '=', a.id).executeTakeFirstOrThrow()).status).toBe('confirmed');
    });
});

describe('leads, notes, photos and messages', () => {
    it('queues a Smile lead on the mirror and makes it once on the clinic server', async () => {
        await db().updateTable('clinics').set({ smile_listed: 1 }).where('id', '=', w.clinicId).execute();
        const lead = { clinic_id: w.clinicId, ref: 'smile:abcd1234', name: 'سمیرا', mobile: '09121112233', treatment: null, note: 'سلام' };
        await asMirror();
        expect(await handleSmileAction('leads', lead)).toEqual({ queued: true });
        expect(await handleSmileAction('leads', lead)).toEqual({ queued: true });
        expect(await db().selectFrom('leads').select('id').where('external_ref', '=', lead.ref).execute()).toEqual([]);
        await expect(handleSmileAction('leads', { ...lead, clinic_id: w.otherClinicId })).rejects.toThrow();
        const wire = await pulled('smile:abcd1234');
        await asPrimary();
        expect(await applyCommand(commandFromWire(wire))).toBe('applied');
        const made = await db().selectFrom('leads').select(['id', 'source', 'clinic_id']).where('external_ref', '=', lead.ref).execute();
        expect(made).toEqual([{ id: made[0].id, source: 'smile', clinic_id: w.clinicId }]);
        expect((await commandStatus(wire.id)).result).toEqual({ lead_id: made[0].id });
        // Once the lead has synced to the mirror, Smile's retry is answered with it.
        await asMirror();
        expect(await handleSmileAction('leads', lead)).toEqual({ lead_id: made[0].id, existing: true });
    });

    it('queues a note written from home and adds it to the record as its writer', async () => {
        const patient = await w.patient(w.clinicId, 'نوشین');
        const owner = await w.user(w.owner);
        await asMirror();
        expect(await requestDoctorNote(owner, patient, 'پیگیری درد فک', 'n1')).toEqual({ queued: true });
        await expect(requestDoctorNote(owner, 999999, 'x', 'n2')).rejects.toThrow();
        const wire = await pulled(`note:${owner.id}:n1`);
        expect(wire.actor).toMatchObject({ kind: 'staff', userId: owner.id });
        await asPrimary();
        expect(await applyCommand(commandFromWire(wire))).toBe('applied');
        expect(await applyCommand(commandFromWire(wire))).toBe('skipped');
        const row = await db().selectFrom('patients').select('notes').where('id', '=', patient).executeTakeFirstOrThrow();
        expect(open(row.notes)).toMatch(/^\[.+ · دکتر سارا احمدی\] پیگیری درد فک$/);
        const line = await db().selectFrom('audit_logs').select(['user_id', 'clinic_id']).where('action', '=', 'patient.updated').where('subject_id', '=', patient).executeTakeFirstOrThrow();
        expect(line).toEqual({ user_id: owner.id, clinic_id: w.clinicId });
        // On a writer the note is written at once.
        await inMode('cloud');
        expect(await requestDoctorNote(owner, patient, 'دوم', 'n3')).toEqual({ queued: false });
        expect(open((await db().selectFrom('patients').select('notes').where('id', '=', patient).executeTakeFirstOrThrow()).notes)).toContain('] دوم');
    });

    it('stores an app photo into the record once and turns an app message into one task', async () => {
        const patient = await w.patient(w.clinicId, 'پریا');
        await asMirror();
        await enqueueCommand({ clinicId: w.clinicId, type: 'app.photo', idempotencyKey: 'app:77', actor: { kind: 'staff', userId: w.owner.id }, payload: { patient_id: patient, kind: 'photos', view: 'front', taken_at: '2026-11-01T08:00:00Z', external_id: 77, mime: 'image/png' }, file: sealBuffer(PNG) });
        await enqueueCommand({ clinicId: w.clinicId, type: 'app.message', idempotencyKey: 'app:m5', actor: { kind: 'lab' }, payload: { patient_id: patient, text: 'سیم دندانم شل شده', sent_at: '2026-11-01T08:00:00Z', external_id: 'm5' } });
        const photo = await pulled('app:77');
        const message = await pulled('app:m5');
        const file = (await request(express().use('/api/sync/v1', syncApi())).get(`/api/sync/v1/commands/${photo.id}/file`).set(signedHeaders(SECRET, LINK, 'GET', `/api/sync/v1/commands/${photo.id}/file`, Buffer.alloc(0)))).body as Buffer;
        await asPrimary();
        expect(await applyCommand(commandFromWire(photo, file))).toBe('applied');
        await db().deleteFrom('sync_command_results').where('command_id', '=', photo.id).execute();
        expect(await applyCommand(commandFromWire(photo, file))).toBe('applied');
        const docs = await db().selectFrom('documents').select(['kind', 'view', 'source_ref', 'accepted_by']).where('patient_id', '=', patient).execute();
        expect(docs).toEqual([{ kind: 'photos', view: 'intra_front', source_ref: 'app-photo:77', accepted_by: w.owner.id }]);

        expect(await applyCommand(commandFromWire(message))).toBe('applied');
        const tasks = await db().selectFrom('tasks').select(['title', 'source']).where('patient_id', '=', patient).execute();
        expect(tasks).toEqual([{ title: 'پیام بیمار از اپ', source: 'app' }]);
    });

    it('rejects a command whose patient is not the clinic\'s, and leaves an unexpected failure for the next round', async () => {
        await asMirror();
        await enqueueCommand({ clinicId: w.clinicId, type: 'app.message', idempotencyKey: 'app:m6', actor: { kind: 'lab' }, payload: { patient_id: 999999, text: 'x', external_id: 'm6' } });
        await enqueueCommand({ clinicId: w.clinicId, type: 'app.photo', idempotencyKey: 'app:78', actor: { kind: 'staff' }, payload: { patient_id: 1, external_id: 78 } });
        const lost = await pulled('app:m6');
        const broken = await pulled('app:78');
        await asPrimary();
        expect(await applyCommand(commandFromWire(lost))).toBe('rejected');
        expect((await commandStatus(lost.id)).reason).toBe('بیمار این پیام در مطب پیدا نشد.');
        // A photo command that came without its file is an error to retry, not a refusal.
        expect(await applyCommand(commandFromWire(broken))).toBe('failed');
        expect(await db().selectFrom('sync_command_results').select('command_id').where('command_id', '=', broken.id).execute()).toEqual([]);
        await db().deleteFrom('sync_commands').where('id', 'in', [lost.id, broken.id]).execute();
    });
});

describe('refusals on the clinic server', () => {
    it('keeps a refused handler\'s own writes out of the rejection', async () => {
        const patient = await w.patient(w.clinicId, 'سپیده');
        // audit.event is mirror-mode's type; this file borrows it for a handler that writes, then refuses.
        registerCommandHandler('audit.event', async (cmd, tx) => {
            await createTask({ clinicId: cmd.clinicId, patientId: patient, role: 'reception', source: 'app', title: 'نباید بماند', body: '' }, tx);
            throw ValidationError.of('x', 'نپذیرفت.');
        });
        await asMirror();
        await enqueueCommand({ clinicId: w.clinicId, type: 'audit.event', idempotencyKey: 'audit:r1', actor: { kind: 'system' }, payload: {} });
        const wire = await pulled('audit:r1');
        await asPrimary();
        expect(await applyCommand(commandFromWire(wire))).toBe('rejected');
        expect((await commandStatus(wire.id)).reason).toBe('نپذیرفت.');
        expect(await db().selectFrom('tasks').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
        await db().deleteFrom('sync_commands').where('id', '=', wire.id).execute();
    });

    it('refuses on the clinic server a Smile lead queued for one clinic that names another', async () => {
        await asMirror();
        await enqueueCommand({ clinicId: w.clinicId, type: 'lead.intake', idempotencyKey: 'smile:other0001', actor: { kind: 'smile' }, payload: { source: 'smile', external_id: 'smile:other0001', body: { clinic_id: w.otherClinicId, ref: 'smile:other0001', name: 'x' } } });
        const wire = await pulled('smile:other0001');
        await asPrimary();
        expect(await applyCommand(commandFromWire(wire))).toBe('rejected');
        expect(await db().selectFrom('leads').select('id').where('external_ref', '=', 'smile:other0001').execute()).toEqual([]);
        await db().deleteFrom('sync_commands').where('id', '=', wire.id).execute();
    });
});

describe('Ortho.ir visits through the cloud copy', () => {
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };
    const HOOK_SECRET = 'whsec_' + 'b'.repeat(32);
    const base = { via: null, ends_at: null, pitch: '', plan: null, prices: [] };

    beforeAll(async () => {
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetPackageCatalog();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        core.api.modules = ['app', 'clinic', 'ortho_ir'].map((key) => ({ ...base, key, label: key, state: 'active' }));
        resetModuleCache();
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        resetPackageCatalog();
        resetModuleCache();
        await core.close();
    });

    it('takes a signed delivery as a command and keeps the lead and the visit on the clinic server', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.put('/settings/ortho-ir', { webhook_secret: HOOK_SECRET, clinician_id: w.clinicianStaffId })).status).toBe(303);
        const hookPath = new URL((await owner.page('/settings/ortho-ir')).body.props.connection.webhook_url).pathname;
        const raw = JSON.stringify({ event: 'appointment.updated', appointment: { id: 'appt-9', patientName: 'نرگس', phone: '09121234567', status: 'confirmed', slotStart: '2099-01-03T06:30:00.000Z', durationMinutes: 30 } });
        const sig = crypto.createHmac('sha256', HOOK_SECRET).update(raw).digest('hex');
        const deliver = () => request(w.app).post(hookPath).set('content-type', 'application/json').set('x-ortho-signature', `sha256=${sig}`).send(raw);

        await asMirror();
        expect((await deliver()).status).toBe(200);
        expect((await deliver()).status).toBe(200);
        expect(await db().selectFrom('external_visits').select('id').where('external_id', '=', 'appt-9').execute()).toEqual([]);
        const queued = (await commandsToPull('', 100)).filter((c) => c.type === 'lead.intake' && c.payload.source === 'ortho_ir');
        expect(queued.length).toBe(1);
        await asPrimary();
        expect(await applyCommand(commandFromWire(queued[0]))).toBe('applied');
        const visit = await db().selectFrom('external_visits').select(['status', 'lead_id', 'appointment_id', 'conflict']).where('external_id', '=', 'appt-9').executeTakeFirstOrThrow();
        expect(visit.status).toBe('confirmed');
        expect(visit.lead_id).not.toBeNull();
        // The visit is booked as the clinic's appointment, or, when the time cannot be taken, left to reception (decisions/0309).
        expect(visit.appointment_id !== null || visit.conflict !== null).toBe(true);
    });
});

describe('the pull step on the clinic server', () => {
    it('pulls page by page from the mirror over signed calls, fetches attachments and applies each', async () => {
        const patient = await w.patient(w.clinicId, 'ترانه');
        await db().deleteFrom('sync_commands').execute();
        await asMirror();
        await enqueueCommand({ clinicId: w.clinicId, type: 'app.message', idempotencyKey: 'app:m9', actor: { kind: 'lab' }, payload: { patient_id: patient, text: 'سلام', external_id: 'm9' } });
        await enqueueCommand({ clinicId: w.clinicId, type: 'app.photo', idempotencyKey: 'app:99', actor: { kind: 'staff', userId: w.owner.id }, payload: { patient_id: patient, view: 'left', external_id: 99 }, file: sealBuffer(PNG) });
        const queue = await commandsToPull('', 100);
        const files = new Map(queue.map((c) => [c.id, c.has_file ? sealBuffer(PNG) : null]));

        // A stand-in for the mirror: same endpoints, same signature check, the queue captured above.
        const mirror = express();
        mirror.use(express.raw({ type: '*/*' }));
        const calls: string[] = [];
        mirror.use(async (req, res, next) => {
            const ok = await verifySyncRequest(req, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), async (id) => (id === LINK ? SECRET : null));
            if (!ok) return void res.status(401).json({ error: 'bad_signature' });
            calls.push(`${req.method} ${req.path}`);
            next();
        });
        mirror.post('/api/sync/v1/commands/pull', (req, res) => {
            const { after } = JSON.parse((req.body as Buffer).toString('utf8')) as { after: string };
            res.json({ commands: queue.filter((c) => c.id > after) });
        });
        let fileLost = true;
        mirror.get('/api/sync/v1/commands/:id/file', (req, res) => (fileLost ? void res.status(404).json({ error: 'not_found' }) : void res.type('application/octet-stream').send(files.get(String(req.params.id)))));
        const server = http.createServer(mirror).listen(0);
        try {
            await asPrimary();
            await saveSyncLink({ role: 'primary', linkId: LINK, peerUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, state: 'snapshot', secret: SECRET });
            expect(await pullCommands()).toBe(0);
            expect(calls).toEqual([]);
            await saveSyncLink({ state: 'live' });
            // A lost attachment fails only its own command; the message behind it is still applied.
            expect(await pullCommands()).toBe(1);
            fileLost = false;
            expect(await pullCommands()).toBe(1);
            expect(calls).toContain('POST /api/sync/v1/commands/pull');
            expect(calls.filter((c) => c.startsWith('GET')).length).toBe(2);
            expect(await pullCommands()).toBe(0);
            expect((await db().selectFrom('documents').select('source_ref').where('patient_id', '=', patient).execute()).map((d) => d.source_ref)).toEqual(['app-photo:99']);
        } finally {
            server.close();
            await saveSyncLink({ state: 'off' });
        }
    });
});
