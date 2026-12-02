import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createLetter, createLettersFromWork, letterList, letterView, sendLetter, updateDraft, updateRequest } from '../src/domain/letters/letters.js';
import { fillWork, splitRequest } from '../src/domain/letters/requests.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Letters made from the requested work (decisions/0201): one per specialty, the text always the request's. */
describe('letters from requested work', () => {
    let w: World;
    let patient: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
    });

    const extraction = { code: 'extraction', details: { teeth: [14, 24] } };
    const restoration = { code: 'restoration', details: { teeth: [36] } };
    const note = { code: 'note', details: { text: 'پس از پایان کار خبر دهید.' } };

    it('splits by specialty, the note in every letter, and names the work in words', () => {
        const split = splitRequest([extraction, restoration, note]);
        expect(split.map((l) => [l.template, l.specialty, l.items.map((i) => i.code)])).toEqual([
            ['extraction', 'جراحی فک و دهان', ['extraction', 'note']],
            ['restorative', 'دندانپزشک عمومی', ['restoration', 'note']],
        ]);
        expect(splitRequest([extraction, { code: 'tad', details: { teeth: [15, 16] } }])[0].template).toBe('surgery');
        expect(fillWork('درخواست {کار}', [extraction, { code: 'exposure', details: { teeth: [13] } }])).toBe('درخواست کشیدن دندان و جراحی اکسپوز دندان نهفته');
        expect(fillWork('درخواست {کار}', [])).toBe('درخواست کار درخواستی');
    });

    it('writes one draft per specialty whose text follows its request until it is sent', async () => {
        const owner = await w.user(w.owner);
        const [surgery, general] = await createLettersFromWork(owner, patient, { items: [extraction, restoration, note] });
        const a = await letterView(owner, surgery);
        expect(a).toMatchObject({ subject: 'درخواست کشیدن دندان برای درمان ارتودنسی', recipient: { specialty: 'جراحی فک و دهان' }, requires_ack: true });
        expect(a.request.items.map((i) => i.code)).toEqual(['extraction', 'note']);
        expect(a.body).not.toContain('{');
        expect(a.frame?.subject).toContain('{کار}');
        const b = await letterView(owner, general);
        expect(b.subject).toBe('درخواست ترمیم');
        expect(b.body).not.toContain('کشیدن');

        await updateRequest(owner, general, { items: [{ code: 'scaling', details: { jaw: 'both' } }] });
        expect((await letterView(owner, general)).subject).toBe('درخواست جرم‌گیری و بهداشت');
        expect((await letterList(w.clinicId, { patientId: patient })).map((l) => l.subject)).toContain('درخواست جرم‌گیری و بهداشت');

        await updateDraft(owner, general, { recipient_name: 'دکتر سارا امینی', subject: b.frame!.subject, body: b.frame!.body });
        await sendLetter(owner, general, { method: 'print' });
        const stored = await db().selectFrom('letters').select('subject').where('id', '=', general).executeTakeFirstOrThrow();
        expect(stored.subject).toBe('درخواست جرم‌گیری و بهداشت');
    });

    it('never sends a referral without its work, and prints one signature and no internal code', async () => {
        const owner = await w.user(w.owner);
        const id = await createLetter(owner, patient, { template: 'restorative' });
        await updateDraft(owner, id, { recipient_name: 'دکتر سارا امینی', subject: 'درخواست {کار}', body: 'لطفاً {کار} را انجام دهید.' });
        const err = await sendLetter(owner, id).then(() => null, (e) => e);
        expect(err).toBeInstanceOf(ValidationError);
        expect((err as ValidationError).errors).toHaveProperty('request');
        await updateRequest(owner, id, { items: [restoration] });
        const page = (await (await w.as(w.owner)).get(`/letters/${id}/print`)).text;
        expect(page).not.toContain('الگوی');
        expect(page.match(/امضا و مهر/g)).toHaveLength(1);
        expect(page).toContain('لطفاً ترمیم را انجام دهید.');
    });

    it('refuses empty work and another clinic’s patient', async () => {
        const owner = await w.user(w.owner);
        await expect(createLettersFromWork(owner, patient, { items: [] })).rejects.toBeInstanceOf(ValidationError);
        const other = await w.patient(w.otherClinicId, 'غریبه');
        await expect(createLettersFromWork(owner, other, { items: [extraction] })).rejects.toMatchObject({ status: 404 });
        expect((await (await w.as(w.owner)).post(`/patients/${patient}/letters`, { items: [extraction, restoration] })).status).toBe(303);
    });
});
