import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { mergeWeek, pushOrthoIrWeeks, resetOrthoIrWeekSync, WEEK_REFRESH_MINUTES } from '../src/domain/ortho/orthoIrWeek.js';
import { startFakeCore } from './fakeCore.js';
import { startFakeOrthoIr } from './fakeOrthoIr.js';
import { World } from './world.js';

/**
 * The office week on Ortho.ir from the clinic's hours (decisions/0383, owner's decision 2026-12-17): the worker puts
 * the chosen clinician's weekly hours and the consultation length into Ortho.ir's scheduleConfig, keeps every other
 * shift and setting, and writes only on a change.
 */
describe('the office week to Ortho.ir', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let ir: Awaited<ReturnType<typeof startFakeOrthoIr>>;
    const KEY = 'oak_' + 'c'.repeat(40);
    const savedCore = { ...config.core };
    const coreSettings = config.core as { url: string; clientId: string; clientSecret: string };
    const base = { via: null, ends_at: null, pitch: '', plan: null, prices: [] };
    const doc = () => ir.api.professionals.get('doc-1')!.scheduleConfig as Record<string, unknown> & { weeklySchedule?: Array<{ day: string; isActive: boolean; shifts: Array<{ id: string; start: string; end: string; clinicId?: string }> }> };
    const puts = () => ir.api.calls.filter((c) => c.startsWith('PUT /schedule'));

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        ir = await startFakeOrthoIr(KEY);
        Object.assign(coreSettings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetPackageCatalog();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        core.api.modules = [
            { ...base, key: 'clinic', label: 'مطب کامل', state: 'active' },
            { ...base, key: 'ortho_ir', label: 'Ortho.ir', state: 'active' },
        ];
        resetModuleCache();
        const clinicianUser = (await db().selectFrom('staff').select('user_id').where('id', '=', w.clinicianStaffId).executeTakeFirstOrThrow()).user_id!;
        await db().updateTable('users').set({ platform_sub: 'sub-week-doc' }).where('id', '=', clinicianUser).execute();
        ir.api.people.set('sub-week-doc', { role: 'professional', of: 'doc-1' });
        await db().updateTable('clinics').set({ ortho_ir_clinician_id: w.clinicianStaffId }).where('id', '=', w.clinicId).execute();
        await db().deleteFrom('working_hours').where('clinic_id', '=', w.clinicId).where('owner_type', '=', 'staff').where('owner_id', '=', w.clinicianStaffId).execute();
        // Saturday 09:00–13:00 and 16:00–20:00, Monday 10:00–14:00 (JavaScript weekdays: Saturday 6, Monday 1).
        await db().insertInto('working_hours').values([
            { clinic_id: w.clinicId, owner_type: 'staff', owner_id: w.clinicianStaffId, weekday: 6, start_min: 540, end_min: 780 },
            { clinic_id: w.clinicId, owner_type: 'staff', owner_id: w.clinicianStaffId, weekday: 6, start_min: 960, end_min: 1200 },
            { clinic_id: w.clinicId, owner_type: 'staff', owner_id: w.clinicianStaffId, weekday: 1, start_min: 600, end_min: 840 },
        ]).execute();
    });
    beforeEach(() => {
        config.orthoIr.url = ir.url;
        config.orthoIr.appKey = KEY;
        ir.api.down = false;
        ir.api.calls.length = 0;
        resetOrthoIrWeekSync();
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

    it('writes the clinic hours as the office week, keeps the other settings, and writes again only on a change', async () => {
        const now = new Date();
        expect(await pushOrthoIrWeeks(now)).toBe(1);
        const week = doc().weeklySchedule!;
        expect(week.map((d) => d.day)[0]).toBe('شنبه');
        expect(week[0].shifts.map((s) => `${s.start}-${s.end}`)).toEqual(['09:00-13:00', '16:00-20:00']);
        expect(week[2]).toMatchObject({ day: 'دوشنبه', isActive: true });
        expect(week[1]).toMatchObject({ day: 'یکشنبه', isActive: false, shifts: [] });
        expect(doc()).toMatchObject({ maxDailyPatients: 12, isAcceptingNewPatients: true, availableDays: ['شنبه', 'دوشنبه'] });
        // Unchanged: compared after the refresh, nothing written.
        expect(await pushOrthoIrWeeks(new Date(now.getTime() + WEEK_REFRESH_MINUTES * 60_000))).toBe(0);
        expect(puts()).toHaveLength(1);
        // Within the refresh nothing is even asked.
        ir.api.calls.length = 0;
        expect(await pushOrthoIrWeeks(new Date(now.getTime() + 60_000))).toBe(0);
        expect(ir.api.calls).toEqual([]);
    });

    it("never touches the week of a doctor whose clinic does not run its calendar, or has no hours (owner's note 2026-12-17)", async () => {
        const typed = { availableDays: ['شنبه'], slotDurationMinutes: 30, maxDailyPatients: 12, isAcceptingNewPatients: true, weeklySchedule: [{ day: 'شنبه', isActive: true, shifts: [{ id: 'hand', start: '08:00', end: '10:00' }] }] };
        ir.api.professionals.get('doc-1')!.scheduleConfig = structuredClone(typed);
        // A lab doctor's clinic (web sign-up, the full clinic not taken).
        await db().updateTable('clinics').set({ app_first: 1 }).where('id', '=', w.clinicId).execute();
        core.api.modules = [
            { ...base, key: 'clinic', label: 'مطب کامل', state: 'available' },
            { ...base, key: 'ortho_ir', label: 'Ortho.ir', state: 'active' },
        ];
        resetModuleCache();
        expect(await pushOrthoIrWeeks()).toBe(0);
        expect(ir.api.calls).toEqual([]);
        await db().updateTable('clinics').set({ app_first: 0 }).where('id', '=', w.clinicId).execute();
        resetModuleCache();
        // The full clinic, but no hours set for the clinician.
        const hours = await db().selectFrom('working_hours').selectAll().where('clinic_id', '=', w.clinicId).where('owner_type', '=', 'staff').where('owner_id', '=', w.clinicianStaffId).execute();
        await db().deleteFrom('working_hours').where('clinic_id', '=', w.clinicId).where('owner_type', '=', 'staff').where('owner_id', '=', w.clinicianStaffId).execute();
        resetOrthoIrWeekSync();
        expect(await pushOrthoIrWeeks()).toBe(0);
        expect(doc()).toEqual(typed);
        await db().insertInto('working_hours').values(hours.map(({ id: _id, ...h }) => h)).execute();
    });

    it('never throws when Ortho.ir is down, and tries again on the next beat', async () => {
        ir.api.down = true;
        expect(await pushOrthoIrWeeks()).toBe(0);
        ir.api.down = false;
        ir.api.professionals.get('doc-1')!.scheduleConfig = { availableDays: [], slotDurationMinutes: 30, maxDailyPatients: 12, isAcceptingNewPatients: true };
        expect(await pushOrthoIrWeeks()).toBe(1);
    });
});

