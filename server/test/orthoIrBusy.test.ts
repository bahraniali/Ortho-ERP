import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { BUSY_DAYS, busyFeed, pushBusyTimes, REFRESH_MINUTES } from '../src/domain/ortho/orthoIrBusy.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { zonedInstant } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { startFakeOrthoIr } from './fakeOrthoIr.js';
import { nextWeekday, World } from './world.js';

/**
 * The clinic's busy times to Ortho.ir (decisions/0350, owner's decision 2026-11-15): the worker sends the chosen
 * clinician's busy intervals (times only) when the calendar changed or the refresh is due, acting as that clinician,
 * and tolerates an Ortho.ir that is down or does not have the endpoint yet.
 */
describe('busy times to Ortho.ir', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let ir: Awaited<ReturnType<typeof startFakeOrthoIr>>;
    const KEY = 'oak_' + 'b'.repeat(40);
    const savedCore = { ...config.core };
    const coreSettings = config.core as { url: string; clientId: string; clientSecret: string };
    const base = { via: null, ends_at: null, pitch: '', plan: null, prices: [] };
    const setOrthoIr = (state: 'active' | 'available') => {
        core.api.modules = [
            { ...base, key: 'clinic', label: 'مطب کامل', state: 'active' },
            { ...base, key: 'ortho_ir', label: 'Ortho.ir', state },
        ];
        resetModuleCache();
    };
    const day = nextWeekday(6);
    const at = (hhmm: string) => zonedInstant(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
    const feedKey = () => `doc-1/clinic-${w.clinicId}`;
    const sent = () => ir.api.busy.get(feedKey());
    const busyCalls = () => ir.api.calls.filter((c) => c.startsWith('PUT /busy'));

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        ir = await startFakeOrthoIr(KEY);
        Object.assign(coreSettings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetPackageCatalog();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        setOrthoIr('active');
        ir.api.people.set('sub-owner', { role: 'professional', of: 'doc-1' });
        await db().updateTable('clinics').set({ ortho_ir_clinician_id: w.clinicianStaffId }).where('id', '=', w.clinicId).execute();
        const desk = await w.user(w.reception);
        await bookAppointment(desk, { patient_id: await w.patient(w.clinicId, 'نرگس احمدی'), appointment_type_id: await w.typeId('consult'), day, start: '10:00', clinician_id: w.clinicianStaffId });
    });
    beforeEach(async () => {
        config.orthoIr.url = ir.url;
        config.orthoIr.appKey = KEY;
        ir.api.down = false;
        ir.api.hasBusy = true;
        ir.api.calls.length = 0;
        await db().updateTable('clinics').set({ ortho_ir_busy_hash: null, ortho_ir_busy_at: null }).execute();
    });
    afterAll(async () => {
        Object.assign(coreSettings, savedCore);
        config.orthoIr.url = '';
        config.orthoIr.appKey = '';
        resetPackageCatalog();
        resetModuleCache();
        await core.close();
        await ir.close();
    });

    it('sends the clinician\'s booked visits, leave and closures as times only, never Ortho.ir\'s own visits or other clinics', async () => {
        const now = new Date();
        // Leave of the clinician and a clinic closure (an afternoon), another doctor's nothing, the other clinic's nothing.
        await db().insertInto('schedule_blocks').values({ clinic_id: w.clinicId, owner_type: 'staff', owner_id: w.clinicianStaffId, starts_at: at('12:00'), ends_at: at('13:00'), reason: 'مرخصی', created_by: null }).execute();
        await db().insertInto('schedule_blocks').values({ clinic_id: w.clinicId, owner_type: 'clinic', owner_id: null, starts_at: at('12:30'), ends_at: at('14:00'), reason: 'تعطیل', created_by: null }).execute();
        await db().insertInto('schedule_blocks').values({ clinic_id: w.otherClinicId, owner_type: 'clinic', owner_id: null, starts_at: at('16:00'), ends_at: at('17:00'), reason: 'x', created_by: null }).execute();
        // A visit Ortho.ir itself booked into the clinic: Ortho.ir already holds that time, so it must not block itself.
        const desk = await w.user(w.reception);
        const own = await bookAppointment(desk, { patient_id: await w.patient(w.clinicId, 'لیلا'), appointment_type_id: await w.typeId('consult'), day, start: '11:00', clinician_id: w.clinicianStaffId });
        await db().insertInto('external_visits').values({ clinic_id: w.clinicId, source: 'ortho_ir', external_id: 'appt-own', lead_code: null, name: 'لیلا', phone: null, starts_at: at('11:00'), ends_at: at('11:30'), status: 'confirmed', lead_id: null, block_id: null, appointment_id: own.id }).execute();

        expect(await pushBusyTimes(now)).toBe(1);
        const feed = sent()!;
        const consultEnd = (await db().selectFrom('appointments').select('ends_at').where('clinic_id', '=', w.clinicId).where('starts_at', '=', at('10:00')).executeTakeFirstOrThrow()).ends_at;
        expect(feed.busy).toEqual([
            { start: at('10:00').toISOString(), end: consultEnd.toISOString() },
            { start: at('12:00').toISOString(), end: at('14:00').toISOString() },
        ]);
        expect(new Date(feed.until).getTime() - new Date(feed.from).getTime()).toBe(BUSY_DAYS * 86_400_000);
        expect(JSON.stringify(feed)).not.toMatch(/نرگس|لیلا|patient/);
        expect(busyCalls()).toEqual(['PUT /busy sub-owner']);
        // A machine refresh is not a person's change: no `ortho_ir.app_write` row for it.
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'ortho_ir.app_write').execute()).toEqual([]);
        await db().deleteFrom('external_visits').execute();
        await db().deleteFrom('schedule_blocks').execute();
        await db().deleteFrom('appointments').where('id', '=', own.id).execute();
    });

    it('sends again only when the calendar changed or the refresh is due', async () => {
        const now = new Date();
        expect(await pushBusyTimes(now)).toBe(1);
        expect(await pushBusyTimes(new Date(now.getTime() + 60_000))).toBe(0);
        const block = await db().insertInto('schedule_blocks').values({ clinic_id: w.clinicId, owner_type: 'staff', owner_id: w.clinicianStaffId, starts_at: at('15:00'), ends_at: at('16:00'), reason: null, created_by: null }).executeTakeFirstOrThrow();
        expect(await pushBusyTimes(new Date(now.getTime() + 2 * 60_000))).toBe(1);
        expect(sent()!.busy).toContainEqual({ start: at('15:00').toISOString(), end: at('16:00').toISOString() });
        expect(await pushBusyTimes(new Date(now.getTime() + (2 + REFRESH_MINUTES) * 60_000))).toBe(1);
        await db().deleteFrom('schedule_blocks').where('id', '=', Number(block.insertId)).execute();
    });

    it('sends nothing without the module, a chosen clinician or Ortho.ir\'s address', async () => {
        setOrthoIr('available');
        expect(await pushBusyTimes()).toBe(0);
        setOrthoIr('active');
        config.orthoIr.appKey = '';
        expect(await pushBusyTimes()).toBe(0);
        config.orthoIr.appKey = KEY;
        await db().updateTable('clinics').set({ ortho_ir_clinician_id: null }).where('id', '=', w.clinicId).execute();
        expect(await pushBusyTimes()).toBe(0);
        await db().updateTable('clinics').set({ ortho_ir_clinician_id: w.clinicianStaffId }).where('id', '=', w.clinicId).execute();
        expect(busyCalls()).toEqual([]);
    });

    it('tolerates an Ortho.ir without the endpoint: backs off until the refresh, then asks again', async () => {
        ir.api.hasBusy = false;
        const now = new Date();
        expect(await pushBusyTimes(now)).toBe(0);
        expect(await pushBusyTimes(new Date(now.getTime() + 60_000))).toBe(0);
        expect(busyCalls()).toHaveLength(1);
        ir.api.hasBusy = true;
        expect(await pushBusyTimes(new Date(now.getTime() + REFRESH_MINUTES * 60_000))).toBe(1);
    });

    it('tries again on the next tick while Ortho.ir is down', async () => {
        ir.api.down = true;
        const now = new Date();
        expect(await pushBusyTimes(now)).toBe(0);
        ir.api.down = false;
        expect(await pushBusyTimes(new Date(now.getTime() + 60_000))).toBe(1);
    });

    it('builds the feed from the clinic\'s own rows only', async () => {
        const feed = await busyFeed(w.otherClinicId, w.clinicianStaffId, new Date());
        expect(feed).toMatchObject({ feed: `clinic-${w.otherClinicId}`, busy: [] });
    });
});
