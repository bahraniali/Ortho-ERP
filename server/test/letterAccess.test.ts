import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { deskCode, LETTER_SMS_CODES_PER_HOUR, sendCode } from '../src/domain/letters/access.js';
import { createLetter, letterView, sendLetter, updateDraft, updateRequest } from '../src/domain/letters/letters.js';
import { assetVersion } from '../src/http/inertia.js';
import { startFakeCore } from './fakeCore.js';
import { World, xsrf } from './world.js';

/** The recipient's link: nothing before a code, the letter after it, and a read-back that must name the same teeth (decisions/0088). */
describe('secure letter links and read-back', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let patient: number;
    let opg: number;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        core.api.accounts.set('acc-1', { id: 'acc-1', name: 'مطب نمونه', external_ref: String(w.clinicId), owner: null, balance_rials: 1_000_000, active: true });
        await db().updateTable('clinics').set({ core_account_id: 'acc-1' }).where('id', '=', w.clinicId).execute();
        patient = await w.patient();
        opg = Number((await db().insertInto('documents').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'opg', title: 'OPG', file_path: 'missing', mime: 'image/png' }).executeTakeFirstOrThrow()).insertId);
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    /** A sent extraction letter of 14 and 24, by link; the token from the SMS. */
    const sentByLink = async (mobile: string | null = '09351112233') => {
        const owner = await w.user(w.owner);
        const id = await createLetter(owner, patient, { template: 'extraction' });
        await updateDraft(owner, id, { recipient_name: 'دکتر رضا نوری', recipient_mobile: mobile ?? '', subject: 'کشیدن دندان', body: 'لطفاً دندان‌های درخواستی را بکشید.', attachments: [opg] });
        await updateRequest(owner, id, { items: [{ code: 'extraction', details: { teeth: [14, 24] } }] });
        const r = await sendLetter(owner, id, { method: 'link' });
        return { id, ...r, token: r.link!.split('/l/')[1] };
    };
    const browser = async (token: string) => {
        const b = request.agent(w.app);
        await b.get(`/l/${token}`).expect(200);
        return {
            page: () => b.get(`/l/${token}`).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion()),
            post: (path: string, data: object = {}) => b.post(`/l/${token}${path}`).set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json').send(data),
            get: (path: string) => b.get(`/l/${token}${path}`),
        };
    };
    const lastCode = () => [...core.api.messages.values()].at(-1)!.text.match(/(\d{6})/)![1];

    it('texts the link, shows only the clinic before a code, and opens with the SMS code', async () => {
        const { id, sms, token } = await sentByLink();
        expect(sms).toBe(true);
        expect([...core.api.messages.values()].at(-1)!.text).toContain(`/l/${token}`);
        const b = await browser(token);
        const cover = (await b.page()).body.props;
        expect(cover).toMatchObject({ letter: null, sms_to: '0935•••2233' });
        expect(JSON.stringify(cover)).not.toContain('مینا');
        expect((await b.get(`/documents/${opg}`)).status).toBe(403);
        expect((await b.post('/acknowledge', { name: 'رضا نوری', teeth: '14 24', confirm: true })).status).toBe(403);

        expect((await b.post('/code')).status).toBe(303);
        expect((await b.post('/verify', { code: '000000' })).status).toBe(422);
        expect((await b.post('/verify', { code: lastCode() })).status).toBe(303);
        const open = (await b.page()).body.props;
        expect(open.letter).toMatchObject({ subject: 'کشیدن دندان', recipient: { name: 'دکتر رضا نوری' } });
        expect(open.letter.recipient.mobile).toBeUndefined();
        expect(open.letter.request.teeth.map((t: { words: string }) => t.words)).toEqual([expect.stringContaining('بالا راست'), expect.stringContaining('بالا چپ')]);
        expect(open.read_back).toEqual({ teeth_count: 2 });
        expect((await b.get('/documents/999999')).status).toBe(404);
        expect((await letterView(await w.user(w.owner), id)).status).toBe('opened');
        expect((await db().selectFrom('audit_logs').select('action').where('action', '=', 'letter.opened').execute()).length).toBe(1);
    });

    it('refuses a read-back with the wrong teeth and records the right one', async () => {
        const { id, token } = await sentByLink();
        const b = await browser(token);
        await b.post('/code');
        await b.post('/verify', { code: lastCode() });
        expect((await b.post('/acknowledge', { name: 'رضا نوری', teeth: '41, 24', confirm: true })).body.errors.teeth).toBeTruthy();
        expect((await b.post('/acknowledge', { name: 'رضا نوری', teeth: '۲۴ و ۱۴', confirm: true })).status).toBe(303);
        const l = await letterView(await w.user(w.owner), id);
        expect(l).toMatchObject({ status: 'acknowledged', acknowledged: { name: 'رضا نوری' } });
        expect((await b.post('/acknowledge', { name: 'رضا نوری', teeth: '14 24', confirm: true })).body.errors.letter).toBeTruthy();
    });

    it('opens with a code the clinic reads out when there is no mobile; a code works once and the newest voids the older', async () => {
        const { sms, token, id } = await sentByLink(null);
        expect(sms).toBe(false);
        const b = await browser(token);
        expect((await b.post('/code')).body.errors.code).toBeTruthy();
        const old = await deskCode(await w.user(w.owner), id);
        const code = await deskCode(await w.user(w.owner), id);
        expect((await b.post('/verify', { code: old })).status).toBe(422);
        expect((await b.post('/verify', { code })).status).toBe(303);
        const other = await browser(token);
        expect((await other.post('/verify', { code })).status).toBe(422);
        expect((await other.page()).body.props.letter).toBeNull();
    });

    it('stops tries after five, and a bad or another clinic’s link is a 404', async () => {
        const { token, id } = await sentByLink(null);
        await deskCode(await w.user(w.owner), id);
        const b = await browser(token);
        for (let i = 0; i < 5; i++) await b.post('/verify', { code: '111111' });
        const code = await db().selectFrom('letter_codes').select('tries').where('letter_id', '=', id).where('used_at', 'is', null).executeTakeFirstOrThrow();
        expect(code.tries).toBe(5);
        expect((await request(w.app).get('/l/not-a-real-token-at-all-xx')).status).toBe(404);
        await expect(deskCode(await w.user(w.otherOwner), id)).rejects.toMatchObject({ status: 404 });
    });

    it('texts at most five codes an hour for one letter, from any address, and the clinic can still read one out', async () => {
        const { token, id } = await sentByLink();
        const texts = () => [...core.api.messages.values()].filter((m) => m.text.includes('کد باز کردن نامه')).length;
        const before = texts();
        for (let i = 0; i < LETTER_SMS_CODES_PER_HOUR; i++) await sendCode(token);
        await expect(sendCode(token)).rejects.toMatchObject({ errors: { code: expect.any(String) } });
        expect(texts() - before).toBe(LETTER_SMS_CODES_PER_HOUR);
        await expect(deskCode(await w.user(w.owner), id)).resolves.toMatch(/^\d{6}$/);
    });

    it('never sends a letter to a colleague by link, and the staff page shows the link', async () => {
        const { id, link } = await sentByLink();
        const page = (await (await w.as(w.owner)).page(`/letters/${id}`)).body.props;
        expect(page.link).toBe(link);
        const owner = await w.user(w.owner);
        const internal = await createLetter(owner, patient, { template: 'opinion' });
        await db().updateTable('letters').set({ recipient_kind: 'internal', recipient_staff_id: w.clinicianStaffId }).where('id', '=', internal).execute();
        await expect(sendLetter(owner, internal, { method: 'link' })).rejects.toMatchObject({ errors: { letter: expect.any(String) } });
    });
});
