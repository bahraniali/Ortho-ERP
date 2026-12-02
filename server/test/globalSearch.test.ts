import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { setStaffExceptions } from '../src/domain/identity/permissions.js';
import { globalSearch } from '../src/domain/search/globalSearch.js';
import { createTask } from '../src/domain/tasks/tasks.js';
import { blindIndex, seal } from '../src/lib/crypto.js';
import { World, type Person } from './world.js';

/** Ctrl+K's global search (decisions/0274): each group only with its permission, in the session's clinic. */
describe('global search', () => {
    let w: World;
    let patient: number;
    let clinician: Person;
    const full = { clinicModule: true };
    const ids = (hits: Array<{ route_id: number }> | undefined) => (hits ?? []).map((h) => h.route_id);

    beforeAll(async () => {
        w = await World.build();
        await addStaff(await w.user(w.owner), { name: 'دکتر دوم', mobile: '09120000005', role: 'clinician' });
        clinician = { id: (await db().selectFrom('users').select('id').where('mobile', '=', '09120000005').executeTakeFirstOrThrow()).id, mobile: '09120000005' };
        const r = await db()
            .insertInto('patients')
            .values({ clinic_id: w.clinicId, first_name: 'نگار', last_name: 'جستجویی', mobile: '09351112233', file_no: 41, national_code: seal('0012345678'), national_code_hash: blindIndex('0012345678') })
            .executeTakeFirstOrThrow();
        patient = Number(r.insertId);
        await db().insertInto('patients').values({ clinic_id: w.otherClinicId, first_name: 'نگار', last_name: 'جستجویی', mobile: '09351112233' }).execute();
        await db().insertInto('leads').values([
            { clinic_id: w.clinicId, name: 'نگار متقاضی‌ای', mobile: '09359998877' },
            { clinic_id: w.otherClinicId, name: 'نگار متقاضی‌ای', mobile: '09359998877' },
        ]).execute();
        await createTask({ clinicId: w.clinicId, title: 'تماس با نگار', role: 'reception' });
        await createTask({ clinicId: w.clinicId, title: 'نگار برای مالی', role: 'finance' });
        await createTask({ clinicId: w.otherClinicId, title: 'نگار مطب دیگر' });
        await db().insertInto('payments').values([
            { clinic_id: w.clinicId, patient_id: patient, amount: 5_000_000, method: 'card', status: 'paid', tracking_code: '73519024' },
            { clinic_id: w.clinicId, patient_id: patient, amount: 2_000_000, method: 'pos', status: 'paid', reference: 'RF88112' },
        ]).execute();
    });

    it('finds patients, leads, the person’s own tasks and payments, each pointing at its page', async () => {
        const r = await globalSearch(await w.user(w.reception), 'نگار', full);
        expect(r.patients).toEqual([expect.objectContaining({ title: 'نگار جستجویی', file_no: 41, route: 'patients.show', route_id: patient })]);
        expect(r.leads).toEqual([expect.objectContaining({ title: 'نگار متقاضی‌ای', route: 'leads.show' })]);
        expect(r.tasks!.map((t) => t.title)).toEqual(['تماس با نگار']);
        expect(r.tasks![0].route).toBe('tasks.show');
        expect(r.payments).toEqual([]);
        const byCode = await globalSearch(await w.user(w.reception), '7351', full);
        expect(byCode.payments).toEqual([expect.objectContaining({ detail: '73519024', amount: 5_000_000, route: 'patients.show', route_id: patient })]);
        expect((await globalSearch(await w.user(w.reception), 'RF88112', full)).payments).toHaveLength(1);
        expect((await globalSearch(await w.user(w.reception), '519024', full)).payments).toEqual([]);
    });

    it('leaves out each group the person has no permission for', async () => {
        expect(Object.keys(await globalSearch(await w.user(w.owner), 'نگار', full)).sort()).toEqual(['leads', 'patients', 'payments', 'tasks']);
        expect(Object.keys(await globalSearch(await w.user(clinician), '7351', full)).sort()).toEqual(['leads', 'patients', 'tasks']);
        const assistant = await globalSearch(await w.user(w.assistant), '7351', full);
        expect(Object.keys(assistant).sort()).toEqual(['leads', 'patients', 'tasks']);
        const owner = await w.user(w.owner);
        const receptionStaff = (await db().selectFrom('staff').select('id').where('user_id', '=', w.reception.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await setStaffExceptions(owner, receptionStaff, { revoked: ['patients.view'] });
        const narrowed = await globalSearch(await w.user(w.reception), 'نگار', full);
        expect(Object.keys(narrowed)).toEqual(['tasks']);
        await setStaffExceptions(owner, receptionStaff, { revoked: [] });
        expect(Object.keys(await globalSearch(await w.user(w.reception), 'نگار', { clinicModule: false })).sort()).toEqual(['patients', 'payments']);
    });

    it('matches the national code only in full', async () => {
        const reception = await w.user(w.reception);
        expect(ids((await globalSearch(reception, '0012345678', full)).patients)).toEqual([patient]);
        expect(ids((await globalSearch(reception, '001234567', full)).patients)).toEqual([]);
        expect(ids((await globalSearch(reception, '12345678', full)).patients)).toEqual([]);
    });

    it('never returns another clinic’s rows', async () => {
        const other = await globalSearch(await w.user(w.otherOwner, w.otherClinicId), 'نگار', full);
        expect(other.patients!.every((p) => p.route_id !== patient)).toBe(true);
        expect(other.patients).toHaveLength(1);
        expect(other.leads).toHaveLength(1);
        expect(other.tasks!.map((t) => t.title)).toEqual(['نگار مطب دیگر']);
        expect((await globalSearch(await w.user(w.otherOwner, w.otherClinicId), '7351', full)).payments).toEqual([]);
    });

    it('answers over HTTP at route `search`, with the groups the session may see', async () => {
        const res = await (await w.as(w.assistant)).json('/search?q=' + encodeURIComponent('نگار')).expect(200);
        expect(Object.keys(res.body).sort()).toEqual(['leads', 'patients', 'tasks']);
        expect(res.body.patients[0]).toMatchObject({ route: 'patients.show', route_id: patient });
        expect((await (await w.as(w.finance)).json('/search?q=7351').expect(200)).body.payments).toHaveLength(1);
    });
});
