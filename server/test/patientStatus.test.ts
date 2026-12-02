import { beforeAll, describe, expect, it } from 'vitest';
import { clinicGaps } from '../src/domain/completion/gaps.js';
import { db } from '../src/db/index.js';
import { searchPatients } from '../src/domain/patients/patients.js';
import { startableServices, startTreatment } from '../src/domain/services/store.js';
import { blindIndex } from '../src/lib/crypto.js';
import { World } from './world.js';

/** «مراجعه‌کننده» or «بیمار»: the file number comes with the first real treatment (decisions/0135). */
describe('consultee or patient', () => {
    let w: World;
    const fileNo = async (id: number) => (await db().selectFrom('patients').select(['file_no', 'became_patient_at']).where('id', '=', id).executeTakeFirstOrThrow());
    const ortho = async () => ({ service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });

    beforeAll(async () => {
        w = await World.build();
    });

    it('stays a consultee through the consultation and becomes a patient at the treatment, once', async () => {
        const owner = await w.user(w.owner);
        const a = await w.patient(w.clinicId, 'مشاوره فقط');
        const b = await w.patient(w.clinicId, 'درمان شده');
        await startTreatment(owner, a, { service_id: await w.serviceId('consultation'), form: {} });
        expect(await fileNo(a)).toEqual({ file_no: null, became_patient_at: null });

        await startTreatment(owner, b, await ortho());
        const first = await fileNo(b);
        expect(first.file_no).toBeGreaterThan(0);
        expect(first.became_patient_at).toBeInstanceOf(Date);

        await startTreatment(owner, a, await ortho());
        expect((await fileNo(a)).file_no).toBe(first.file_no! + 1);
        // A second treatment keeps the number.
        await startTreatment(owner, b, { service_id: await w.serviceId('consultation'), form: {} });
        expect((await fileNo(b)).file_no).toBe(first.file_no);
    });

    it('lists patients and consultees apart and finds a patient by file number', async () => {
        const owner = await w.user(w.owner);
        const c = await w.patient(w.clinicId, 'متقاضی تازه');
        const d = await w.patient(w.clinicId, 'بیمار شماره‌دار');
        await startTreatment(owner, d, await ortho());
        const { file_no } = await fileNo(d);
        const ids = async (kind?: 'patients' | 'consultees', q = '') => (await searchPatients(w.clinicId, q, 1, kind)).data.map((p) => p.id);
        expect(await ids('consultees')).toContain(c);
        expect(await ids('consultees')).not.toContain(d);
        expect(await ids('patients')).toContain(d);
        expect(await ids('patients')).not.toContain(c);
        expect(await ids(undefined, String(file_no))).toContain(d);
    });

    it('asks a consultee for no national code', async () => {
        const owner = await w.user(w.owner);
        const e = await w.patient(w.clinicId, 'بی‌کدملی مشاوره');
        await startTreatment(owner, e, { service_id: await w.serviceId('consultation'), form: {} });
        const details = (await clinicGaps(w.clinicId)).filter((g) => g.type === 'patient_details' && g.patient.id === e);
        expect(details).toEqual([]);
        await startTreatment(owner, e, await ortho());
        expect((await clinicGaps(w.clinicId)).some((g) => g.type === 'patient_details' && g.patient.id === e)).toBe(true);
    });

    it('lists only patients, and counts consultees for «متقاضیان» (decisions/0235)', async () => {
        const page = await (await w.as(w.owner)).page('/patients?kind=consultees');
        expect(page.status).toBe(200);
        expect(page.body.props.kinds).toBeUndefined();
        expect(page.body.props.patients.data.every((p: { file_no: number | null }) => p.file_no !== null)).toBe(true);
        expect(page.body.props.consultees).toBeGreaterThan(0);
    });

    it('takes the national code at «تشکیل پرونده کامل» and refuses a wrong or taken one', async () => {
        const owner = await w.user(w.owner);
        const services = await startableServices(w.clinicId);
        expect(services.find((x) => x.name && x.makes_patient === false)).toBeTruthy();
        const f = await w.patient(w.clinicId, 'کدملی تازه');
        await expect(startTreatment(owner, f, { ...(await ortho()), national_code: '123' })).rejects.toMatchObject({ errors: { national_code: expect.any(String) } });
        expect((await fileNo(f)).file_no).toBeNull();
        const g = await w.patient(w.clinicId, 'کدملی دیگری');
        await db().updateTable('patients').set({ national_code_hash: blindIndex('0012345679') }).where('id', '=', g).execute();
        await expect(startTreatment(owner, f, { ...(await ortho()), national_code: '0012345679' })).rejects.toMatchObject({ errors: { national_code: expect.any(String) } });
        await startTreatment(owner, f, { ...(await ortho()), national_code: '۰۰۸۴۵۷۵۹۴۸' });
        const row = await db().selectFrom('patients').select(['national_code_hash', 'file_no']).where('id', '=', f).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ national_code_hash: blindIndex('0084575948'), file_no: expect.any(Number) });
    });
});
