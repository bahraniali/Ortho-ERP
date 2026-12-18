import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, sql } from '../src/db/index.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { signAppToken } from '../src/http/appApi.js';
import { World } from './world.js';

/**
 * Sibling-safe app links (decisions/0389): one app account per patient record of a clinic, never "the first row" of
 * several, and a warning before linking a second record on one mobile.
 */
let w: World;
beforeAll(async () => {
    w = await World.build();
    fakeLab.reset();
});

const SECRET = 'test-lab-secret';
const bridge = (account: number, extra: { clinic_patient_id?: number } = {}) =>
    request(w.app).get('/api/app/v1/people').set('Authorization', `Bearer ${signAppToken({ clinic_id: w.clinicId, account_id: account, mobile: '09350000000', ...extra }, SECRET)}`);
const linkOf = (id: number) => db().selectFrom('patients').select(['app_account_id', 'app_link_conflict']).where('id', '=', id).executeTakeFirstOrThrow();

describe('linking two children of one parent', () => {
    it('warns before linking, and refuses an account another record already holds instead of writing over it', async () => {
        const sara = await w.patient(w.clinicId, 'سارا');
        const ali = await w.patient(w.clinicId, 'علی');
        const owner = await w.as(w.owner);
        expect((await owner.page(`/patients/${ali}`).expect(200)).body.props.app_siblings).toEqual([]);
        await owner.post(`/patients/${sara}/app`, { treatment_type: 'fixed' }).expect(303);
        const saras = (await linkOf(sara)).app_account_id!;

        // «این شماره برای … هم اپ دارد»: names from this clinic only.
        expect((await owner.page(`/patients/${ali}`).expect(200)).body.props.app_siblings).toEqual(['سارا کریمی']);
        const other = await w.patient(w.otherClinicId, 'غریبه');
        expect((await (await w.as(w.otherOwner)).page(`/patients/${other}`).expect(200)).body.props.app_siblings).toEqual([]);

        // The fake lab still keys accounts by mobile, as the lab did: it hands Ali Sara's account. Refused, nothing written.
        const refused = await owner.post(`/patients/${ali}/app`, { treatment_type: 'fixed' });
        expect(refused.status).toBe(422);
        expect(refused.body.errors._).toContain('سارا کریمی');
        expect(await linkOf(ali)).toEqual({ app_account_id: null, app_link_conflict: 0 });
        expect(await linkOf(sara)).toEqual({ app_account_id: saras, app_link_conflict: 0 });
        const logged = await db().selectFrom('audit_logs').select('data').where('action', '=', 'app.attach_conflict').where('subject_id', '=', ali).execute();
        expect(logged).toHaveLength(1);

        // The bridge finds Sara for her account, and only her when the token names her record.
        expect((await bridge(saras).expect(200)).body.people[0]).toMatchObject({ id: sara, attached: true });
        expect((await bridge(saras, { clinic_patient_id: sara }).expect(200)).body.people[0].id).toBe(sara);
        expect((await bridge(saras, { clinic_patient_id: ali })).status).toBe(404);
    });

    it('keeps one record per account with a unique key', async () => {
        const a = await w.patient(w.clinicId, 'یک');
        const b = await w.patient(w.clinicId, 'دو');
        await db().updateTable('patients').set({ app_account_id: 9101 }).where('id', '=', a).execute();
        await expect(db().updateTable('patients').set({ app_account_id: 9101 }).where('id', '=', b).execute()).rejects.toMatchObject({ errno: 1062 });
        // Another clinic may hold the same lab account number for its own record.
        const c = await w.patient(w.otherClinicId, 'سه');
        await db().updateTable('patients').set({ app_account_id: 9101 }).where('id', '=', c).execute();
    });
});

describe('links already shared before the unique key (migration 0321)', () => {
    it('marks every record of a shared account, keeps every link, and lets none of them in until staff detach', async () => {
        const first = await w.patient(w.clinicId, 'اول');
        const second = await w.patient(w.clinicId, 'دوم');
        const alone = await w.patient(w.clinicId, 'تنها');
        // The data as it was before the migration: no key, two records on one account.
        await sql`ALTER TABLE patients DROP INDEX patients_app_link`.execute(db());
        await db().updateTable('patients').set({ app_account_id: 9201, app_link_conflict: 0 }).where('id', 'in', [first, second]).execute();
        await db().updateTable('patients').set({ app_account_id: 9202, app_link_conflict: 0 }).where('id', '=', alone).execute();
        const migration = fs.readFileSync(path.join(import.meta.dirname, '../migrations/0321_app_link_per_patient.sql'), 'utf8');
        for (const statement of migration.replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await sql.raw(statement).execute(db());

        expect(await linkOf(first)).toEqual({ app_account_id: 9201, app_link_conflict: first });
        expect(await linkOf(second)).toEqual({ app_account_id: 9201, app_link_conflict: second });
        expect(await linkOf(alone)).toEqual({ app_account_id: 9202, app_link_conflict: 0 });
        // No arbitrary first row: the shared account signs no one in; the sound one still does.
        expect((await bridge(9201)).body).toEqual({ message: 'not_attached' });
        expect((await bridge(9202).expect(200)).body.people[0].id).toBe(alone);

        // Staff see it on the record, detach, and the record is clean again.
        const owner = await w.as(w.owner);
        expect((await owner.page(`/patients/${first}`).expect(200)).body.props.patient.app_link_conflict).toBe(first);
        await owner.delete(`/patients/${first}/app`).expect(303);
        expect(await linkOf(first)).toEqual({ app_account_id: null, app_link_conflict: 0 });
    });
});
