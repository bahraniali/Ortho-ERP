import { beforeAll, describe, expect, it } from 'vitest';
import { documentFile, listDocuments } from '../src/domain/patients/documents.js';
import { World } from './world.js';

/** A note written with a pen on the clinic's tablet (decisions/0333): kept in «مدارک», never shown to the patient. */
describe('handwritten notes', () => {
    let w: World;
    const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f1a6b20000000049454e44ae426082', 'hex');
    beforeAll(async () => {
        w = await World.build();
    });

    it('files the note for staff and keeps it from the patient', async () => {
        const patient = await w.patient();
        const owner = await w.as(w.owner);
        const r = await owner.raw(`/patients/${patient}/documents/upload?kind=handwritten_note&title=${encodeURIComponent('یادداشت جلسه')}`, PNG, 'image/png');
        expect(r.status).toBe(200);
        const id = r.body.id as number;
        expect((await listDocuments(w.clinicId, patient)).find((d) => d.id === id)).toMatchObject({ kind: 'handwritten_note', title: 'یادداشت جلسه' });
        expect((await listDocuments(w.clinicId, patient, { forPatient: true })).map((d) => d.id)).not.toContain(id);
        await expect(documentFile(w.clinicId, id, [patient], { forPatient: true })).rejects.toMatchObject({ status: 404 });
        expect((await documentFile(w.clinicId, id)).mime).toBe('image/png');
    });
});
