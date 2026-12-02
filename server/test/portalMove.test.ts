import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { noticeText } from '../src/domain/messaging/notices.js';
import { reminderLink, reminderToken } from '../src/domain/messaging/reminders.js';
import { appPeople } from '../src/domain/portal/portal.js';
import { bookAppointment, bookAsPatient, changeStatus } from '../src/domain/scheduling/booking.js';
import { addToWaitlist, offerLink, offerToken, runWaitlist } from '../src/domain/scheduling/waitlist.js';
import { applyCoreSettings, CoreSettingsError, resetCoreSettings } from '../src/domain/system/coreSettings.js';
import { signAppToken } from '../src/http/appApi.js';
import { assetVersion } from '../src/http/inertia.js';
import { addDays } from '../src/lib/time.js';
import { nextWeekday, World, xsrf } from './world.js';

/** The clinic's side of moving the portal into the patient app (decisions/0033). */
const SECRET = 'test-lab-secret';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PATIENT_IP = '203.0.113.9';
let w: World;

const linkAuth = (clinicId = w.clinicId) => `Bearer ${signAppToken({ clinic_id: clinicId, account_id: 0, mobile: '', scope: 'link' }, SECRET)}`;
const accountAuth = (account: number, mobile: string, clinicId = w.clinicId) => `Bearer ${signAppToken({ clinic_id: clinicId, account_id: account, mobile }, SECRET)}`;
const links = (clinicId = w.clinicId) => ({
    get: (url: string) => request(w.app).get(`/api/app/v1/links${url}`).set('Authorization', linkAuth(clinicId)).set('X-Client-Ip', PATIENT_IP),
    post: (url: string) => request(w.app).post(`/api/app/v1/links${url}`).set('Authorization', linkAuth(clinicId)).set('X-Client-Ip', PATIENT_IP),
});
const app = (account: number, mobile: string, as?: number) => {
    const auth = accountAuth(account, mobile);
    const pick = (r: request.Test) => (as !== undefined ? r.set('X-Clinic-Patient', String(as)) : r);
    return {
        get: (url: string) => pick(request(w.app).get(`/api/app/v1${url}`).set('Authorization', auth)),
        post: (url: string, data: object = {}) => pick(request(w.app).post(`/api/app/v1${url}`).set('Authorization', auth).send(data)),
        raw: (url: string, bytes: Buffer) => pick(request(w.app).post(`/api/app/v1${url}`).set('Authorization', auth).set('Content-Type', 'application/octet-stream').send(bytes)),
    };
};

async function patient(name: string, mobile: string | null, clinicId = w.clinicId) {
    const r = await db().insertInto('patients').values({ clinic_id: clinicId, first_name: name, last_name: 'رضایی', mobile, birth_date: '2012-03-01' }).executeTakeFirstOrThrow();
    return Number(r.insertId);
}
async function visit(patientId: number, day: string, start: string) {
    return (await bookAppointment(await w.user(w.reception), { patient_id: patientId, appointment_type_id: await w.typeId('consult'), day, start })).id;
}
const startsOf = async (id: number) => (await db().selectFrom('appointments').select('starts_at').where('id', '=', id).executeTakeFirstOrThrow()).starts_at;

beforeAll(async () => {
    w = await World.build();
});
afterEach(() => {
    resetCoreSettings();
});

