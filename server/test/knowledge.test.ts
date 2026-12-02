import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { dayKnowledge } from '../src/domain/knowledge/atWork.js';
import { MAX_CARD_LINES } from '../src/domain/knowledge/items.js';
import { readingTaskRef } from '../src/domain/knowledge/reading.js';
import { World, type Person } from './world.js';

/** «دانشنامه» (decisions/0340): the clinic's and each doctor's book, the card's limit, assistants and their confirmations. */
describe('knowledge', () => {
    let w: World;
    let doctor: Person;
    let doctorStaff: number;
    let assistantStaff: number;
    let receptionStaff: number;

    const staffOf = async (p: Person) => (await db().selectFrom('staff').select('id').where('user_id', '=', p.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    const openTask = (ref: string) => db().selectFrom('tasks').select(['id', 'assignee_staff_id as staff_id', 'link', 'source']).where('clinic_id', '=', w.clinicId).where('open_ref', '=', ref).executeTakeFirst();
    const items = async (p: Person, url: string) => (await (await w.as(p)).page(url)).body.props.items as Array<{ id: number; kind: string; title: string; read: string; version: number; is_essential: boolean }>;
    const lastItem = async () => (await db().selectFrom('knowledge_items').select('id').where('clinic_id', '=', w.clinicId).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;

    beforeAll(async () => {
        w = await World.build();
        await addStaff(await w.user(w.owner), { name: 'دکتر رضا موسوی', mobile: '09120000077', role: 'clinician' });
        doctor = { id: (await db().selectFrom('users').select('id').where('mobile', '=', '09120000077').executeTakeFirstOrThrow()).id, mobile: '09120000077' };
        doctorStaff = await staffOf(doctor);
        assistantStaff = await staffOf(w.assistant);
        receptionStaff = await staffOf(w.reception);
    });

    it('lets the manager write the clinic’s book and asks every member to confirm its essentials', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/knowledge/items', { kind: 'must', title: 'کلاه و ماسک در اتاق درمان', why: 'کنترل عفونت' })).status).toBe(303);
        expect((await owner.post('/knowledge/items', { kind: 'note', title: 'روال استریل', body: 'اتوکلاو هر روز صبح تست شود.' })).status).toBe(303);
        expect((await (await w.as(w.reception)).post('/knowledge/items', { kind: 'must', title: 'هک' })).status).toBe(403);

        const seen = await items(w.reception, '/knowledge/clinic');
        expect(seen.map((i) => [i.kind, i.is_essential, i.read])).toEqual([['must', true, 'unread'], ['note', false, 'unread']]);
        const task = await openTask(readingTaskRef({ doctorId: null }, receptionStaff));
        expect(task).toMatchObject({ staff_id: receptionStaff, link: '/knowledge/clinic' });
        // The writer has read what they wrote: no task for them.
        expect(await openTask(readingTaskRef({ doctorId: null }, w.clinicianStaffId))).toBeUndefined();

        expect((await (await w.as(w.reception)).post('/knowledge/read', { item_ids: [seen[0]!.id] })).status).toBe(303);
        expect(await openTask(readingTaskRef({ doctorId: null }, receptionStaff))).toBeUndefined();
        expect((await items(w.reception, '/knowledge/clinic'))[0]!.read).toBe('current');
    });

    it('keeps the card short', async () => {
        const doc = await w.as(doctor);
        for (let i = 0; i < MAX_CARD_LINES; i++) expect((await doc.post('/knowledge/items', { doctor_id: doctorStaff, kind: 'must_not', title: `نباید شمارهٔ ${i + 1}` })).status).toBe(303);
        const full = await doc.post('/knowledge/items', { doctor_id: doctorStaff, kind: 'must_not', title: 'یکی بیشتر' });
        expect(full.body.errors).toHaveProperty('kind');
        // A card line keeps only its sentence: no link, always essential.
        await doc.post('/knowledge/items', { doctor_id: doctorStaff, kind: 'must', title: 'دستکش دوبل در جراحی', link_url: 'https://example.com', is_essential: false });
        const line = await db().selectFrom('knowledge_items').selectAll().where('id', '=', await lastItem()).executeTakeFirstOrThrow();
        expect(line).toMatchObject({ link_url: null, is_essential: 1 });
        await db().updateTable('knowledge_items').set({ is_active: 0 }).where('doctor_id', '=', doctorStaff).where('kind', '=', 'must_not').execute();
    });

    it('shows a doctor’s book only to the doctor, the manager and the doctor’s assistants', async () => {
        const doc = await w.as(doctor);
        expect((await doc.post('/knowledge/items', { doctor_id: doctorStaff, kind: 'note', title: 'بستن رابردم', link_url: 'https://www.aparat.com/v/abc', is_essential: true })).status).toBe(303);
        expect((await doc.post('/knowledge/items', { doctor_id: doctorStaff, kind: 'note', title: 'هک', link_url: 'javascript:alert(1)' })).body.errors).toHaveProperty('link_url');
        // Another doctor's book is not this doctor's to write.
        expect((await doc.post('/knowledge/items', { doctor_id: w.clinicianStaffId, kind: 'note', title: 'هک' })).status).toBe(403);

        expect((await (await w.as(w.assistant)).page(`/knowledge/doctors/${doctorStaff}`)).status).toBe(403);
        expect((await (await w.as(w.reception)).page(`/knowledge/doctors/${doctorStaff}`)).status).toBe(403);
        expect((await (await w.as(w.owner)).page(`/knowledge/doctors/${doctorStaff}`)).status).toBe(200);
        expect((await (await w.as(w.otherOwner)).page(`/knowledge/doctors/${doctorStaff}`)).status).toBe(404);
        // Only the doctor or the staff manager assigns.
        expect((await doc.post(`/knowledge/doctors/${doctorStaff}/assistants`, { assistant_id: assistantStaff })).status).toBe(403);
    });

    it('assigns an assistant even before they read, and the task closes when they confirm', async () => {
        const owner = await w.as(w.owner);
        const r = await owner.post(`/knowledge/doctors/${doctorStaff}/assistants`, { assistant_id: assistantStaff });
        expect(r.status).toBe(303);
        expect((await owner.post(`/knowledge/doctors/${doctorStaff}/assistants`, { assistant_id: assistantStaff })).body.errors).toHaveProperty('assistant_id');
        expect((await owner.post(`/knowledge/doctors/${doctorStaff}/assistants`, { assistant_id: doctorStaff })).body.errors).toHaveProperty('assistant_id');
        const ref = readingTaskRef({ doctorId: doctorStaff }, assistantStaff);
        expect(await openTask(ref)).toMatchObject({ staff_id: assistantStaff, link: `/knowledge/doctors/${doctorStaff}` });

        const page = (await (await w.as(doctor)).page(`/knowledge/doctors/${doctorStaff}`)).body.props;
        expect(page.readers).toEqual([expect.objectContaining({ staff_id: assistantStaff, progress: { essentials: 2, read: 0, changed: 0 } })]);

        const assistant = await w.as(w.assistant);
        const seen = await items(w.assistant, `/knowledge/doctors/${doctorStaff}`);
        const essentials = seen.filter((i) => i.is_essential).map((i) => i.id);
        expect((await assistant.post('/knowledge/read', { item_ids: essentials.slice(0, 1) })).status).toBe(303);
        expect(await openTask(ref)).toBeDefined();
        expect((await assistant.post('/knowledge/read', { item_ids: essentials })).status).toBe(303);
        expect(await openTask(ref)).toBeUndefined();
        // The assistant cannot confirm into a book they do not read.
        const other = await db().insertInto('knowledge_items').values({ clinic_id: w.clinicId, doctor_id: w.clinicianStaffId, kind: 'note', title: 'خصوصی' }).executeTakeFirstOrThrow();
        expect((await assistant.post('/knowledge/read', { item_ids: [Number(other.insertId)] })).status).toBe(403);
    });

    it('asks again after a real change, not after a spelling fix', async () => {
        const doc = await w.as(doctor);
        const ref = readingTaskRef({ doctorId: doctorStaff }, assistantStaff);
        const note = (await items(doctor, `/knowledge/doctors/${doctorStaff}`)).find((i) => i.title === 'بستن رابردم')!;
        await doc.put(`/knowledge/items/${note.id}`, { kind: 'note', title: 'بستن رابردم.', link_url: 'https://www.aparat.com/v/abc', is_essential: true, minor: true });
        expect(await openTask(ref)).toBeUndefined();
        await doc.put(`/knowledge/items/${note.id}`, { kind: 'note', title: 'بستن رابردم', body: 'از کلمپ شمارهٔ ۲ استفاده شود.', link_url: 'https://www.aparat.com/v/abc', is_essential: true });
        expect(await openTask(ref)).toBeDefined();
        expect((await items(w.assistant, `/knowledge/doctors/${doctorStaff}`)).find((i) => i.id === note.id)!.read).toBe('changed');
        // Removing the changed note leaves nothing to read: the task closes by itself.
        expect((await doc.delete(`/knowledge/items/${note.id}`)).status).toBe(303);
        expect(await openTask(ref)).toBeUndefined();
    });

    it('keeps pictures with a note and serves them only to the book’s readers', async () => {
        const doc = await w.as(doctor);
        await doc.post('/knowledge/items', { doctor_id: doctorStaff, kind: 'note', title: 'سینی قالب‌گیری' });
        const note = await lastItem();
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        const up = await doc.raw(`/knowledge/items/${note}/files?name=سینی`, png, 'image/png');
        expect(up.status).toBe(200);
        expect((await doc.raw(`/knowledge/items/${note}/files?name=x`, Buffer.from('not an image'), 'text/plain')).status).toBe(422);
        const url = `/knowledge/items/${note}/files/${up.body.id}`;
        expect((await (await w.as(w.assistant)).get(url)).status).toBe(200);
        expect((await (await w.as(w.reception)).get(url)).status).toBe(403);
    });

    it('puts the doctor’s card and the treatment’s notes on the day’s list, only for the book’s readers', async () => {
        const service = await w.serviceId('ortho_fixed');
        await (await w.as(doctor)).post('/knowledge/items', { doctor_id: doctorStaff, kind: 'note', title: 'چسباندن براکت', service_id: service, link_url: 'https://www.aparat.com/v/bond' });
        await (await w.as(w.owner)).post('/knowledge/items', { kind: 'note', title: 'رادیوگرافی پیش از براکت', service_id: service });
        const day = [{ clinician_id: doctorStaff, service_id: service }, { clinician_id: doctorStaff, service_id: null }];
        const forAssistant = await dayKnowledge(await w.user(w.assistant), day);
        expect(forAssistant.cards).toEqual([expect.objectContaining({ doctor: { id: doctorStaff, name: 'دکتر رضا موسوی' }, must: [expect.objectContaining({ title: 'دستکش دوبل در جراحی' })] })]);
        expect(forAssistant.notes[`${doctorStaff}:${service}`]!.map((n) => [n.title, n.has_video])).toEqual([['چسباندن براکت', true], ['رادیوگرافی پیش از براکت', false]]);
        const forDesk = await dayKnowledge(await w.user(w.reception), day);
        expect(forDesk.cards).toEqual([]);
        expect(forDesk.notes[`${doctorStaff}:${service}`]!.map((n) => n.title)).toEqual(['رادیوگرافی پیش از براکت']);
        expect((await (await w.as(w.reception)).page('/prep')).status).toBe(200);
    });

    it('ends an assignment: the book closes to the assistant and their task goes', async () => {
        const doc = await w.as(doctor);
        await doc.post('/knowledge/items', { doctor_id: doctorStaff, kind: 'must', title: 'پیش از صدا زدن پزشک، رادیوگرافی روی مانیتور باشد' });
        const ref = readingTaskRef({ doctorId: doctorStaff }, assistantStaff);
        expect(await openTask(ref)).toBeDefined();
        const owner = await w.as(w.owner);
        const overview = (await owner.page('/knowledge')).body.props;
        const assignment = overview.assignments.find((a: { assistant: { id: number } }) => a.assistant.id === assistantStaff);
        expect(assignment.progress).toMatchObject({ essentials: 2, read: 1 });
        expect((await owner.post(`/knowledge/assignments/${assignment.id}/end`)).status).toBe(303);
        expect(await openTask(ref)).toBeUndefined();
        expect((await (await w.as(w.assistant)).page(`/knowledge/doctors/${doctorStaff}`)).status).toBe(403);
        const mine = (await (await w.as(w.assistant)).page('/knowledge')).body.props;
        expect(mine.doctors).toEqual([]);
        expect(mine.clinic.mine).toMatchObject({ essentials: 1, read: 0 });
    });
});
