import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { listNarrowing, patientFacts } from '../src/domain/patients/list.js';
import { searchPatients } from '../src/domain/patients/patients.js';
import { clinicTags, savePatientTags } from '../src/domain/patients/tags.js';
import { startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** The patients list as reception works it: ready filters, row facts and labels (decisions/0204). */
describe('patients list', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const ids = async (filter: Parameters<typeof listNarrowing>[1], tag: string | null = null) => (await searchPatients(w.clinicId, '', 1, undefined, await listNarrowing(w.clinicId, filter, tag))).data.map((p) => p.id);
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

    it('filters by treatment, debt, behind and lost, and shows each row\'s facts', async () => {
        const owner = await w.user(w.owner);
        const ortho = async (patient: number) => startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const fresh = await w.patient(w.clinicId, 'تازه');
        const behind = await w.patient(w.clinicId, 'عقب');
        const lost = await w.patient(w.clinicId, 'گم');
        const idle = await w.patient(w.clinicId, 'بی درمان');
        for (const p of [fresh, behind, lost]) await ortho(p);
        await db().updateTable('patient_treatments').set({ started_at: daysAgo(60) }).where('patient_id', '=', behind).execute();
        await db().updateTable('patient_treatments').set({ started_at: daysAgo(200) }).where('patient_id', '=', lost).execute();
        await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: idle, kind: 'charge', amount: 3_000_000, effect: 3_000_000, ref: 'test:list', occurred_at: new Date() }).execute();

        const treating = await ids('treating');
        expect(treating).toEqual(expect.arrayContaining([fresh, behind, lost]));
        expect(treating).not.toContain(idle);
        expect(await ids('debt')).toContain(idle);
        expect(await ids('behind')).toEqual(expect.arrayContaining([behind]));
        expect(await ids('behind')).not.toContain(lost);
        expect(await ids('lost')).toContain(lost);
        expect(await ids('lost')).not.toContain(fresh);

        const facts = await patientFacts(w.clinicId, [idle]);
        expect(facts.get(idle)).toMatchObject({ last_visit: null, next_visit: null, tags: [] });
        expect(facts.get(idle)!.balance).toBeGreaterThanOrEqual(3_000_000);
        const page = await (await w.as(w.reception)).get('/patients?filter=debt').set('X-Inertia', 'true');
        expect(page.status).toBe(200);
    });

    it('keeps labels per clinic and filters by them', async () => {
        const owner = await w.user(w.owner);
        const vip = await w.patient(w.clinicId, 'ویژه');
        await savePatientTags(owner, vip, { tags: ['VIP', 'همکار', 'VIP'] });
        expect((await patientFacts(w.clinicId, [vip])).get(vip)!.tags).toEqual(['VIP', 'همکار']);
        expect(await clinicTags(w.clinicId)).toEqual(expect.arrayContaining(['VIP', 'همکار']));
        expect(await ids(null, 'VIP')).toEqual([vip]);
        await expect(savePatientTags(owner, vip, { tags: Array.from({ length: 9 }, (_, i) => `t${i}`) })).rejects.toBeInstanceOf(ValidationError);
        const foreign = await w.patient(w.otherClinicId, 'غریبه');
        await expect(savePatientTags(owner, foreign, { tags: ['x'] })).rejects.toMatchObject({ status: 404 });
        expect(await clinicTags(w.otherClinicId)).toEqual([]);
        await savePatientTags(owner, vip, { tags: [] });
        expect(await ids(null, 'VIP')).toEqual([]);
    });
});

/** Seeing a patient without leaving the page: recent patients and the calendar's glance (decisions/0204). */
describe('quick access to patients', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('lists the person\'s own recent patients and gives a glance that is audited', async () => {
        const reception = await w.as(w.reception);
        const a = await w.patient(w.clinicId, 'اول');
        const b = await w.patient(w.clinicId, 'دوم');
        expect((await reception.get(`/patients/${a}`)).status).toBe(200);
        const glance = await reception.get(`/patients/${b}/glance`);
        expect(glance.status).toBe(200);
        expect(glance.body).toMatchObject({ patient: { id: b }, facts: { balance: 0, tags: [] }, bundles: [], upcoming: [] });
        const recent = (await reception.get('/patients/recent')).body as Array<{ id: number }>;
        expect(recent.map((p) => p.id).slice(0, 2)).toEqual([b, a]);
        expect((await (await w.as(w.owner)).get('/patients/recent')).body.map((p: { id: number }) => p.id)).not.toContain(b);
        const views = await db().selectFrom('audit_logs').select('data').where('action', '=', 'patient.viewed').where('subject_id', '=', b).execute();
        expect(views.length).toBe(1);
        expect((await (await w.as(w.otherOwner)).get(`/patients/${b}/glance`)).status).toBe(404);
    });
});
