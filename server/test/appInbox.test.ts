import { beforeAll, describe, expect, it } from 'vitest';
import type { Response as SuperResponse, SuperAgentRequest } from 'superagent';
import { fakeEvents } from '../src/domain/lab/fake/events.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
// After index.js, which registers every fake file; importing inbox.js first would start the module cycle from the wrong end.
import { seedInbox } from '../src/domain/lab/fake/inbox.js';
import { fakePatientMessage } from '../src/domain/lab/fake/inbox.js';
import { fakeIncidentReport } from '../src/domain/lab/fake/incidents.js';
import { db } from '../src/db/index.js';
import { World } from './world.js';

/** The patient-app screens against the fake lab (LAB_DRIVER=fake from test/setup.ts). */
let w: World;

beforeAll(async () => {
    w = await World.build();
    fakeLab.reset();
    seedInbox();
});

describe('inbox', () => {
    it('lists conversations from the lab, newest first with unread counts and treatment', async () => {
        const me = await w.as(w.owner);
        const page = await me.page('/app/inbox');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('App/Inbox');
        const c = page.body.props.conversations;
        expect(c.map((x: { account_id: number }) => x.account_id)).toEqual([101, 102]);
        expect(c[0]).toMatchObject({ name: 'مینا کریمی', treatment: 'الاینر', unread: 2 });
        expect(c[0].last_message).toContain('طبیعی');
        expect(page.body.props.replies.length).toBeGreaterThan(2);
        expect(page.body.props.modules).toEqual({ app: true, lab: false, clinic: true, ortho_ir: false, space: false });
    });

    it('serves a thread as JSON with `after`', async () => {
        const me = await w.as(w.owner);
        const all = await me.json('/app/inbox/101.json');
        expect(all.status).toBe(200);
        expect(all.body.messages).toHaveLength(2);
        const later = await me.json('/app/inbox/101.json?after=2');
        expect(later.body.messages.map((m: { id: number }) => m.id)).toEqual([3]);
        expect((await me.json('/app/inbox/999.json')).status).toBe(404);
        // Opening the chat is audited once; the open page's polling (`after`) is not (decisions/0046).
        const views = await db().selectFrom('audit_logs').select(['subject_type', 'subject_id']).where('action', '=', 'app.chat.viewed').execute();
        expect(views).toEqual([{ subject_type: 'app_account', subject_id: 101 }]);
    });

    it('lets the secretary answer; sending marks the thread read and the badge drops', async () => {
        const desk = await w.as(w.reception);
        const before = await desk.json('/app/inbox/badges.json');
        expect(before.body.unread).toBe(3);
        const empty = await desk.post('/app/inbox/101', { body: '  ' });
        expect(empty.status).toBe(422);
        const sent = await desk.post('/app/inbox/101', { body: 'سلام مینا جان، کمی تنگی طبیعی است.' });
        expect(sent.status).toBe(200);
        expect(sent.body.message).toMatchObject({ sender: 'clinic', sender_name: 'reception', account_id: 101 });
        const thread = await desk.json('/app/inbox/101.json');
        expect(thread.body.messages).toHaveLength(3);
        expect(thread.body.messages.filter((m: { sender: string; read_at: string | null }) => m.sender === 'patient').every((m: { read_at: string | null }) => m.read_at)).toBe(true);
        expect((await desk.json('/app/inbox/badges.json')).body.unread).toBe(1);
        const read = await desk.put('/app/inbox/102/read');
        expect(read.status).toBe(200);
        expect((await desk.json('/app/inbox/badges.json')).body.unread).toBe(0);
    });

    it('staff with app.messages read the inbox, finance does not by default; guests are sent to login', async () => {
        const helper = await w.as(w.assistant);
        expect((await helper.page('/app/inbox')).status).toBe(200);
        expect((await helper.page('/app/incidents')).status).toBe(200);
        expect((await helper.page('/app/photos')).status).toBe(200);
        const finance = await w.as(w.finance);
        expect((await finance.page('/app/inbox')).status).toBe(403);
        expect((await finance.json('/app/inbox/101.json')).status).toBe(403);
        const guest = await w.guest().get('/app/inbox');
        expect(guest.status).toBe(302);
        expect(guest.headers.location).toBe('/login');
    });
});

