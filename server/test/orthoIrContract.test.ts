/**
 * The clinic ↔ Ortho.ir contract (decisions/0036): the clinic's client (domain/ortho/orthoIrApp.ts)
 * against the exchanges in fixtures/ortho-ir-app-contract.json. Ortho.ir keeps an identical copy
 * (its docs/integrations/clinic-app-contract.json) and replays every exchange against its real API
 * (its test/clinicAppContract.test.ts), recording the answers stored here.
 *
 * So each exchange is checked from both sides: here, that the clinic sends exactly the recorded
 * request (method, path with query, body) and reads the recorded answer; there, that Ortho.ir
 * accepts that request and still answers in that shape. A copy that differs between the repos is
 * a change to the contract and must change both.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { ValidationError } from '../src/lib/errors.js';
import * as ir from '../src/domain/ortho/orthoIrApp.js';
import { World } from './world.js';

interface Exchange {
    name: string;
    as: 'professional' | 'clinic_manager' | 'secretary' | 'nobody';
    method: string;
    path: string;
    body?: unknown;
    status: number;
    /** Set on exchanges Ortho.ir added with its rewrite (its decisions/0025); the client calls them once it uses those endpoints. */
    since?: string;
    response: any;
}

const contract = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'ortho-ir-app-contract.json'), 'utf8')) as { exchanges: Exchange[] };
const byName = new Map(contract.exchanges.map((e) => [e.name, e]));
const SUBS = { professional: 'sub-ir-doctor', clinic_manager: 'sub-ir-clinic', secretary: 'sub-ir-secretary', nobody: 'sub-ir-nobody' } as const;
const KEY = 'ortho_0123abcd_contract';

/** The ids later exchanges use, from the recorded answers (the same picks as Ortho.ir's replay). */
const ids: Record<string, string> = {
    booking: byName.get('bookings.list.professional')!.response.bookings.find((x: any) => ['requested', 'rescheduled'].includes(x.status)).id,
    lead: byName.get('leads.list.professional')!.response.leads.find((x: any) => x.status !== 'CONTACTED').id,
    affiliation: byName.get('affiliations.request.clinic_manager')!.response.affiliation.id,
    secretary: byName.get('secretaries.add.professional')!.response.secretary.id,
    apiKey: byName.get('integrations.keys.add.professional')!.response.key.id,
};
const pathOf = (e: Exchange) => e.path.replace(/\{(\w+)\}/g, (_m, name: string) => encodeURIComponent(ids[name]));

