import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { treatsPatients } from '../src/domain/clinic/setup.js';
import { World } from './world.js';

/** «پزشک» is the one who treats; the staff form asks the manager and, as a provider without a doctor's powers, an assistant (decisions/0205, 0312). */
describe('who treats patients', () => {
    let w: World;
    const flagOf = async (mobile: string) =>
        (await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 's.is_clinician']).where('u.mobile', '=', mobile).where('s.clinic_id', '=', w.clinicId).executeTakeFirstOrThrow());

    beforeAll(async () => {
        w = await World.build();
    });

    it('decides by role: the doctor always, the manager and an assistant by choice, others never', () => {
        expect(treatsPatients('clinician', false, null)).toBe(true);
        expect(treatsPatients('owner', true, null)).toBe(true);
        expect(treatsPatients('owner', false, null)).toBe(false);
        expect(treatsPatients('assistant', true, null)).toBe(true);
        expect(treatsPatients('assistant', false, null)).toBe(false);
        expect(treatsPatients('reception', true, null)).toBe(false);
        expect(treatsPatients('reception', true, 'clinician')).toBe(false);
    });

    it('makes an assistant a provider with earnings and a day, but no doctor (decisions/0312)', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/staff', { name: 'عکاس مطب', mobile: '09174333335', role: 'assistant', is_clinician: true })).status).toBe(303);
        const row = await flagOf('09174333335');
        expect(row.is_clinician).toBe(1);
        const u = await db().selectFrom('users').select('id').where('mobile', '=', '09174333335').executeTakeFirstOrThrow();
        const me = await w.user({ id: u.id, mobile: '09174333335' });
        expect(me.clinic).toMatchObject({ isProvider: true, isClinician: false });
    });

    it('keeps an old non-doctor who treats while the role stays the same', () => {
        expect(treatsPatients('assistant', true, 'assistant')).toBe(true);
    });

    it('makes a new doctor bookable without a second switch, and a receptionist never', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/staff', { name: 'دکتر مینا', mobile: '09174333333', role: 'clinician', title: 'متخصص ترمیمی', color: '#0f766e' })).status).toBe(303);
        expect((await flagOf('09174333333')).is_clinician).toBe(1);
        expect((await owner.post('/settings/staff', { name: 'منشی تازه', mobile: '09174333334', role: 'reception', is_clinician: true })).status).toBe(303);
        expect((await flagOf('09174333334')).is_clinician).toBe(0);
    });

    it('clears the mark when a doctor becomes a receptionist', async () => {
        const owner = await w.as(w.owner);
        const doctor = await flagOf('09174333333');
        expect((await owner.put(`/settings/staff/${doctor.id}`, { role: 'reception', is_clinician: true, is_active: true })).status).toBe(303);
        expect((await flagOf('09174333333')).is_clinician).toBe(0);
    });
});