describe('live events', () => {
    const readOneEvent = (req: SuperAgentRequest) =>
        new Promise<{ status: number; type: string; text: string }>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('no event within 5s')), 5000);
            req.buffer(true)
                .parse((res: SuperResponse, cb) => {
                    let text = '';
                    (res as unknown as NodeJS.ReadableStream).on('data', (chunk: Buffer) => {
                        text += chunk.toString('utf8');
                        if (/\nevent: \w+\ndata: .*\n\n/.test(text)) {
                            clearTimeout(timer);
                            cb(null, text);
                            (res as unknown as { destroy(): void }).destroy();
                        }
                    });
                })
                .then((r) => resolve({ status: r.status, type: r.headers['content-type'], text: String(r.body) }), (e: unknown) => {
                    // the stream is cut once an event arrived; the data already came through
                    if (e && typeof e === 'object' && 'rawResponse' in e) resolve({ status: 200, type: '', text: String((e as { rawResponse: string }).rawResponse) });
                    else reject(e);
                });
        });

    it('proxies the lab stream behind the session, honouring `after`', async () => {
        const me = await w.as(w.owner);
        const last = fakeEvents.since(w.clinicId, 0).at(-1)?.id ?? 0;
        expect(last).toBeGreaterThan(0);
        fakePatientMessage(w.clinicId, 102, 'ممنون، منتظرم.');
        // Everything up to `last` was seen already: the first frame is the patient's message.
        const out = await readOneEvent(me.get(`/app/events?after=${last}`));
        expect(out.status).toBe(200);
        expect(out.type).toContain('text/event-stream');
        expect(out.text).toContain('retry: 3000');
        expect(out.text).toMatch(/\nid: (\d+)\nevent: message\ndata: \{"account_id":102,.*"sender":"patient"/);
        expect(Number(/\nid: (\d+)\n/.exec(out.text)![1])).toBe(last + 1);
    });

    it('needs a staff session', async () => {
        expect((await w.guest().get('/app/events').set('Accept', 'application/json')).status).toBe(401);
    });
});

describe('emergency queue', () => {
    it('lists open incidents, urgent first, with Persian kind labels and the patient', async () => {
        const me = await w.as(w.owner);
        const page = await me.page('/app/incidents');
        expect(page.body.component).toBe('App/Incidents');
        const rows = page.body.props.incidents;
        expect(rows.map((i: { id: number }) => i.id)).toEqual([1, 2]);
        expect(rows[0]).toMatchObject({ severity: 'urgent', kind_label: 'سیم آزاردهنده', patient_name: 'مینا کریمی', clinic_patient_id: 1, has_photo: true });
        expect(page.body.props.kinds.appliance_broken).toBe('شکستن دستگاه');
        const photo = await me.get('/app/incidents/1/photo');
        expect(photo.status).toBe(200);
        expect(photo.headers['content-type']).toContain('image/png');
        expect((await me.get('/app/incidents/2/photo')).status).toBe(404);
    });

    it('the secretary moves an incident through seen → scheduled → closed; a new report shows up live', async () => {
        const desk = await w.as(w.reception);
        expect((await desk.put('/app/incidents/1', { status: 'nonsense' })).status).toBe(422);
        const seen = await desk.put('/app/incidents/1', { status: 'seen' });
        expect(seen.status).toBe(200);
        expect(seen.body.incident.status).toBe('seen');
        expect((await desk.put('/app/incidents/1', { status: 'scheduled' })).body.incident.status).toBe('scheduled');
        expect((await desk.put('/app/incidents/1', { status: 'closed' })).body.incident.status).toBe('closed');
        expect((await desk.json('/app/inbox/badges.json')).body.incidents).toBe(1);
        fakeIncidentReport(w.clinicId, 101, 'trauma', 'urgent', 'افتادم و دندانم لق شد.');
        const page = await desk.page('/app/incidents');
        expect(page.body.props.incidents[0]).toMatchObject({ kind: 'trauma', kind_label: 'ضربه به دندان', severity: 'urgent' });
        expect((await desk.json('/app/inbox/badges.json')).body.incidents).toBe(2);
        expect((await desk.put('/app/incidents/999', { status: 'seen' })).status).toBe(404);
    });
});

