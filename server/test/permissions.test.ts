import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { PERMISSIONS } from '../src/domain/identity/roles.js';
import { clinicRoles, setRolePermissions, setStaffExceptions, staffExceptions } from '../src/domain/identity/permissions.js';
import { World } from './world.js';

/** Customizable permissions: each clinic's roles and each person's exceptions (decisions/0045). */
describe('customizable permissions', () => {
    let w: World;
    let patient: number;
    let service: number;
    const staffOf = async (userId: number, clinicId: number) => (await db().selectFrom('staff').select('id').where('user_id', '=', userId).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow()).id;
    const startTreatment = async (who: Parameters<World['as']>[0]) => (await (await w.as(who)).post(`/patients/${patient}/treatments`, { service_id: service, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' }, zero_price_ok: true })).status;

    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        service = await w.serviceId('ortho_fixed');
    });

    it('starts reception without starting or stopping treatments (owner\'s decision 2026-10-30)', async () => {
        expect(await startTreatment(w.reception)).toBe(403);
        const reception = (await clinicRoles(w.clinicId)).find((r) => r.role === 'reception')!;
        expect(reception).toMatchObject({ customized: false, editable: true });
        expect(reception.permissions).not.toContain('treatments.manage');
    });

    it('lets the owner change a role for this clinic only, and go back to the starter list', async () => {
        const owner = await w.user(w.owner);
        await setRolePermissions(owner, 'reception', ['patients.view', 'patients.manage', 'treatments.manage', 'appointments.view']);
        expect(await startTreatment(w.reception)).toBe(303);
        expect((await (await w.as(w.reception)).page('/payments')).status).toBe(403);
        expect((await clinicRoles(w.otherClinicId)).find((r) => r.role === 'reception')!.customized).toBe(false);
        const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'permissions.role_changed').executeTakeFirstOrThrow();
        expect(readJson(audit.data, {})).toMatchObject({ role: 'reception', added: ['treatments.manage'], removed: ['stages.work', 'appointments.manage', 'visits.seat', 'tasks.view', 'tasks.manage', 'doctors.performance', 'app.messages', 'offers.manage', 'payments.record', 'inventory.use', 'labwork.manage'] });
        await setRolePermissions(owner, 'reception', null);
        expect(await startTreatment(w.reception)).toBe(403);
        expect((await (await w.as(w.reception)).page('/payments')).status).toBe(200);
    });

    it('gives one person more or less than their role', async () => {
        const owner = await w.user(w.owner);
        const assistantStaff = await staffOf(w.assistant.id, w.clinicId);
        await setStaffExceptions(owner, assistantStaff, { granted: ['payments.record'], revoked: ['patients.view'] });
        const assistant = await w.as(w.assistant);
        expect((await assistant.page('/payments')).status).toBe(200);
        expect((await assistant.page('/patients')).status).toBe(403);
        expect((await staffExceptions(w.clinicId)).get(assistantStaff)).toEqual({ granted: ['payments.record'], revoked: ['patients.view'] });
        await setStaffExceptions(owner, assistantStaff, {});
        expect((await assistant.page('/patients')).status).toBe(200);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'permissions.staff_changed').execute()).toHaveLength(2);
    });

    it('keeps the owner whole and nobody changes their own access', async () => {
        const owner = await w.user(w.owner);
        await expect(setRolePermissions(owner, 'owner', [])).rejects.toMatchObject({ errors: { role: expect.any(String) } });
        await expect(setStaffExceptions(owner, w.clinicianStaffId, { revoked: ['patients.view'] })).rejects.toMatchObject({ errors: { staff: expect.any(String) } });
        await expect(setRolePermissions(owner, 'reception', ['no.such'])).rejects.toMatchObject({ errors: { permissions: expect.any(String) } });
        await expect(setStaffExceptions(owner, await staffOf(w.finance.id, w.clinicId), { granted: ['tasks.view'], revoked: ['tasks.view'] })).rejects.toMatchObject({ errors: { permissions: expect.any(String) } });
    });

    it('stops a manager from handing out what they do not hold, or making an owner', async () => {
        const owner = await w.user(w.owner);
        const receptionStaff = await staffOf(w.reception.id, w.clinicId);
        await setStaffExceptions(owner, receptionStaff, { granted: ['staff.manage'] });
        const manager = await w.user(w.reception);
        expect(manager.can('staff.manage')).toBe(true);
        const finance = await staffOf(w.finance.id, w.clinicId);
        await expect(setStaffExceptions(manager, finance, { granted: ['settings.manage'] })).rejects.toMatchObject({ errors: { permissions: expect.any(String) } });
        await setStaffExceptions(manager, finance, { granted: ['patients.manage'] });
        await expect(setStaffExceptions(manager, receptionStaff, { granted: ['settings.manage'] })).rejects.toMatchObject({ errors: { staff: expect.any(String) } });
        const desk = await w.as(w.reception);
        expect((await desk.put(`/settings/staff/${finance}`, { role: 'owner' })).status).toBe(422);
        expect((await desk.put(`/settings/staff/${w.clinicianStaffId}`, { role: 'owner', is_active: false })).status).toBe(422);
        expect((await desk.post('/settings/staff', { name: 'مدیر تازه', mobile: '09125550000', role: 'owner' })).status).toBe(422);
        expect((await db().selectFrom('staff').select('role').where('id', '=', finance).executeTakeFirstOrThrow()).role).toBe('finance');
    });

    it('keeps a delegated manager from raising anyone, themselves included, through «همکاران» (security audit 2026-11-09)', async () => {
        const owner = await w.user(w.owner);
        const receptionStaff = await staffOf(w.reception.id, w.clinicId);
        await setStaffExceptions(owner, receptionStaff, { granted: ['staff.manage'] });
        const desk = await w.as(w.reception);
        // Their own role: refused, whatever it would give.
        expect((await desk.put(`/settings/staff/${receptionStaff}`, { role: 'finance' })).status).toBe(422);
        expect((await db().selectFrom('staff').select('role').where('id', '=', receptionStaff).executeTakeFirstOrThrow()).role).toBe('reception');
        // A new colleague, or a colleague moved, with permissions the manager lacks: refused.
        expect((await desk.post('/settings/staff', { name: 'حسابدار تازه', mobile: '09125550001', role: 'finance' })).status).toBe(422);
        expect(await db().selectFrom('users').select('id').where('mobile', '=', '09125550001').executeTakeFirst()).toBeUndefined();
        const finance = await staffOf(w.finance.id, w.clinicId);
        expect((await desk.put(`/settings/staff/${finance}`, { role: 'clinician' })).status).toBe(422);
        // Setting the password of a colleague who can do more is signing in as them: refused.
        expect((await desk.put(`/settings/staff/${finance}`, { role: 'finance', password: 'take-over-123' })).status).toBe(422);
        // The owner still does all of it.
        const boss = await w.as(w.owner);
        expect([302, 303]).toContain((await boss.put(`/settings/staff/${finance}`, { role: 'finance', password: 'set-by-owner-1' })).status);
    });

    it('never reaches another clinic\'s people', async () => {
        const other = await w.user(w.otherOwner, w.otherClinicId);
        await expect(setStaffExceptions(other, await staffOf(w.finance.id, w.clinicId), { granted: ['tasks.view'] })).rejects.toMatchObject({ status: 404 });
    });

    it('edits roles and people from «همکاران مطب»', async () => {
        const owner = await w.as(w.owner);
        const page = await owner.page('/settings/staff');
        expect(page.status).toBe(200);
        expect(page.body.props.roleAccess.find((r: { role: string }) => r.role === 'owner')).toMatchObject({ editable: false });
        // The editor offers every permission there is.
        expect(page.body.props.permissionGroups.flatMap((g: { permissions: unknown[] }) => g.permissions)).toHaveLength(PERMISSIONS.length);
        expect((await owner.put('/settings/roles/finance/permissions', { permissions: ['patients.view', 'payments.record'] })).status).toBe(303);
        expect((await (await w.as(w.finance)).page('/payments')).status).toBe(200);
        expect((await owner.put('/settings/roles/finance/permissions', { reset: true })).status).toBe(303);
        expect((await owner.put('/settings/roles/owner/permissions', { permissions: [] })).status).toBe(422);
        const finance = await staffOf(w.finance.id, w.clinicId);
        expect((await owner.put(`/settings/staff/${finance}/permissions`, { granted: [], revoked: ['payments.review'] })).status).toBe(303);
        expect((await (await w.as(w.finance)).post('/payments/1/review', { approve: true })).status).toBe(403);
        expect((await (await w.as(w.assistant)).put(`/settings/staff/${finance}/permissions`, { granted: ['settings.manage'] })).status).toBe(403);
    });

    it('lets only tasks.manage write tasks for others (decisions/0046)', async () => {
        expect((await (await w.as(w.assistant)).post('/tasks', { title: 'پیگیری' })).status).toBe(403);
        const r = await (await w.as(w.reception)).post('/tasks', { title: 'پیگیری' });
        expect(r.status, JSON.stringify(r.body)).toBe(303);
    });
});
