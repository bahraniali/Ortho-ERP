import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { blindIndex, seal } from '../src/lib/crypto.js';
import { World } from './world.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

/** The clinic's full data export and the public terms (decisions/0015). */
describe('export and terms', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    async function download() {
        const owner = await w.as(w.owner);
        const res = await owner.get('/settings/export/download').buffer(true).parse((r, cb) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
        return { res, files: res.status === 200 ? unzipSync(new Uint8Array(res.body as Buffer)) : {} };
    }

    it('gives the owner every table and file of the clinic, decrypted, and nothing of others', async () => {
        const mine = await w.patient();
        await db().updateTable('patients').set({ national_code: seal('0012345678'), national_code_hash: blindIndex('0012345678'), notes: seal('یادداشت محرمانه') }).where('id', '=', mine).execute();
        await w.patient(w.otherClinicId, 'بیمار دیگر');
        const doc = await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, mine, { kind: 'opg' }, PNG);

        const { res, files } = await download();
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('application/zip');
        const patients = JSON.parse(strFromU8(files['data/patients.json'])) as Array<Record<string, unknown>>;
        expect(patients.every((p) => p.clinic_id === w.clinicId)).toBe(true);
        expect(patients.find((p) => p.id === mine)).toMatchObject({ national_code: '0012345678', notes: 'یادداشت محرمانه' });
        expect(patients[0]).not.toHaveProperty('national_code_hash');
        expect(Buffer.from(files[`files/p${mine}/${doc}.png`]).equals(PNG)).toBe(true);
        expect(files['data/import_batches.json']).toBeUndefined();
        expect(strFromU8(files['files.csv'])).toContain(`files/p${mine}/${doc}.png`);
        expect(JSON.parse(strFromU8(files['manifest.json']))).toMatchObject({ format: 'ortho-clinic-backup', kind: 'full', encryption: null, files: { count: 1 } });
        const staff = JSON.parse(strFromU8(files['data/staff_users.json'])) as Array<Record<string, unknown>>;
        expect(staff.some((u) => 'password_hash' in u)).toBe(false);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'clinic.exported').executeTakeFirst()).toBeTruthy();
    });

    it('is the owner\'s only, and the terms are public', async () => {
        expect((await (await w.as(w.reception)).get('/settings/export/download')).status).toBe(403);
        // settings.manage handed to a non-owner is not enough (security audit 2026-11-09).
        const { setStaffExceptions } = await import('../src/domain/identity/permissions.js');
        const receptionStaff = (await db().selectFrom('staff').select('id').where('user_id', '=', w.reception.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await setStaffExceptions(await w.user(w.owner), receptionStaff, { granted: ['settings.manage'] });
        expect((await (await w.as(w.reception)).get('/settings/export/download')).status).toBe(403);
        await setStaffExceptions(await w.user(w.owner), receptionStaff, {});
        const terms = await (await w.as(w.reception)).page('/terms');
        expect(terms.body.component).toBe('Legal');
        expect(terms.body.props.sections.length).toBeGreaterThan(0);
    });
});