describe('photo review', () => {
    it('shows sets awaiting review first, then recent ones, and serves files and the ZIP', async () => {
        const me = await w.as(w.owner);
        const page = await me.page('/app/photos');
        expect(page.body.component).toBe('App/Photos');
        const sets = page.body.props.sets;
        expect(sets.map((s: { id: number }) => s.id)).toEqual([2, 3, 1]);
        expect(sets[0]).toMatchObject({ patient_name: 'مینا کریمی', treatment: 'الاینر', review: null });
        expect(sets[0].photos).toHaveLength(5);
        expect(page.body.props.views.frontal).toBe('روبه‌رو');
        const file = await me.get('/app/photos/6');
        expect(file.headers['content-type']).toContain('image/png');
        expect((await me.get('/app/photos/6?thumb=1')).status).toBe(200);
        expect(await db().selectFrom('audit_logs').select('subject_id').where('action', '=', 'app.photo.viewed').execute()).toContainEqual({ subject_id: 6 });
        expect((await me.get('/app/photos/999')).status).toBe(404);
        const zip = await me.get('/app/photos/sets/2/zip');
        expect(zip.status).toBe(200);
        expect(zip.headers['content-type']).toContain('application/zip');
        expect(zip.headers['content-disposition']).toContain('photos-2.zip');
    });

    it('only a clinician reviews; a retake needs a note', async () => {
        const desk = await w.as(w.reception);
        expect((await desk.put('/app/photos/sets/2', { review: 'ok' })).status).toBe(403);
        const me = await w.as(w.owner);
        expect((await me.put('/app/photos/sets/2', { review: 'retake', note: '' })).status).toBe(422);
        const ok = await me.put('/app/photos/sets/2', { review: 'ok' });
        expect(ok.status).toBe(200);
        expect(ok.body.set).toMatchObject({ id: 2, review: 'ok', reviewed_by: 'دکتر سارا احمدی' });
        const retake = await me.put('/app/photos/sets/3', { review: 'retake', note: 'عکس فک بالا تار است.' });
        expect(retake.body.set).toMatchObject({ review: 'retake', review_note: 'عکس فک بالا تار است.' });
        expect((await me.json('/app/inbox/badges.json')).body.photos).toBe(0);
        const page = await me.page('/app/photos');
        expect(page.body.props.sets.map((s: { id: number }) => s.id)).toEqual([2, 3, 1]);
    });

    it('saves an accepted set into the record once, never a retake', async () => {
        const me = await w.as(w.owner);
        const patient = { id: await w.patient(w.clinicId, 'مینا کریمی') };
        await db().updateTable('patients').set({ app_account_id: 101 }).where('id', '=', patient.id).execute();
        const docs = () => db().selectFrom('documents').select(['title', 'kind', 'view', 'source', 'source_ref', 'accepted_at']).where('patient_id', '=', patient.id).where('source_ref', 'like', 'app-photo:%').execute();
        expect(await docs()).toHaveLength(0);
        expect((await me.post('/app/photos/sets/2/save', {})).status).toBe(303);
        const saved = await docs();
        expect(saved).toHaveLength(5);
        expect(saved[0]).toMatchObject({ kind: 'photos', source: 'patient' });
        expect(saved[0].title).toContain('عکس اپلیکیشن');
        // The app's five views are pictures of the standard series (decisions/0066).
        expect(saved.map((d) => d.view).sort()).toEqual(['intra_front', 'intra_left', 'intra_right', 'occlusal_lower', 'occlusal_upper']);
        expect(saved.every((d) => d.accepted_at)).toBe(true);
        expect((await me.post('/app/photos/sets/2/save', {})).status).toBe(303);
        expect(await docs()).toHaveLength(5);
        expect((await me.post('/app/photos/sets/3/save', {})).status).toBe(303);
        expect((await (await w.as(w.reception)).post('/app/photos/sets/2/save', {})).status).toBe(403);
        const sets = (await me.page('/app/photos')).body.props.sets as Array<{ id: number; review: string; photos: Array<{ id: number }> }>;
        const retakeRefs = sets.find((s) => s.id === 3)!.photos.map((p) => `app-photo:${p.id}`);
        expect((await db().selectFrom('documents').select('id').where('source_ref', 'in', retakeRefs).execute())).toHaveLength(0);
    });
});