describe('the clinic-app contract with Ortho.ir', () => {
    let w: World;
    let server: ReturnType<express.Express['listen']>;
    const sent: Array<{ name: string; method: string; path: string; body: unknown }> = [];
    const covered = new Set<string>();

    beforeAll(async () => {
        w = await World.build();
        const app = express();
        app.use(express.json());
        // Answers each request with the recorded exchange it matches, and remembers what was sent.
        app.use('/api/v1/app', (req, res) => {
            const as = (Object.keys(SUBS) as Array<keyof typeof SUBS>).find((k) => SUBS[k] === req.get('x-ortho-acting-sub'));
            const body = Object.keys(req.body ?? {}).length ? req.body : undefined;
            // Several exchanges share a route (a save and a refused save): the body tells them apart.
            const e = contract.exchanges.find((x) => x.method === req.method && x.as === as && pathOf(x) === req.url && isDeepStrictEqual(x.body, body));
            if (req.get('authorization') !== `Bearer ${KEY}` || !e) return void res.status(500).json({ error: 'no_such_exchange', got: `${req.method} ${req.url} as ${as}` });
            sent.push({ name: e.name, method: req.method, path: req.url, body });
            res.status(e.status).json(e.response);
        });
        server = app.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        config.orthoIr.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        config.orthoIr.appKey = KEY;
        for (const [p, sub] of [[w.owner, SUBS.professional], [w.reception, SUBS.clinic_manager], [w.assistant, SUBS.secretary], [w.finance, SUBS.nobody]] as const) {
            await db().updateTable('users').set({ platform_sub: sub }).where('id', '=', p.id).execute();
        }
    });
    afterAll(async () => {
        config.orthoIr.url = '';
        config.orthoIr.appKey = '';
        await new Promise((r) => server.close(r));
    });

    /** Runs `call`, then checks that it sent exactly the named exchanges' requests, in order. */
    async function exchange<T>(names: string[], call: () => Promise<T>): Promise<T> {
        sent.length = 0;
        const result = await call();
        expect(sent.map((s) => s.name)).toEqual(names);
        for (const [i, name] of names.entries()) {
            const e = byName.get(name)!;
            expect(sent[i], name).toEqual({ name, method: e.method, path: pathOf(e), body: e.body });
            covered.add(name);
        }
        return result;
    }
    const doctor = () => ({ userId: w.owner.id });
    const manager = () => ({ userId: w.reception.id });
    const secretary = () => ({ userId: w.assistant.id });
    const fail = (p: Promise<unknown>) => p.then(() => expect.unreachable('the call should fail'), (e: unknown) => e);

    it('reads who the person is, and says not_linked for someone Ortho.ir does not know', async () => {
        expect((await exchange(['me.professional'], () => ir.orthoIrMe(doctor()))).professional?.profileUrl).toMatch(/^https?:\/\//);
        expect((await exchange(['me.clinic_manager'], () => ir.orthoIrMe(manager()))).clinic?.name).toBeTruthy();
        const e = await exchange(['me.not_linked'], () => fail(ir.orthoIrMe({ userId: w.finance.id })));
        expect(e).toMatchObject({ state: 'not_linked' });
    });

    it('reads and saves the public profile by role, with Ortho.ir\'s refusals in the clinic\'s terms', async () => {
        expect(await exchange(['profile.get.professional'], () => ir.orthoIrProfile(doctor()))).toHaveProperty('fullName');
        expect(await exchange(['profile.get.clinic_manager'], () => ir.orthoIrProfile(manager()))).toHaveProperty('name');
        await exchange(['profile.put.professional'], () => ir.saveOrthoIrProfile(doctor(), 'professional', byName.get('profile.put.professional')!.body));
        await exchange(['profile.put.clinic_manager'], () => ir.saveOrthoIrProfile(manager(), 'clinic_manager', byName.get('profile.put.clinic_manager')!.body));
        const unknown = await exchange(['profile.put.unknown_field'], () => fail(ir.callOrthoIr(doctor(), 'PUT', '/profile', { fullName: 'نام دیگر' })));
        expect(unknown).toBeInstanceOf(ValidationError);
        expect((unknown as ValidationError).errors).toEqual({ ortho_ir: expect.stringContaining('fullName') });
        expect(await exchange(['profile.put.secretary_forbidden'], () => fail(ir.callOrthoIr(secretary(), 'PUT', '/profile', { bio: 'x' })))).toMatchObject({ state: 'forbidden' });
    });

    it('reads and saves the office week inside scheduleConfig, with field errors under the form\'s names', async () => {
        expect(await exchange(['schedule.get.professional'], () => ir.orthoIrSchedule(doctor()))).toHaveProperty('weeklySchedule');
        const { availableDays: _derived, ...form } = (byName.get('schedule.put.professional')!.body as { scheduleConfig: Record<string, unknown> }).scheduleConfig;
        await exchange(['schedule.put.professional'], () => ir.saveOrthoIrSchedule(doctor(), form));
        const invalid = await exchange(['schedule.put.invalid'], () => fail(ir.callOrthoIr(doctor(), 'PUT', '/schedule', byName.get('schedule.put.invalid')!.body as object)));
        expect((invalid as ValidationError).errors).toEqual({ slotDurationMinutes: expect.any(String) });
    });

    it('reads and saves booking settings with only the role\'s own fields', async () => {
        expect(await exchange(['booking_settings.get.professional'], () => ir.orthoIrBookingSettings(doctor()))).toHaveProperty('officeBookingEnabled');
        await exchange(['booking_settings.put.professional'], () => ir.saveOrthoIrBookingSettings(doctor(), 'professional', byName.get('booking_settings.put.professional')!.body));
        expect(await exchange(['booking_settings.get.clinic_manager'], () => ir.orthoIrBookingSettings(manager()))).toHaveProperty('consultationDays');
        await exchange(['booking_settings.put.clinic_manager'], () => ir.saveOrthoIrBookingSettings(manager(), 'clinic_manager', byName.get('booking_settings.put.clinic_manager')!.body));
    });

    it('lists bookings for Tehran days and changes a status', async () => {
        const bookings = await exchange(['bookings.list.professional'], () => ir.orthoIrBookings(doctor(), '2000-01-01', '2099-12-31'));
        expect(bookings[0]).toMatchObject({ id: expect.any(String), patientName: expect.any(String), status: expect.any(String), location: { type: expect.any(String) } });
        await exchange(['bookings.status.professional'], () => ir.setOrthoIrBookingStatus(doctor(), ids.booking, { status: 'confirmed' }));
    });

    it('lists leads changed since a Tehran day and sets a lead\'s status', async () => {
        const leads = await exchange(['leads.list.professional'], () => ir.orthoIrLeads(doctor(), '2000-01-01'));
        expect(leads[0]).toMatchObject({ id: expect.any(String), code: expect.any(String), status: expect.any(String), updatedAt: expect.any(String) });
        await exchange(['leads.status.professional'], () => ir.setOrthoIrLeadStatus(doctor(), ids.lead, { status: 'CONTACTED' }));
    });

    it('ends a link, asks a doctor by medical code (looked up first), and the doctor answers', async () => {
        await exchange(['affiliations.end.clinic_manager'], () => ir.endOrthoIrAffiliation(manager(), 'aff-1', { reason: 'پایان قرارداد' }));
        await exchange(['doctors.search.clinic_manager', 'affiliations.request.clinic_manager'], () => ir.requestOrthoIrAffiliation(manager(), { medicalCode: '۸۹۴۲۱', message: 'خوشحال می‌شویم' }));
        expect(await exchange(['affiliations.list.professional'], () => ir.orthoIrAffiliations(doctor()))).toContainEqual(expect.objectContaining({ id: ids.affiliation, status: 'pending', requestedBy: 'clinic' }));
        await exchange(['affiliations.respond.professional'], () => ir.respondOrthoIrAffiliation(doctor(), ids.affiliation, { action: 'approve' }));
    });

    it('lists, adds and removes the doctor\'s secretaries', async () => {
        expect(await exchange(['secretaries.list.professional'], () => ir.orthoIrSecretaries(doctor()))).toEqual([expect.objectContaining({ id: expect.any(String), phone: expect.any(String) })]);
        await exchange(['secretaries.add.professional'], () => ir.addOrthoIrSecretary(doctor(), byName.get('secretaries.add.professional')!.body));
        await exchange(['secretaries.remove.professional'], () => ir.removeOrthoIrSecretary(doctor(), ids.secretary));
    });

    it('reads reviews and numbers', async () => {
        expect((await exchange(['reviews.list.professional'], () => ir.orthoIrReviews(doctor())))[0]).toMatchObject({ patientFirstName: expect.any(String), rating: expect.any(Number), submittedAt: expect.any(String) });
        const stats = await exchange(['stats.professional'], () => ir.orthoIrStats(doctor()));
        expect(stats.reviews).toEqual({ count: expect.any(Number), average: expect.any(Number) });
        expect(stats.bookingsByMonth[0]).toEqual({ month: expect.any(String), bookings: expect.any(Number), completed: expect.any(Number), cancelled: expect.any(Number) });
    });

    it('makes, lists and revokes the practice\'s keys («اتصال نرم‌افزار», decisions/0039); a secretary has none', async () => {
        const add = byName.get('integrations.keys.add.professional')!.body as { name: string; webhookUrl: string };
        const issued = await exchange(['integrations.keys.add.professional'], () => ir.issueOrthoIrKey(doctor(), add));
        expect(issued).toMatchObject({ key: { id: ids.apiKey, prefix: expect.any(String), webhookUrl: add.webhookUrl }, secret: expect.any(String), webhookSecret: expect.any(String) });
        expect((await exchange(['integrations.keys.list.professional'], () => ir.orthoIrKeys(doctor())))[0]).toMatchObject({ id: ids.apiKey, name: add.name, revokedAt: null });
        await exchange(['integrations.keys.revoke.professional'], () => ir.revokeOrthoIrKey(doctor(), ids.apiKey));
        expect(await exchange(['integrations.keys.secretary_forbidden'], () => fail(ir.orthoIrKeys(secretary())))).toMatchObject({ state: 'forbidden' });
    });

    it('searches the directory for a letter\'s recipient as a doctor («پزشکان همکار», decisions/0283)', async () => {
        const found = await exchange(['doctors.search.professional'], () => ir.searchOrthoIrDoctors(doctor(), 'مریم'));
        expect(found[0]).toMatchObject({ id: expect.any(String), name: expect.any(String) });
    });

    it('sends the clinician\'s busy times, times only (decisions/0350); a refusal is a ValidationError or forbidden', async () => {
        const feed = byName.get('busy.put.professional')!.body as ir.OrthoIrBusyFeed;
        await exchange(['busy.put.professional'], () => ir.sendOrthoIrBusy(doctor(), feed));
        const invalid = await exchange(['busy.put.invalid'], () => fail(ir.sendOrthoIrBusy(doctor(), byName.get('busy.put.invalid')!.body as ir.OrthoIrBusyFeed)));
        expect(invalid).toBeInstanceOf(ValidationError);
        expect(await exchange(['busy.put.secretary_forbidden'], () => fail(ir.sendOrthoIrBusy(secretary(), feed)))).toMatchObject({ state: 'forbidden' });
        // A machine refresh, not a person's change: never in the clinic's audit log.
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'ortho_ir.app_write').where('data', 'like', '%/busy%').execute()).toEqual([]);
    });

    it('covers every exchange in the contract the client calls', () => {
        // Exchanges marked `since` are Ortho.ir's new endpoints (pictures, consultations, cases,
        // tariffs, embed sites, CRM); they are checked on Ortho.ir's side until this client calls
        // them. The keys' exchanges are called since decisions/0039, the doctor's search since decisions/0283, the busy times since decisions/0350.
        const called = (e: Exchange) => !e.since || e.name.startsWith('integrations.keys.') || e.name.startsWith('busy.') || e.name === 'doctors.search.professional';
        expect([...covered].sort()).toEqual(contract.exchanges.filter(called).map((e) => e.name).sort());
    });
});
