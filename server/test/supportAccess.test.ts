import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { loadAuthUser } from '../src/domain/identity/users.js';
import { World } from './world.js';

/** «دسترسی موقت پشتیبانی»: an owner lets support look for hours; it sees, changes nothing, and ends (decisions/0123). */
describe('temporary support access', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const supportRow = () => db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 's.user_id', 's.role', 's.access_until', 's.is_active']).where('u.mobile', '=', '09189990000').where('s.clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();

    it('is given by the owner alone, for at most 72 hours, never to someone already on the staff', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/staff/support', { name: 'پشتیبان', mobile: '09189990000', hours: 73 })).status).toBe(422);
        expect((await owner.post('/settings/staff/support', { name: 'پشتیبان', mobile: '09120000002', hours: 2 })).status).toBe(422);
        expect((await owner.post('/settings/staff/support', { name: 'پشتیبان', mobile: '09189990000', hours: 2 })).status).toBe(303);
        const row = await supportRow();
        expect(row.role).toBe('support');
        expect(row.access_until!.getTime()).toBeGreaterThan(Date.now() + 7000_000);
        expect(row.access_until!.getTime()).toBeLessThan(Date.now() + 7300_000);
        const log = await db().selectFrom('audit_logs').select('action').where('action', '=', 'support.granted').execute();
        expect(log).toHaveLength(1);
        // The staff form cannot make support, and a role editor cannot widen it.
        expect((await owner.post('/settings/staff', { name: 'کسی', mobile: '09189990001', role: 'support' })).status).toBe(422);
        expect((await owner.put('/settings/roles/support/permissions', { permissions: ['patients.manage'] })).status).toBe(422);
        expect((await owner.put(`/settings/staff/${row.id}/permissions`, { granted: ['patients.manage'], revoked: [] })).status).toBe(422);
    });

    it('sees and changes nothing, and is gone once its time passes or the owner closes it', async () => {
        const row = await supportRow();
        const support = await loadAuthUser(row.user_id, w.clinicId);
        expect(support!.clinic!.role).toBe('support');
        expect(support!.can('patients.view')).toBe(true);
        expect(support!.can('patients.manage')).toBe(false);
        expect(support!.can('payments.record')).toBe(false);

        await db().updateTable('staff').set({ access_until: new Date(Date.now() - 1000) }).where('id', '=', row.id).execute();
        expect((await loadAuthUser(row.user_id, w.clinicId))!.clinic).toBeNull();

        const owner = await w.as(w.owner);
        await owner.post('/settings/staff/support', { name: 'پشتیبان', mobile: '09189990000', hours: 1 });
        expect((await loadAuthUser(row.user_id, w.clinicId))!.clinic?.role).toBe('support');
        expect((await (await w.as(w.otherOwner)).post(`/settings/staff/${row.id}/support/revoke`, {})).status).toBe(404);
        expect((await owner.post(`/settings/staff/${row.id}/support/revoke`, {})).status).toBe(303);
        expect((await loadAuthUser(row.user_id, w.clinicId))!.clinic).toBeNull();
    });
});
