import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { deskCode } from '../src/domain/letters/access.js';
import { sendGrowthLeads } from '../src/domain/letters/growth.js';
import { createLetter, sendLetter, updateDraft } from '../src/domain/letters/letters.js';
import { startFakeCore } from './fakeCore.js';
import { World, xsrf } from './world.js';

/** An external doctor who answers a letter and asks to hear from Ortho becomes a lead in Core's CRM, only with consent (decisions/0092). */
describe('letter responders as Ortho leads', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let patient: number;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };
    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        patient = await w.patient();
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    const replyOn = async (data: object) => {
        const owner = await w.user(w.owner);
        const id = await createLetter(owner, patient, { template: 'opinion' });
        await updateDraft(owner, id, { recipient_name: 'دکتر سمیرا احمدی', subject: 'نظر', body: 'لطفاً نظرتان را بفرمایید.' });
        const token = (await sendLetter(owner, id, { method: 'link' })).link!.split('/l/')[1];
        const b = request.agent(w.app);
        await b.get(`/l/${token}`);
        const post = (path: string, d: object) => b.post(`/l/${token}${path}`).set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send(d);
        await post('/verify', { code: await deskCode(owner, id) });
        return { id, res: await post('/reply', { name: 'دکتر سمیرا احمدی', text: 'طرح مناسب است.', ...data }) };
    };

    it('keeps nothing without the tick, and refuses a tick without a mobile', async () => {
        const plain = await replyOn({});
        expect(plain.res.status).toBe(303);
        expect((await db().selectFrom('letters').select('growth_contact').where('id', '=', plain.id).executeTakeFirstOrThrow()).growth_contact).toBeNull();
        const bad = await replyOn({ ortho_contact: true, contact_mobile: '12' });
        expect(bad.res.body.errors.contact_mobile).toBeTruthy();
        expect((await db().selectFrom('letters').select('replied_at').where('id', '=', bad.id).executeTakeFirstOrThrow()).replied_at).toBeNull();
    });

    it('waits while Core is not connected, then hands the contact over once and clears it', async () => {
        const { id } = await replyOn({ ortho_contact: true, contact_mobile: '۰۹۱۲۷۷۷۸۸۹۹', specialty: 'جراح فک' });
        const sealed = (await db().selectFrom('letters').select('growth_contact').where('id', '=', id).executeTakeFirstOrThrow()).growth_contact;
        expect(sealed).toBeTruthy();
        expect(sealed).not.toContain('0912');
        Object.assign(settings, { url: '', clientId: '' });
        expect(await sendGrowthLeads()).toBe(0);
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        expect(await sendGrowthLeads()).toBe(1);
        expect(core.api.leads).toEqual([expect.objectContaining({ name: 'دکتر سمیرا احمدی', mobile: '09127778899', specialty: 'جراح فک', source: 'letter_reply', consent: true })]);
        expect(JSON.stringify(core.api.leads)).not.toContain('مینا');
        expect(await db().selectFrom('letters').select(['growth_contact', 'growth_sent_at']).where('id', '=', id).executeTakeFirstOrThrow()).toMatchObject({ growth_contact: null, growth_sent_at: expect.any(Date) });
        expect(await sendGrowthLeads()).toBe(0);
    });
});
