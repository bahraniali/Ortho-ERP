import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readStored } from '../src/domain/files/files.js';
import { listDocuments } from '../src/domain/patients/documents.js';
import { STARTER_DRUGS } from '../src/domain/prescriptions/drugs.js';
import { World } from './world.js';

/** «نسخهٔ دارو» (decisions/0334): the clinic's drug list and a doctor's prescription on the letterhead. */
describe('prescriptions', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('keeps the clinic’s own drug list, with the starter list added once', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/drugs/starter')).status).toBe(303);
        expect((await owner.post('/settings/drugs/starter')).status).toBe(303);
        const drugs = (await owner.page('/settings/drugs')).body.props.drugs as Array<{ id: number; name: string }>;
        expect(drugs).toHaveLength(STARTER_DRUGS.length);
        expect((await owner.post('/settings/drugs', { name: drugs[0]!.name })).body.errors).toHaveProperty('name');
        expect((await owner.put(`/settings/drugs/${drugs[0]!.id}`, { name: drugs[0]!.name, dose: 'هر ۱۲ ساعت', is_active: false })).status).toBe(303);
        const options = (await owner.json(`/patients/${await w.patient()}/prescriptions/new`)).body;
        expect(options.drugs.map((d: { id: number }) => d.id)).not.toContain(drugs[0]!.id);
        expect(options).toMatchObject({ can_prescribe: true, alerts: [] });
    });

    it('prints the doctor’s prescription on the letterhead, files it for the patient and seals its lines', async () => {
        const patient = await w.patient(w.clinicId, 'آرمان');
        const owner = await w.as(w.owner);
        expect((await owner.post(`/patients/${patient}/prescriptions`, { lines: [] })).status).toBe(422);
        const r = await owner.post(`/patients/${patient}/prescriptions`, { lines: [{ name: 'کپسول آموکسی‌سیلین ۵۰۰', dose: 'هر ۸ ساعت یک عدد', amount: '۲۰ عدد' }, { name: 'قرص <b>ژلوفن</b>', dose: '' }], note: 'پس از غذا' });
        expect(r.status).toBe(200);
        const doc = await db().selectFrom('documents').selectAll().where('id', '=', r.body.document_id).executeTakeFirstOrThrow();
        expect(doc).toMatchObject({ patient_id: patient, kind: 'prescription', source: 'system', title: 'نسخهٔ دارو' });
        const page = (await readStored(doc.file_path!)).toString();
        expect(page).toContain('کپسول آموکسی‌سیلین ۵۰۰');
        expect(page).toContain('قرص &lt;b&gt;ژلوفن&lt;/b&gt;');
        expect(page).toContain('دکتر سارا احمدی');
        expect(page).toContain('پس از غذا');
        const row = await db().selectFrom('prescriptions').selectAll().where('document_id', '=', doc.id).executeTakeFirstOrThrow();
        expect(row.items).not.toContain('آموکسی');
        expect((await listDocuments(w.clinicId, patient, { forPatient: true })).map((d) => d.id)).toContain(doc.id);
    });

    it('lets only a doctor of the clinic prescribe, and only for its own patients', async () => {
        const patient = await w.patient();
        expect((await (await w.as(w.assistant)).post(`/patients/${patient}/prescriptions`, { lines: [{ name: 'قرص استامینوفن ۵۰۰' }] })).status).toBe(403);
        expect((await (await w.as(w.reception)).post(`/patients/${patient}/prescriptions`, { lines: [{ name: 'قرص استامینوفن ۵۰۰' }] })).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).post(`/patients/${patient}/prescriptions`, { lines: [{ name: 'قرص استامینوفن ۵۰۰' }] })).status).toBe(404);
        expect(await db().selectFrom('prescriptions').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
    });
});
