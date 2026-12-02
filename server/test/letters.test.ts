import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createLetter, letterView, sendLetter, updateDraft } from '../src/domain/letters/letters.js';
import { clinicTemplates, saveTemplate } from '../src/domain/letters/templates.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** «نامه و ارجاع»: templates with versions, drafts filled from them, sending locked under the doctor's name (decisions/0086). */
describe('letters and their templates', () => {
    let w: World;
    let patient: number;
    let opg: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        opg = Number((await db().insertInto('documents').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'opg', title: 'OPG اولیه' }).executeTakeFirstOrThrow()).insertId);
    });

    it('keeps every saved version and starts from the starter templates', async () => {
        const owner = await w.user(w.owner);
        const starter = (await clinicTemplates(w.clinicId)).find((t) => t.code === 'extraction')!;
        expect(starter).toMatchObject({ version: 0, requires_ack: true, attachment_kinds: ['opg'] });
        expect((await clinicTemplates(w.clinicId)).find((t) => t.code === 'opinion')!.requires_ack).toBe(false);
        const { code, version } = await saveTemplate(owner, 'extraction', { ...starter, subject: 'کشیدن دندان پیش از ارتودنسی' });
        expect([code, version]).toEqual(['extraction', 1]);
        expect((await saveTemplate(owner, 'extraction', { ...starter, subject: 'کشیدن دندان پیش از ارتودنسی' })).version).toBe(1); // unchanged: no new version
        const fresh = await saveTemplate(owner, null, { ...starter, name: 'ارجاع پریو', specialty: 'پریودنتیست' });
        expect(fresh.version).toBe(1);
        expect((await db().selectFrom('letter_templates').select('id').where('clinic_id', '=', w.clinicId).execute()).length).toBe(2);
    });

    it('writes a draft with the placeholders filled and the suggested documents attached, sealed', async () => {
        const id = await createLetter(await w.user(w.assistant), patient, { template: 'extraction' });
        const l = await letterView(await w.user(w.owner), id);
        expect(l).toMatchObject({ status: 'draft', subject: 'کشیدن دندان پیش از ارتودنسی', requires_ack: true, template: { code: 'extraction', version: 1 }, clinician: { id: w.clinicianStaffId }, attachments: [{ id: opg }] });
        expect(l.body).toContain('مینا کریمی');
        expect(l.body).not.toContain('{');
        expect((await db().selectFrom('letters').select('body').where('id', '=', id).executeTakeFirstOrThrow()).body).not.toContain('مینا');
    });

    it('sends only from the letter’s doctor, then never changes', async () => {
        const id = await createLetter(await w.user(w.owner), patient, { template: 'opinion' });
        const owner = await w.as(w.owner);
        expect((await owner.post(`/letters/${id}/send`, {})).status).toBe(422); // no recipient yet
        const draft = { recipient_name: 'دکتر رضا نوری', subject: 'نظر دربارهٔ طرح درمان', body: 'لطفاً طرح درمان پیوست را ببینید و نظرتان را بفرمایید.', attachments: [opg] };
        expect((await owner.put(`/letters/${id}`, draft)).status).toBe(303);
        expect((await (await w.as(w.assistant)).post(`/letters/${id}/send`, {})).status).toBe(403);
        expect((await owner.post(`/letters/${id}/send`, {})).status).toBe(303);
        expect((await letterView(await w.user(w.owner), id)).status).toBe('sent');
        await expect(updateDraft(await w.user(w.owner), id, draft)).rejects.toMatchObject({ errors: { letter: expect.any(String) } });
        await expect(sendLetter(await w.user(w.owner), id)).rejects.toMatchObject({ errors: { letter: expect.any(String) } });
        const page = await owner.get(`/letters/${id}/print`);
        expect(page.headers['content-security-policy']).toContain('sandbox');
        expect(page.text).toContain('دکتر رضا نوری');
    });

    it('refuses another patient’s documents and another clinic’s patient', async () => {
        const other = await w.patient(w.clinicId, 'سارا');
        const id = await createLetter(await w.user(w.owner), other, { template: 'information' });
        await expect(updateDraft(await w.user(w.owner), id, { recipient_name: 'دکتر', subject: 'گزارش', body: 'گزارش درمان بیمار برای همکار', attachments: [opg] })).rejects.toMatchObject({ errors: { attachments: expect.any(String) } });
        await expect(createLetter(await w.user(w.otherOwner, w.otherClinicId), patient, { template: 'opinion' })).rejects.toMatchObject({ status: 404 });
    });
});