describe('mergeWeek', () => {
    const week = [[{ id: 'c7-0-1', start: '09:00', end: '12:00' }], [], [], [], [], [], []];
    it("keeps an affiliated clinic's shifts and another Ortho Clinic's, and replaces the doctor's hand-typed office shifts", () => {
        const current = {
            slotDurationMinutes: 20,
            maxDailyPatients: 8,
            isAcceptingNewPatients: true,
            notes: 'x',
            weeklySchedule: [{ day: 'شنبه', isActive: true, shifts: [
                { id: 'hand', start: '08:00', end: '10:00' },
                { id: 'aff', start: '17:00', end: '19:00', clinicId: 'cl-1', clinicName: 'لبخند' },
                { id: 'c9-0-1', start: '14:00', end: '16:00' },
                { id: 'c7-0-1', start: '07:00', end: '08:00' },
            ] }],
        };
        const next = mergeWeek(current, 7, week, 30) as typeof current;
        expect(next.weeklySchedule[0].shifts.map((s) => s.id)).toEqual(['aff', 'c9-0-1', 'c7-0-1']);
        expect(next.weeklySchedule[0].shifts[2].start).toBe('09:00');
        expect(next).toMatchObject({ slotDurationMinutes: 30, maxDailyPatients: 8, isAcceptingNewPatients: true, notes: 'x' });
    });
    it('a doctor with no config yet gets one with booking off', () => {
        expect(mergeWeek({}, 7, week, null)).toMatchObject({ slotDurationMinutes: 30, maxDailyPatients: 20, isAcceptingNewPatients: false });
    });
});
