import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createLetter, letterList, letterView, sendLetter, updateDraft, updateRequest } from '../src/domain/letters/letters.js';
import { World } from './world.js';

/** A letter to a colleague in the clinic: their «برای من» list, opened on view, answered as themselves (decisions/0091). */
describe('internal letters', () => {
    let w: World;
    let patient: number;
    let assistantStaff: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        assistantStaff = (await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('s.id').where('u.mobile', '=', w.assistant.mobile).where('s.clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    });

    const internal = async (ack = false) => {
        const owner = await w.user(w.owner);
        const id = await createLetter(owner, patient, { template: 'internal' });
        await updateDraft(owner, id, { recipient_staff_id: assistantStaff, subject: 'ارجاع داخلی', body: 'لطفاً این بیمار را ببینید.' });
        if (ack) {
            await db().updateTable('letters').set({ requires_ack: 1 }).where('id', '=', id).execute();
            await updateRequest(owner, id, { items: [{ code: 'extraction', details: { teeth: [14] } }] });
        }
        await sendLetter(owner, id, { method: 'print' });
        return id;
    };

    it('goes to the colleague’s list, opens on their first view, and takes their reply in their name', async () => {
        const id = await internal();
        const l = await letterView(await w.user(w.owner), id);
        expect(l).toMatchObject({ status: 'sent', sent: { method: 'internal' }, recipient: { colleague: expect.any(String) } });
        expect((await letterList(w.clinicId, { toStaffId: assistantStaff })).map((x) => x.id)).toContain(id);
        expect((await letterList(w.clinicId, { toStaffId: w.clinicianStaffId })).map((x) => x.id)).not.toContain(id);

        const owner = await w.as(w.owner);
        expect((await owner.page(`/letters/${id}`)).body.props.addressee).toBe(false);
        expect((await letterView(await w.user(w.owner), id)).opened_at).toBeNull();
        expect((await owner.post(`/letters/${id}/reply`, { text: 'پاسخ ساختگی از دیگری' })).status).toBe(403);

        const assistant = await w.as(w.assistant);
        const page = (await assistant.page(`/letters/${id}`)).body.props;
        expect(page).toMatchObject({ addressee: true, reply_choices: { kind: 'text' } });
        expect((await letterView(await w.user(w.owner), id)).status).toBe('opened');
        expect((await assistant.post(`/letters/${id}/reply`, { text: 'بیمار را دیدم؛ مشکلی نیست.' })).status).toBe(303);
        expect((await letterView(await w.user(w.owner), id))).toMatchObject({ status: 'answered', reply: { kind: 'text', name: (await w.user(w.assistant)).name } });
    });

    it('asks the colleague for the read-back with the same teeth rule, and never sends by link', async () => {
        const id = await internal(true);
        const assistant = await w.as(w.assistant);
        expect((await assistant.page(`/letters/${id}`)).body.props.read_back_teeth).toBe(1);
        expect((await assistant.post(`/letters/${id}/read-back`, { teeth: '41', confirm: true })).body.errors.teeth).toBeTruthy();
        expect((await assistant.post(`/letters/${id}/read-back`, { teeth: '14', confirm: true })).status).toBe(303);
        expect((await letterView(await w.user(w.owner), id)).acknowledged).toMatchObject({ name: (await w.user(w.assistant)).name });

        const owner = await w.user(w.owner);
        const other = await createLetter(owner, patient, { template: 'internal' });
        await updateDraft(owner, other, { recipient_staff_id: assistantStaff, subject: 'ارجاع', body: 'متن آزمون برای پیوند.' });
        await expect(sendLetter(owner, other, { method: 'link' })).rejects.toMatchObject({ errors: { letter: expect.any(String) } });
    });
});
