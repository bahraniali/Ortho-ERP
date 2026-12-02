import { beforeAll, describe, expect, it } from 'vitest';
import { createLetter, letterView, updateRequest } from '../src/domain/letters/letters.js';
import { cleanRequest, toothWords } from '../src/domain/letters/requests.js';
import { World } from './world.js';

/** The request block: actions on the arch, each tooth named three ways (decisions/0087). */
describe('a letter’s request block', () => {
    let w: World;
    let letter: number;
    beforeAll(async () => {
        w = await World.build();
        letter = await createLetter(await w.user(w.owner), await w.patient(), { template: 'extraction' });
    });

    it('names each tooth by number and place, so 14 and 41 never read alike', () => {
        expect(toothWords(14)).toBe('۱۴: بالا راست، پرمولر اول');
        expect(toothWords(41)).toBe('۴۱: پایین راست، پیشین میانی');
        expect(toothWords(75)).toBe('۷۵: پایین چپ، مولر دوم شیری');
    });

    it('checks every item like a chair action', () => {
        expect(() => cleanRequest([{ code: 'extraction', details: {} }])).toThrow();
        expect(() => cleanRequest([{ code: 'extraction', details: { teeth: [19] } }])).toThrow();
        expect(() => cleanRequest([{ code: 'drill_everything', details: {} }])).toThrow();
        expect(cleanRequest([{ code: 'tad', details: { teeth: [15, 16] } }])).toEqual([{ code: 'tad', details: { teeth: [15, 16] } }]);
    });

    it('keeps the request with the draft and shows it in words, on the letter and its printed page', async () => {
        await updateRequest(await w.user(w.assistant), letter, { items: [{ code: 'extraction', details: { teeth: [14, 24] } }, { code: 'note', details: { text: 'پس از کشیدن، فضا حفظ شود.' } }] });
        const v = await letterView(await w.user(w.owner), letter);
        expect(v.request.sentences[0]).toContain('۱۴: بالا راست، پرمولر اول');
        expect(v.request.teeth.map((t) => t.fdi)).toEqual([14, 24]);
        const page = await (await w.as(w.owner)).get(`/letters/${letter}/print`);
        expect(page.text).toContain('بالا چپ، پرمولر اول');
        expect(page.text).toContain('<svg');
        expect((await (await w.as(w.owner)).put(`/letters/${letter}/request`, { items: [{ code: 'extraction', details: { teeth: [99] } }] })).status).toBe(422);
    });
});