describe('signed links through the lab', () => {
    it('shows and answers a reminder only with a link-scoped token of the link\'s own clinic, audited from the patient\'s address', async () => {
        const p = await patient('مریم', '09121230001');
        const id = await visit(p, nextWeekday(2, 7), '09:00');
        const token = reminderToken(id, await startsOf(id));

        expect((await request(w.app).get(`/api/app/v1/links/r/${token}`)).status).toBe(401);
        expect((await request(w.app).get(`/api/app/v1/links/r/${token}`).set('Authorization', accountAuth(1, '09121230001'))).status).toBe(401);
        // And a link token opens nothing else.
        expect((await request(w.app).get('/api/app/v1/home').set('Authorization', linkAuth())).status).toBe(401);
        expect((await links(w.otherClinicId).get(`/r/${token}`)).status).toBe(404);
        expect((await links().get(`/r/${id}.1.${'A'.repeat(22)}`)).status).toBe(404);

        const view = await links().get(`/r/${token}`);
        expect(view.status).toBe(200);
        expect(view.body).toMatchObject({ visit: { first_name: 'مریم' }, upcoming: true, confirmed_by_patient: false, can_cancel: true });
        expect(view.body.visit).not.toHaveProperty('last_name');

        const confirmed = await links().post(`/r/${token}/confirm`);
        expect(confirmed.status).toBe(200);
        expect(confirmed.body.confirmed_by_patient).toBe(true);
        const line = await db().selectFrom('audit_logs').select(['clinic_id', 'ip']).where('action', '=', 'appointment.patient_confirmed').where('subject_id', '=', id).executeTakeFirstOrThrow();
        expect(line).toEqual({ clinic_id: w.clinicId, ip: PATIENT_IP });

        const cancelled = await links().post(`/r/${token}/cancel`);
        expect(cancelled.status).toBe(200);
        expect(cancelled.body).toMatchObject({ upcoming: false, can_cancel: false });
        expect((await db().selectFrom('appointments').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status).toBe('cancelled_by_patient');
    });

    it('refuses a cancel too close to the visit, as the clinic\'s page does', async () => {
        const p = await patient('نیلوفر', '09121230002');
        const day = nextWeekday(3, 7);
        const id = await visit(p, day, '10:00');
        await db().updateTable('appointments').set({ starts_at: new Date(Date.now() + 3600_000) }).where('id', '=', id).execute();
        const token = reminderToken(id, await startsOf(id));
        const r = await links().post(`/r/${token}/cancel`);
        expect(r.status).toBe(422);
        expect(r.body.errors.visit).toContain('مطب');
    });

    it('declines and accepts waitlist offers, each only from its own link', async () => {
        const day = nextWeekday(3, 20);
        const holder = await patient('هستی', '09121230010');
        const first = await patient('آوا', '09121230011');
        const second = await patient('یاس', '09121230012');
        const type = await w.typeId('consult');
        const freed = await visit(holder, day, '11:00');
        const reception = await w.user(w.reception);
        await addToWaitlist(reception, { patient_id: first, appointment_type_id: type, earliest_day: addDays(day, -1), latest_day: addDays(day, 1), priority: 2 });
        await addToWaitlist(reception, { patient_id: second, appointment_type_id: type, earliest_day: day, latest_day: day });
        await changeStatus(reception, freed, 'cancelled_by_patient', 'تماس تلفنی');
        // Openings freed by earlier tests may go out too; only this one's offers are looked at.
        expect((await runWaitlist()).offered).toBeGreaterThanOrEqual(1);

        const offerTo = async (patientId: number) =>
            db().selectFrom('waitlist_offers as o').innerJoin('waitlist_entries as e', 'e.id', 'o.entry_id').select(['o.id', 'o.status']).where('e.patient_id', '=', patientId).where('o.opening_id', '=', freed).orderBy('o.id', 'desc').executeTakeFirstOrThrow();
        const one = await offerTo(first);
        expect((await links(w.otherClinicId).get(`/w/${offerToken(one.id)}`)).status).toBe(404);
        const seen = await links().get(`/w/${offerToken(one.id)}`);
        expect(seen.body).toMatchObject({ offer: { first_name: 'آوا', status: 'open' }, can_answer: true });
        const declined = await links().post(`/w/${offerToken(one.id)}/decline`);
        expect(declined.body).toMatchObject({ offer: { status: 'declined' }, can_answer: false });

        expect((await runWaitlist()).offered).toBeGreaterThanOrEqual(1);
        const two = await offerTo(second);
        const accepted = await links().post(`/w/${offerToken(two.id)}/accept`);
        expect(accepted.status).toBe(200);
        expect(accepted.body.offer.status).toBe('accepted');
        const booked = await db().selectFrom('appointments').select(['status', 'source']).where('patient_id', '=', second).executeTakeFirstOrThrow();
        expect(booked.source).toBe('patient');
        expect((await db().selectFrom('audit_logs').select('clinic_id').where('action', '=', 'waitlist.accepted').executeTakeFirstOrThrow()).clinic_id).toBe(w.clinicId);
    });
});

describe('PATIENT_LINKS_IN_APP', () => {
    it('leaves links and pages as they were while off', async () => {
        const p = await patient('سحر', '09121230020');
        const id = await visit(p, nextWeekday(1, 7), '09:30');
        const starts = await startsOf(id);
        expect(reminderLink(w.clinicId, id, starts)).toBe(`${config.appUrl}/r/${reminderToken(id, starts)}`);
        expect(offerLink(w.clinicId, 5)).toBe(`${config.appUrl}/w/${offerToken(5)}`);
        const page = await request(w.app).get(`/r/${reminderToken(id, starts)}`).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
        expect(page.body.component).toBe('Reminder');
        expect((await request(w.app).get('/portal')).headers.location).toBe('/portal/login');
    });

    it('when on, points new links into the app with the clinic named, and redirects old links and the portal there', async () => {
        await applyCoreSettings({ PATIENT_LINKS_IN_APP: true }, 1);
        const p = await patient('ترانه', '09121230021');
        const id = await visit(p, nextWeekday(2, 7), '09:30');
        const token = reminderToken(id, await startsOf(id));
        expect(reminderLink(w.clinicId, id, await startsOf(id))).toBe(`https://my.ortho.ir/r/${w.clinicId}.${token}`);
        expect(offerLink(w.clinicId, 5)).toBe(`https://my.ortho.ir/w/${w.clinicId}.${offerToken(5)}`);
        const v = { id, clinic_id: w.clinicId, patient_id: p, starts_at: new Date(), payment_due_at: null, first_name: 'ترانه', clinic_name: 'مطب', clinic_phone: null };
        expect(noticeText('booked', v)).toContain(`https://my.ortho.ir/r/${w.clinicId}.`);
        expect(noticeText('expired', v)).toContain('https://my.ortho.ir/');
        expect(noticeText('expired', v)).not.toContain('/portal');

        const old = await request(w.app).get(`/r/${token}`);
        expect(old.status).toBe(302);
        expect(old.headers.location).toBe(`https://my.ortho.ir/r/${w.clinicId}.${token}`);
        const inertia = await request(w.app).get(`/r/${token}`).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
        expect(inertia.status).toBe(409);
        expect(inertia.headers['x-inertia-location']).toBe(`https://my.ortho.ir/r/${w.clinicId}.${token}`);
        // A forged link is still refused here, not handed on.
        expect((await request(w.app).get(`/r/${id}.1.${'A'.repeat(22)}`)).status).toBe(404);
        expect((await request(w.app).get(`/w/5.${'A'.repeat(22)}`)).status).toBe(404);
        for (const page of ['/portal', '/portal/login', '/portal/clinics']) {
            const r = await request(w.app).get(page);
            expect([page, r.status, r.headers.location]).toEqual([page, 302, 'https://my.ortho.ir/']);
        }

        // A page left open during the switch still submits.
        const agent = request.agent(w.app);
        await agent.get('/login');
        const posted = await agent.post(`/r/${token}/confirm`).set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json');
        expect(posted.status).toBe(303);
        expect((await db().selectFrom('appointments').select('patient_confirmed_at').where('id', '=', id).executeTakeFirstOrThrow()).patient_confirmed_at).not.toBeNull();
    });

    it('takes the switch and the app\'s address from Core, refusing an empty or bad address', async () => {
        await applyCoreSettings({ PATIENT_LINKS_IN_APP: true, PATIENT_APP_URL: 'https://app.example.ir/' }, 2);
        expect(config.patientApp).toEqual({ linksInApp: true, url: 'https://app.example.ir' });
        expect(offerLink(3, 7)).toBe(`https://app.example.ir/w/3.${offerToken(7)}`);
        await expect(applyCoreSettings({ PATIENT_APP_URL: '' }, 3)).rejects.toBeInstanceOf(CoreSettingsError);
        await expect(applyCoreSettings({ PATIENT_LINKS_IN_APP: 'yes' }, 3)).rejects.toBeInstanceOf(CoreSettingsError);
        expect(config.patientApp.url).toBe('https://app.example.ir');
        resetCoreSettings();
        expect(config.patientApp).toEqual({ linksInApp: false, url: 'https://my.ortho.ir' });
    });
});

describe('the portal\'s functions in the app', () => {
    const PARENT = '09121230030';
    let self: number;
    let child: number;
    let stranger: number;

    beforeAll(async () => {
        self = await patient('پدرام', PARENT);
        await db().updateTable('patients').set({ app_account_id: 801 }).where('id', '=', self).execute();
        child = await patient('پرنیا', null);
        await db().insertInto('guardians').values({ clinic_id: w.clinicId, patient_id: child, name: 'پدرام رضایی', mobile: PARENT, relation: 'پدر', can_book: 0, can_pay: 1 }).execute();
        stranger = await patient('غریبه', null);
        await db().insertInto('guardians').values({ clinic_id: w.clinicId, patient_id: stranger, name: 'دیگری', mobile: '09121239999', relation: 'مادر', can_book: 1, can_pay: 1 }).execute();
    });

    it('lists the people a guardian may act for and acts for a child with the guardian\'s rights only', async () => {
        expect(await appPeople(w.clinicId, PARENT, self)).toEqual([
            { patient_id: self, name: 'پدرام رضایی', relation: 'خودم', can_book: true, can_pay: true, attached: true },
            { patient_id: child, name: 'پرنیا رضایی', relation: 'پدر', can_book: false, can_pay: true, attached: false },
        ]);
        const list = await app(801, PARENT).get('/people');
        expect(list.body.people.map((p: { id: number; attached: boolean }) => [p.id, p.attached])).toEqual([[self, true], [child, false]]);

        const asChild = await app(801, PARENT, child).get('/home');
        expect(asChild.status).toBe(200);
        expect(asChild.body.person).toMatchObject({ patient_id: child, relation: 'پدر', can_book: false });
        expect((await app(801, PARENT, stranger).get('/home')).status).toBe(404);
        expect((await app(801, PARENT, 0).get('/home')).status).toBe(404);

        const id = await visit(child, nextWeekday(1, 8), '12:00');
        const cancel = await app(801, PARENT, child).post(`/visits/${id}/cancel`);
        expect(cancel.status).toBe(403);
        expect((await app(801, PARENT).post(`/visits/${id}/cancel`)).status).toBe(404);
    });

    it('lists, opens and takes documents, encrypted and audited, never another person\'s', async () => {
        const me = app(801, PARENT);
        expect((await me.raw('/documents?kind=contract', PNG)).status).toBe(422);
        const up = await me.raw('/documents?kind=opg&title=OPG', PNG);
        expect(up.status).toBe(201);
        const stored = await db().selectFrom('documents').select(['patient_id', 'source', 'file_path']).where('id', '=', up.body.id).executeTakeFirstOrThrow();
        expect(stored).toMatchObject({ patient_id: self, source: 'patient' });

        const list = await me.get('/documents');
        expect(list.body.documents.map((d: { id: number; pending: boolean }) => [d.id, d.pending])).toEqual([[up.body.id, true]]);
        expect(list.body.kinds.map((k: { value: string }) => k.value)).toContain('opg');

        const file = await me.get(`/documents/${up.body.id}`).buffer(true).parse((res, done) => {
            const parts: Buffer[] = [];
            res.on('data', (c: Buffer) => parts.push(c));
            res.on('end', () => done(null, Buffer.concat(parts)));
        });
        expect(file.status).toBe(200);
        expect(file.headers['content-type']).toBe('image/png');
        expect(file.headers['cache-control']).toContain('no-store');
        expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'document.viewed').where('subject_id', '=', self).executeTakeFirst()).toBeTruthy();

        expect((await app(801, PARENT, child).get(`/documents/${up.body.id}`)).status).toBe(404);
        const theirs = await patient('دیگر', '09121230031');
        await db().updateTable('patients').set({ app_account_id: 802 }).where('id', '=', theirs).execute();
        expect((await app(802, '09121230031').get(`/documents/${up.body.id}`)).status).toBe(404);
    });

    it('pays a visit card-to-card with a receipt, for finance to check', async () => {
        const type = await w.typeId('adjustment');
        await db().updateTable('appointment_types').set({ fee: 400_000 }).where('id', '=', type).execute();
        await db().updateTable('clinics').set({ card_number: '6037991234567890', card_holder: 'دکتر نمونه' }).where('id', '=', w.clinicId).execute();
        const a = await bookAsPatient({ kind: 'patient', clinicId: w.clinicId, mobile: PARENT }, { patient_id: self, appointment_type_id: type, day: nextWeekday(1, 9), start: '10:00' });
        const me = app(801, PARENT);

        const home = await me.get('/home');
        expect(home.body.card_payment).toBe(true);
        const options = await me.get(`/visits/${a.id}/pay`);
        expect(options.body).toMatchObject({ due: 400_000, status: 'pending_payment', methods: { card: { number: '6037991234567890' } } });

        expect((await me.post(`/visits/${a.id}/pay/card`, { tracking_code: '12' })).status).toBe(422);
        const sent = await me.post(`/visits/${a.id}/pay/card`, { tracking_code: '۵۵۵۶۶۶', card_last4: '1234' });
        expect(sent.status).toBe(201);
        expect((await app(802, '09121230031').raw(`/payments/${sent.body.payment_id}/receipt`, PNG)).status).toBe(404);
        expect((await me.raw(`/payments/${sent.body.payment_id}/receipt`, PNG)).status).toBe(200);
        const row = await db().selectFrom('payments').select(['status', 'method', 'tracking_code', 'receipt_document_id', 'payer_mobile']).where('id', '=', sent.body.payment_id).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ status: 'submitted', method: 'card', tracking_code: '555666', payer_mobile: PARENT });
        expect(row.receipt_document_id).toBeTruthy();
        // The receipt is finance's, not one of the patient's documents.
        expect((await me.get('/documents')).body.documents.map((d: { kind: string }) => d.kind)).not.toContain('payment_receipt');
        await db().updateTable('appointment_types').set({ fee: 0 }).where('id', '=', type).execute();
    });
});
