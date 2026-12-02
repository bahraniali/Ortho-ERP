import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { RECORD_TYPES_MESSAGE, sniff, storePurchaseScan, viewerFor } from '../src/domain/files/files.js';
import { World } from './world.js';

/** The smallest DICOM: preamble, DICM, then anything (the bytes are only sniffed here). */
const DICOM = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.alloc(32, 2)]);
/** A binary STL with one triangle: 80-byte header, count, 50 bytes. */
const STL = Buffer.concat([Buffer.alloc(80), Buffer.from([1, 0, 0, 0]), Buffer.alloc(50, 3)]);
const ASCII_STL = Buffer.from('solid arch\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n  endloop\n endfacet\nendsolid arch\n');

describe('scan viewer', () => {
    let w: World;
    let patient: number;
    let dicom: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        const owner = await w.as(w.owner);
        dicom = (await owner.raw(`/patients/${patient}/documents/upload?kind=opg`, DICOM, 'application/dicom').expect(200)).body.id;
    });

    it('knows DICOM and STL by their bytes, only where scans are accepted', async () => {
        expect(sniff(DICOM)).toBeNull();
        expect(sniff(DICOM, true)).toEqual({ mime: 'application/dicom', ext: 'dcm' });
        expect(sniff(STL, true)).toEqual({ mime: 'model/stl', ext: 'stl' });
        expect(sniff(ASCII_STL, true)).toEqual({ mime: 'model/stl', ext: 'stl' });
        // "solid" alone is not a model, and a binary whose length does not match its count is not either.
        expect(sniff(Buffer.from('solid but nothing else'), true)).toBeNull();
        expect(sniff(Buffer.concat([STL, Buffer.alloc(3)]), true)).toBeNull();
        expect(viewerFor('model/stl')).toBe('stl');
        expect(viewerFor('image/png')).toBeNull();
        // A supplier's invoice stays a picture or a PDF.
        await expect(storePurchaseScan(w.clinicId, DICOM)).rejects.toMatchObject({ errors: { file: expect.any(String) } });
        const owner = await w.as(w.owner);
        const refused = await owner.raw(`/patients/${patient}/documents/upload?kind=opg`, Buffer.from('MZ not a scan'), 'application/octet-stream');
        expect(refused.status).toBe(422);
        expect(JSON.stringify(refused.body)).toContain(RECORD_TYPES_MESSAGE);
    });

    it('files a scan without a correction and lists it for the viewer', async () => {
        const owner = await w.as(w.owner);
        const stl = (await owner.raw(`/patients/${patient}/documents/upload?kind=scan`, STL, 'model/stl').expect(200)).body.id;
        const rows = await db().selectFrom('documents').select(['id', 'mime', 'correction']).where('patient_id', '=', patient).orderBy('id').execute();
        expect(rows).toEqual([{ id: dicom, mime: 'application/dicom', correction: null }, { id: stl, mime: 'model/stl', correction: null }]);
        const page = await owner.page(`/patients/${patient}`).expect(200);
        const docs = page.body.props.documents as Array<{ id: number; viewer: string | null; is_image: boolean }>;
        expect(docs.find((d) => d.id === stl)).toMatchObject({ viewer: 'stl', is_image: false });
        const file = await owner.json(`/documents/${stl}`);
        expect(file.headers['content-type']).toBe('model/stl');
        expect(file.headers['content-disposition']).toContain('.stl');
    });

    it('keeps rulers and notes beside the file, sealed, and only on scans of the clinic', async () => {
        const owner = await w.as(w.owner);
        const annotations = [{ type: 'ruler', points: [[10, 20], [40, 60]], mm: 5.2 }, { type: 'note', points: [[12, 13]], text: 'ریشهٔ کوتاه' }];
        await owner.put(`/documents/${dicom}/annotations`, { annotations }).expect(303);
        const row = await db().selectFrom('document_annotations').selectAll().where('document_id', '=', dicom).executeTakeFirstOrThrow();
        expect(row.data).not.toContain('ریشه');
        const page = await owner.page(`/patients/${patient}`).expect(200);
        expect(page.body.props.documents.find((d: { id: number }) => d.id === dicom).annotations).toEqual(annotations);
        // A save replaces the list.
        await owner.put(`/documents/${dicom}/annotations`, { annotations: [] }).expect(303);
        expect((await owner.page(`/patients/${patient}`)).body.props.documents.find((d: { id: number }) => d.id === dicom).annotations).toEqual([]);
        const log = await db().selectFrom('audit_logs').select('id').where('action', '=', 'document.annotated').where('subject_id', '=', patient).execute();
        expect(log).toHaveLength(2);

        const bad = await owner.put(`/documents/${dicom}/annotations`, { annotations: [{ type: 'ruler', points: [[1, 2]] }] });
        expect(bad.status).toBe(422);
        const png = (await owner.raw(`/patients/${patient}/documents/upload?kind=photos`, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]), 'image/png').expect(200)).body.id;
        const onPicture = await owner.put(`/documents/${png}/annotations`, { annotations: [] });
        expect(onPicture.status).toBe(422);
        expect(JSON.stringify(onPicture.body)).toContain('DICOM یا STL');
        expect(await db().selectFrom('document_annotations').select('document_id').where('document_id', '=', png).executeTakeFirst()).toBeUndefined();

        const other = await w.as(w.otherOwner);
        expect((await other.put(`/documents/${dicom}/annotations`, { annotations: [] })).status).toBe(404);
    });
});
