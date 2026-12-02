import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { deskCode } from '../src/domain/letters/access.js';
import { createLetter, letterView, sendLetter, updateDraft } from '../src/domain/letters/letters.js';
import { closeLetter } from '../src/domain/letters/replies.js';
import { assetVersion } from '../src/http/inertia.js';
import { World, xsrf } from './world.js';

/** The recipient's answer through the link, the ready clearance form, and closing a letter (decisions/0089). */
describe('letter replies and closing', () => {
    let w: World;
    let patient: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
    });

    /** A letter from `template`, sent by link, opened in a fresh browser with a desk code. */
    const opened = async (template: string) => {
        const owner = await w.user(w.owner);
        const id = await createLetter(owner, patient, { template });
        await updateDraft(owner, id, { recipient_name: 'دکتر سمیرا احمدی', subject: 'استعلام', body: 'لطفاً آمادگی بیمار را اعلام فرمایید.' });
        const { link } = await sendLetter(owner, id, { method: 'link' });
        const token = link!.split('/l/')[1];
        const b = request.agent(w.app);
        await b.get(`/l/${token}`).expect(200);
        const post = (path: string, data: object = {}) => b.post(`/l/${token}${path}`).set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send(data);
        expect((await post('/verify', { code: await deskCode(owner, id) })).status).toBe(303);
        return { id, post, page: () => b.get(`/l/${token}`).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion()) };
    };

    it('takes the clearance form once, sealed, and asks for a note unless it is clear', async () => {
        const { id, post, page } = await opened('clearance');
        expect((await page()).body.props.reply_choices).toMatchObject({ kind: 'clearance', outcomes: { ready: 'بلامانع' } });
        expect((await post('/reply', { name: 'دکتر سمیرا احمدی', outcome: 'conditions', points: ['anticoagulant'] })).body.errors.note).toBeTruthy();
        expect((await post('/reply', { name: 'دکتر سمیرا احمدی', outcome: 'conditions', points: ['anticoagulant'], note: 'وارفارین؛ پیش از کشیدن دندان INR بگیرید.' })).status).toBe(303);
        const l = await letterView(await w.user(w.owner), id);
        expect(l).toMatchObject({ status: 'answered', reply: { kind: 'clearance', outcome: 'conditions', points: [{ code: 'anticoagulant' }], name: 'دکتر سمیرا احمدی' } });
        expect((await db().selectFrom('letters').select('reply').where('id', '=', id).executeTakeFirstOrThrow()).reply).not.toContain('وارفارین');
        expect((await page()).body.props.reply_choices).toBeNull();
        expect((await post('/reply', { name: 'کسی دیگر', outcome: 'ready' })).body.errors.letter).toBeTruthy();
        expect((await (await w.as(w.owner)).post(`/letters/${id}/close`, {})).status).toBe(303);
        expect((await letterView(await w.user(w.owner), id)).status).toBe('closed');
    });

    it('takes a written reply, and refuses one for a letter needing none', async () => {
        const { id, post } = await opened('opinion');
        expect((await post('/reply', { name: 'دکتر سمیرا احمدی', text: 'طرح درمان مناسب است.' })).status).toBe(303);
        expect((await letterView(await w.user(w.owner), id)).reply).toMatchObject({ kind: 'text', text: 'طرح درمان مناسب است.' });
        const info = await opened('information');
        expect((await info.post('/reply', { name: 'دکتر سمیرا احمدی', text: 'دریافت شد، سپاس.' })).body.errors.letter).toBeTruthy();
    });

    it('closes an unanswered letter only with a reason', async () => {
        const owner = await w.user(w.owner);
        const { id } = await opened('opinion');
        await expect(closeLetter(owner, id, {})).rejects.toMatchObject({ errors: { reason: expect.any(String) } });
        await closeLetter(owner, id, { reason: 'بیمار به پزشک دیگری رفت' });
        expect((await letterView(owner, id)).closed).toMatchObject({ reason: 'بیمار به پزشک دیگری رفت' });
        await expect(closeLetter(owner, id, { reason: 'دوباره' })).rejects.toMatchObject({ errors: { letter: expect.any(String) } });
        await expect(closeLetter(await w.user(w.otherOwner), id, { reason: 'هک' })).rejects.toMatchObject({ status: 404 });
    });
});
