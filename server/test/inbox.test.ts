import { zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { findCoverSheet, makeCoverSheet, normaliseCode, QR_PREFIX } from '../src/domain/patients/coverSheets.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { addToInbox, fileFromInbox, fileSuggested, inboxFile, inboxList, readCode, restoreToInbox, setAside } from '../src/domain/patients/inbox.js';
import { startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «مدارک بی‌پرونده» and the QR cover sheet (decisions/0069). */
describe('unfiled inbox', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    let n = 0;
    const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, ++n)]);
    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    const status = async (id: number) => (await db().selectFrom('inbox_files').select(['status', 'suggested_patient_id', 'cover_sheet_id', 'document_id']).where('id', '=', id).executeTakeFirstOrThrow());

    it('takes a file over HTTP, skips a twin still waiting, and keeps it to those who file documents', async () => {
        const file = png();
        const owner = await w.as(w.owner);
        const first = await owner.raw('/documents/inbox/upload?batch=aaaabbbb&position=0&name=scan-1.png', file, 'image/png');
        expect(first.status).toBe(200);
        expect(first.body.added).toHaveLength(1);
        expect((await owner.raw('/documents/inbox/upload?name=again.png', file, 'image/png')).body).toMatchObject({ added: [], skipped: [{ name: 'again.png', reason: expect.stringMatching(/منتظر/) }] });
        expect((await owner.page('/documents/inbox')).body.component).toBe('Documents/Inbox');
        expect((await (await w.as(w.assistant)).page('/documents/inbox')).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).get(`/documents/inbox/${first.body.added[0]}`)).status).toBe(404);
        expect((await owner.get(`/documents/inbox/${first.body.added[0]}`)).status).toBe(200);
    });

    it('opens a ZIP into its images and PDFs in name order, skipping the rest', async () => {
        const zip = Buffer.from(zipSync({ 'scan/p10.png': png(), 'scan/p2.png': png(), 'scan/readme.txt': Buffer.from('hello'), '__MACOSX/._p2.png': png() }));
        const owner = await w.user(w.owner);
        const r = await addToInbox(owner, zip, { batch: 'zipbatch1', position: 0, name: 'scan.zip' });
        expect(r.added).toHaveLength(2);
        expect(r.skipped).toEqual([{ name: 'readme.txt', reason: expect.stringMatching(/PDF/) }]);
        const rows = (await inboxList(w.clinicId)).filter((f) => f.batch === 'zipbatch1');
        expect(rows.map((f) => f.name)).toEqual(['p2.png', 'p10.png']);
    });

    it('refuses a ZIP with too many files or too many bytes unpacked, adding nothing', async () => {
        const owner = await w.user(w.owner);
        const message = { file: 'فایل ZIP بیش از ۳۰۰ فایل یا بیش از ۴۰۰ مگابایت دارد؛ آن را چند بخش کنید.' };
        const many = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`p${i}.png`, png()]));
        expect(await errorsOf(addToInbox(owner, Buffer.from(zipSync(many)), { batch: 'zipmany1', position: 0, name: 'many.zip' }))).toEqual(message);
        // A ZIP bomb's directory claims a huge unpacked size: forge it rather than build 400 MB here.
        const bomb = Buffer.from(zipSync({ 'a.png': png(), 'b.png': png() }));
        const central = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
        bomb.writeUInt32LE(300 * 1024 * 1024, central + 24);
        bomb.writeUInt32LE(300 * 1024 * 1024, bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), central + 4) + 24);
        expect(await errorsOf(addToInbox(owner, bomb, { batch: 'zipbomb1', position: 0, name: 'bomb.zip' }))).toEqual(message);
        expect((await inboxList(w.clinicId)).filter((f) => f.batch === 'zipmany1' || f.batch === 'zipbomb1')).toEqual([]);
    });

    it('refuses a ZIP that declares a small size for a large file, without unpacking it', async () => {
        const owner = await w.user(w.owner);
        const liar = Buffer.from(zipSync({ 'p.png': Buffer.concat([png(), Buffer.alloc(50 * 1024 * 1024)]) }));
        liar.writeUInt32LE(1, liar.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
        expect(await errorsOf(addToInbox(owner, liar, { batch: 'zipliar1', position: 0, name: 'liar.zip' }))).toEqual({ file: 'فایل ZIP خوانده نشد یا آسیب دیده است؛ آن را دوباره بسازید.' });
    });

    it('reads a cover sheet and suggests its patient for the pages after it, up to the next sheet', async () => {
        const owner = await w.user(w.owner);
        const [a, b] = [await w.patient(), await w.patient()];
        const sheetA = await makeCoverSheet(owner, a, { kind: 'consent' });
        const sheetB = await makeCoverSheet(owner, b, { kind: 'referral_in' });
        expect(sheetA).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
        const ids: number[] = [];
        for (let i = 0; i < 5; i++) ids.push(...(await addToInbox(owner, png(), { batch: 'scanbatch1', position: i, name: `p${i}.png` })).added);
        const [before, coverA, pageA, coverB, pageB] = ids;
        await readCode(owner, coverA, { code: QR_PREFIX + sheetA, cover: true });
        await readCode(owner, coverB, { code: `${sheetB.slice(0, 4)} ${sheetB.slice(4).toLowerCase()}`, cover: true });
        expect((await status(before)).suggested_patient_id).toBeNull();
        expect(await status(pageA)).toMatchObject({ suggested_patient_id: a });
        expect(await status(pageB)).toMatchObject({ suggested_patient_id: b });
        expect((await status(coverA)).cover_sheet_id).toBeTruthy();
        expect(Object.keys(await errorsOf(readCode(owner, before, { code: 'ZZZZZZZZ' })))).toEqual(['code']);
        expect(await findCoverSheet(w.otherClinicId, sheetA)).toBeNull();

        // «ثبت همهٔ پیشنهادها»: the pages go to their records on the same stored file; the sheets are set aside.
        const out = await fileSuggested(owner, ids);
        expect(out).toEqual({ filed: 2, set_aside: 2, failed: [] });
        const filed = await status(pageA);
        expect(filed.status).toBe('filed');
        const doc = await db().selectFrom('documents').select(['patient_id', 'kind', 'file_path']).where('id', '=', filed.document_id!).executeTakeFirstOrThrow();
        const inbox = await db().selectFrom('inbox_files').select('file_path').where('id', '=', pageA).executeTakeFirstOrThrow();
        expect(doc).toMatchObject({ patient_id: a, kind: 'consent', file_path: inbox.file_path });
        expect((await status(before)).status).toBe('pending');
        expect((await inboxFile(w.clinicId, coverA)).bytes.length).toBeGreaterThan(8);
    });

    it('files one file as a person chose, refuses a cover sheet and a twin, and keeps a set-aside file', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const bytes = png();
        const [id] = (await addToInbox(owner, bytes, { batch: 'onebatch1', position: 0, name: 'opg.png' })).added;
        const documentId = await fileFromInbox(owner, id, { patient_id: patient, kind: 'opg' });
        const doc = await db().selectFrom('documents').select(['treatment_id', 'title', 'sha256']).where('id', '=', documentId).executeTakeFirstOrThrow();
        expect(doc.treatment_id).toBeTruthy();
        expect(doc.title).toBe('opg.png');
        expect(Object.keys(await errorsOf(fileFromInbox(owner, id, { patient_id: patient, kind: 'opg' })))).toEqual(['file']);

        const twin = png();
        await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, patient, { kind: 'ceph' }, twin);
        const [again] = (await addToInbox(owner, twin, { batch: 'onebatch2', position: 0, name: 'twin.png' })).added;
        expect((await errorsOf(fileFromInbox(owner, again, { patient_id: patient, kind: 'ceph' }))).file).toMatch(/پیش‌تر/);
        expect((await status(again)).status).toBe('pending');

        await setAside(owner, again, { note: 'تکراری' });
        expect((await status(again)).status).toBe('set_aside');
        expect((await inboxList(w.clinicId, 'set_aside')).find((f) => f.id === again)?.note).toBe('تکراری');
        await restoreToInbox(owner, again);
        expect((await status(again)).status).toBe('pending');
        await expect(fileFromInbox(await w.user(w.otherOwner, w.otherClinicId), again, { patient_id: patient, kind: 'ceph' })).rejects.toMatchObject({ status: 404 });
    });

    it('files pages of a sheet without a kind under the kind chosen for all, and only then', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const sheet = await makeCoverSheet(owner, patient, {});
        const [cover, page] = [...(await addToInbox(owner, png(), { batch: 'nokindbat', position: 0, name: 'c.png' })).added, ...(await addToInbox(owner, png(), { batch: 'nokindbat', position: 1, name: 'p.png' })).added];
        await readCode(owner, cover, { code: sheet, cover: true });
        expect(await fileSuggested(owner, [cover, page])).toMatchObject({ filed: 0, set_aside: 1 });
        expect((await status(page)).status).toBe('pending');
        expect(await fileSuggested(owner, [page], 'consent')).toMatchObject({ filed: 1 });
        expect((await status(page)).status).toBe('filed');
    });

    it('reads a typed code with Persian digits, spaces and the QR prefix', () => {
        expect(normaliseCode('ab۲۳ cd-۴۵')).toBe('AB23CD45');
        expect(normaliseCode(`${QR_PREFIX}K7M2P9QX`)).toBe('K7M2P9QX');
    });

    it('opens a printable cover sheet from the patient page', async () => {
        const patient = await w.patient();
        const owner = await w.as(w.owner);
        const made = await owner.post(`/patients/${patient}/cover-sheets`, {});
        expect(made.status).toBe(303);
        const page = await owner.page(made.headers.location);
        expect(page.body.component).toBe('Documents/CoverSheet');
        expect(page.body.props.qr).toMatch(/^data:image\/svg\+xml;base64,/);
        expect((await (await w.as(w.assistant)).post(`/patients/${patient}/cover-sheets`, {})).status).toBe(403);
    });
});
