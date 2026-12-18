import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { expireBookings } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { assetVersion } from '../src/http/inertia.js';
import { signAppToken } from '../src/http/appApi.js';
import { World, xsrf } from './world.js';

let w: World;
beforeAll(async () => {
    w = await World.build();
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

/** The patient app's return address the lab allows (LAB_URL's origin in the tests). */
const APP = 'http://127.0.0.1:3200/app/clinic';

/**
 * A patient in the patient app, through the lab's bridge (/api/app/v1): the web portal is closed (decisions/0391),
 * so the portal's rules are checked where patients now reach them. The account is attached to the patient here.
 */
async function appAs(patient: number) {
    const { mobile } = await db().selectFrom('patients').select('mobile').where('id', '=', patient).executeTakeFirstOrThrow();
    const account = 70_000 + patient;
    await db().updateTable('patients').set({ app_account_id: account }).where('id', '=', patient).execute();
    const auth = () => `Bearer ${signAppToken({ clinic_id: w.clinicId, account_id: account, mobile: mobile ?? '' }, 'test-lab-secret')}`;
    return {
        json: (url: string) => request(w.app).get(`/api/app/v1${url}`).set('Authorization', auth()),
        post: (url: string, data: object = {}) => request(w.app).post(`/api/app/v1${url}`).set('Authorization', auth()).send(data),
        raw: (url: string, body: Buffer) => request(w.app).post(`/api/app/v1${url}`).set('Authorization', auth()).set('Content-Type', 'application/octet-stream').send(body),
        get: (url: string) => request(w.app).get(`/api/app/v1${url}`).set('Authorization', auth()),
    };
}

/** A patient on the fixed-appliance process with the monthly visit (self-bookable) open. */
async function patientAtAdjustment(name: string, mobile: string): Promise<{ patient: number; stage: number }> {
    const owner = await w.user(w.owner);
    const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: name, last_name: 'رضایی', mobile, birth_date: '2009-01-01' }).executeTakeFirstOrThrow();
    const patient = Number(r.insertId);
    await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
    await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
    await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
    const stage = await w.openStage(patient);
    assert.equal(stage.stage_key, 'adjustment');
    return { patient, stage: stage.id };
}

async function firstSlot(p: Awaited<ReturnType<typeof appAs>>, url: string) {
    const r = await p.json(url).expect(200);
    const d = r.body.days[0];
    expect(d, JSON.stringify(r.body)).toBeTruthy();
    return { day: d.day as string, start: d.times[0] as string, all: r.body.days as Array<{ day: string; times: string[] }> };
}

describe('the closed portal (decisions/0391)', () => {
    it('shows every portal page as the way to the app, and closes sign-in and every write', async () => {
        const patient = await w.patient(w.clinicId, 'سارا');
        await db().updateTable('patients').set({ mobile: '09351110001' }).where('id', '=', patient).execute();
        const guest = request.agent(w.app);
        for (const page of ['/portal', '/portal/login', '/portal/clinics', '/portal/appointments/1/pay']) {
            const r = await guest.get(page).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
            expect([page, r.status, r.body.component, r.body.props.app_url]).toEqual([page, 200, 'Portal/Moved', `${config.patientApp.url}/`]);
        }
        await guest.get('/login');
        lastLoggedCode.delete('09351110001');
        for (const url of ['/portal/login/code', '/portal/login', '/portal/clinics', '/portal/appointments', '/portal/appointments/1/cancel', '/portal/waitlist']) {
            const r = await guest.post(url).set('X-XSRF-TOKEN', xsrf(guest)).set('Accept', 'application/json').send({ mobile: '09351110001', code: '12345' });
            expect([url, r.status, r.body.message]).toEqual([url, 410, 'portal_closed']);
        }
        expect((await guest.delete('/portal/waitlist/1').set('X-XSRF-TOKEN', xsrf(guest)).set('Accept', 'application/json')).status).toBe(410);
        // No code was made or sent, and nobody signed in.
        expect(lastLoggedCode.get('09351110001')).toBeUndefined();
        expect(await db().selectFrom('otp_codes').select('id').where('mobile', '=', '09351110001').execute()).toEqual([]);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'portal.login').execute()).toEqual([]);
        // An Inertia form left open shows the page instead of an error.
        const inertia = await guest.post('/portal/appointments').set('X-XSRF-TOKEN', xsrf(guest)).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
        expect(inertia.body.component).toBe('Portal/Moved');
    });
});

describe('online booking and payment', () => {
    it('books an open self-bookable visit inside its window, waits for payment, and confirms it when paid online', async () => {
        const { patient, stage } = await patientAtAdjustment('آوا', '09351110010');
        await db().updateTable('appointment_types').set({ fee: 500_000 }).where('id', '=', await w.typeId('adjustment')).execute();
        const p = await appAs(patient);
        const home = await p.json('/home').expect(200);
        const item = home.body.to_book.find((s: { stage_instance_id: number }) => s.stage_instance_id === stage);
        expect(item).toMatchObject({ self_bookable: true, fee: 500_000 });

        const slot = await firstSlot(p, `/stages/${stage}/slots`);
        expect(slot.day >= item.window.from && slot.day <= item.window.to).toBe(true);
        // A day outside the window is refused.
        await p.post('/visits', { stage_instance_id: stage, day: '2020-01-01', start: '10:00' }).expect(422);
        const booked = await p.post('/visits', { stage_instance_id: stage, day: slot.day, start: slot.start });
        expect(booked.status).toBe(201);
        const a = await db().selectFrom('appointments').selectAll().where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(a).toMatchObject({ status: 'pending_payment', source: 'patient', created_by: null });
        // deadline mode, 72 hours before the visit
        expect(Math.round((a.starts_at.getTime() - a.payment_due_at!.getTime()) / 3600_000)).toBe(72);
        expect(booked.body.id).toBe(a.id);

        const pay = await p.json(`/visits/${a.id}/pay`).expect(200);
        expect(pay.body).toMatchObject({ due: 500_000, methods: { zarinpal: true, card: null } });
        const go = await p.post(`/visits/${a.id}/pay`, { return_url: APP }).expect(200);
        const back = new URL(go.body.url);
        expect(back.pathname).toBe('/portal/pay/callback');
        await request(w.app).get(back.pathname + back.search).expect(303);
        // The same return twice changes nothing.
        await request(w.app).get(back.pathname + back.search).expect(303);
        const after = await db().selectFrom('appointments').select(['status', 'payment_due_at']).where('id', '=', a.id).executeTakeFirstOrThrow();
        expect(after).toEqual({ status: 'confirmed', payment_due_at: null });
        const paid = await db().selectFrom('payments').select(['status', 'amount', 'method']).where('appointment_id', '=', a.id).execute();
        expect(paid).toEqual([{ status: 'paid', amount: 500_000, method: 'zarinpal' }]);

        // Moving a paid visit keeps it confirmed and carries the payment.
        const other = slot.all.find((d) => d.day !== slot.day) ?? slot.all[0];
        const moved = await p.post(`/visits/${a.id}/move`, { day: other.day, start: other.times[other.times.length - 1] });
        expect(moved.status, JSON.stringify(moved.body)).toBe(200);
        const next = await db().selectFrom('appointments').select(['id', 'status', 'rescheduled_from_id']).where('patient_id', '=', patient).where('status', 'in', ['confirmed', 'pending_payment']).executeTakeFirstOrThrow();
        expect(next).toMatchObject({ status: 'confirmed', rescheduled_from_id: a.id });
        expect((await db().selectFrom('payments').select('appointment_id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).appointment_id).toBe(next.id);

        // Cancelling a paid visit asks finance to refund or credit.
        await p.post(`/visits/${next.id}/cancel`).expect(200);
        expect((await db().selectFrom('appointments').select('status').where('id', '=', next.id).executeTakeFirstOrThrow()).status).toBe('cancelled_by_patient');
        const task = await db().selectFrom('tasks').select(['assignee_role', 'title']).where('patient_id', '=', patient).where('assignee_role', '=', 'finance').executeTakeFirstOrThrow();
        expect(task.title).toContain('بازگشت وجه');
    });

    it('holds to the clinic rules: no change close to the visit, a limit on moves, staff-only types', async () => {
        const { patient, stage } = await patientAtAdjustment('رها', '09351110011');
        await db().updateTable('appointment_types').set({ fee: 0 }).where('id', '=', await w.typeId('adjustment')).execute();
        const p = await appAs(patient);
        const slot = await firstSlot(p, `/stages/${stage}/slots`);
        await p.post('/visits', { stage_instance_id: stage, day: slot.day, start: slot.start }).expect(201);
        let a = await db().selectFrom('appointments').select(['id', 'status']).where('patient_id', '=', patient).where('status', '=', 'confirmed').executeTakeFirstOrThrow();
        expect(a.status).toBe('confirmed');

        await setPolicy(w.clinicId, 'clinic', 0, 'cancel.patient', { mode: 'until', hours: 48, max_reschedules: 1 }, w.owner.id);
        const target = slot.all[slot.all.length - 1];
        await p.post(`/visits/${a.id}/move`, { day: target.day, start: target.times[0] }).expect(200);
        a = await db().selectFrom('appointments').select(['id', 'status']).where('patient_id', '=', patient).where('status', '=', 'confirmed').executeTakeFirstOrThrow();
        const again = await p.post(`/visits/${a.id}/move`, { day: slot.day, start: slot.start });
        expect(again.status).toBe(422);
        expect(again.body.errors.day).toContain('۱ بار');

        await setPolicy(w.clinicId, 'clinic', 0, 'cancel.patient', { mode: 'off', hours: 48, max_reschedules: 1 }, w.owner.id);
        const cancel = await p.post(`/visits/${a.id}/cancel`);
        expect(cancel.status).toBe(422);
        expect(cancel.body.errors.status).toContain('پذیرش');
        await setPolicy(w.clinicId, 'clinic', 0, 'cancel.patient', { mode: 'until', hours: 48, max_reschedules: 2 }, w.owner.id);

        // Someone else's visit does not exist for this person.
        const stranger = await appAs(await w.patient(w.clinicId, 'غریبه'));
        await stranger.post(`/visits/${a.id}/cancel`).expect(404);
        await stranger.json(`/stages/${stage}/slots`).expect(404);

        // Bonding is not self-bookable: the portal refuses even when the stage is open.
        const owner = await w.user(w.owner);
        const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'کیان', last_name: 'رضایی', mobile: '09351110012' }).executeTakeFirstOrThrow();
        await startTreatment(owner, Number(r.insertId), { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await completeStage(owner, (await w.openStage(Number(r.insertId))).id, 'done', { reason: 'آزمون' });
        const bonding = await w.openStage(Number(r.insertId));
        const k = await appAs(Number(r.insertId));
        const refused = await k.json(`/stages/${bonding.id}/slots`);
        expect(refused.status).toBe(422);
        expect(refused.body.errors.stage_instance_id).toContain('پذیرش');
    });

    it('takes card transfers for finance to check, and lets reception record desk payments', async () => {
        const { patient, stage } = await patientAtAdjustment('مهسا', '09351110020');
        await db().updateTable('appointment_types').set({ fee: 300_000 }).where('id', '=', await w.typeId('adjustment')).execute();
        await db().updateTable('clinics').set({ card_number: '6037991234567890', card_holder: 'دکتر سارا احمدی' }).where('id', '=', w.clinicId).execute();
        const p = await appAs(patient);
        const slot = await firstSlot(p, `/stages/${stage}/slots`);
        await p.post('/visits', { stage_instance_id: stage, day: slot.day, start: slot.start }).expect(201);
        const a = await db().selectFrom('appointments').select(['id']).where('patient_id', '=', patient).where('status', '=', 'pending_payment').executeTakeFirstOrThrow();

        const sent = await p.post(`/visits/${a.id}/pay/card`, { tracking_code: '۱۲۳۴۵۶', card_last4: '4321' }).expect(201);
        await p.raw(`/payments/${sent.body.payment_id}/receipt`, PNG).expect(200);
        // The desk heard of the online booking and finance of the transfer (decisions/0104).
        const told = await db().selectFrom('notifications as n').innerJoin('staff as s', 's.id', 'n.staff_id').select(['n.event', 's.role']).where('n.clinic_id', '=', w.clinicId).where('n.dedupe_key', 'in', [`appointment:${a.id}`, `payment:${sent.body.payment_id}`]).orderBy('n.id').execute();
        expect(told).toEqual(expect.arrayContaining([{ event: 'appointment.booked_online', role: 'reception' }, { event: 'payment.card_submitted', role: 'finance' }]));
        const waiting = await db().selectFrom('appointments').select(['status', 'payment_due_at']).where('id', '=', a.id).executeTakeFirstOrThrow();
        expect(waiting).toEqual({ status: 'pending_payment', payment_due_at: null });
        // While finance decides, the visit does not expire.
        expect(await expireBookings(new Date(Date.now() + 90 * 86400_000))).toBe(0);
        await p.post(`/visits/${a.id}/pay/card`, { tracking_code: '999999' }).expect(422);

        // Reception cannot approve transfers; finance can, and the page lists it with its receipt.
        const reception = await w.as(w.reception);
        await reception.post(`/payments/${sent.body.payment_id}/review`, { approve: true }).expect(403);
        const finance = await w.as(w.finance);
        const page = await finance.page('/payments').expect(200);
        const row = page.body.props.submitted.find((x: { id: number }) => x.id === sent.body.payment_id);
        expect(row).toMatchObject({ tracking_code: '123456', card_pan: '****4321', amount: 300_000 });
        expect(row.receipt_document_id).toBeTruthy();
        await finance.get(`/documents/${row.receipt_document_id}`).expect(200).expect('Content-Type', 'image/png');
        await finance.post(`/payments/${sent.body.payment_id}/review`, { approve: false }).expect(422);
        await finance.post(`/payments/${sent.body.payment_id}/review`, { approve: false, note: 'واریزی پیدا نشد' }).expect(303);
        const rejected = await db().selectFrom('appointments').select(['status', 'payment_due_at']).where('id', '=', a.id).executeTakeFirstOrThrow();
        expect(rejected.status).toBe('pending_payment');
        expect(rejected.payment_due_at).not.toBeNull();

        // The patient pays at the desk instead: reception records it and the visit is confirmed.
        await w.as(w.assistant).then((as) => as.post(`/appointments/${a.id}/payments`, { amount: 300000, method: 'cash' }).expect(403));
        await reception.post(`/appointments/${a.id}/payments`, { amount: 300000, method: 'pos' }).expect(303);
        expect((await db().selectFrom('appointments').select('status').where('id', '=', a.id).executeTakeFirstOrThrow()).status).toBe('confirmed');
    });

    it('lets staff confirm an unpaid visit only with a reason, and expires unpaid ones at the deadline', async () => {
        const { patient, stage } = await patientAtAdjustment('شیوا', '09351110030');
        await db().updateTable('appointment_types').set({ fee: 200_000 }).where('id', '=', await w.typeId('adjustment')).execute();
        await setPolicy(w.clinicId, 'clinic', 0, 'payment.gate', { mode: 'immediate', deadline_hours: 0 }, w.owner.id);
        const p = await appAs(patient);
        const slot = await firstSlot(p, `/stages/${stage}/slots`);
        await p.post('/visits', { stage_instance_id: stage, day: slot.day, start: slot.start }).expect(201);
        const a = await db().selectFrom('appointments').select(['id', 'payment_due_at']).where('patient_id', '=', patient).where('status', '=', 'pending_payment').executeTakeFirstOrThrow();
        // immediate: the hold time (15 minutes by default)
        expect(Math.round((a.payment_due_at!.getTime() - Date.now()) / 60_000)).toBe(15);

        const reception = await w.as(w.reception);
        await reception.post(`/appointments/${a.id}/status`, { status: 'confirmed' }).expect(422);
        expect(await expireBookings(new Date(Date.now() + 20 * 60_000))).toBe(1);
        expect((await db().selectFrom('appointments').select('status').where('id', '=', a.id).executeTakeFirstOrThrow()).status).toBe('expired');
        // The stage is open again for booking.
        const again = await p.json('/home').expect(200);
        expect(again.body.to_book.some((s: { stage_instance_id: number }) => s.stage_instance_id === stage)).toBe(true);

        await p.post('/visits', { stage_instance_id: stage, day: slot.day, start: slot.start }).expect(201);
        const b = await db().selectFrom('appointments').select('id').where('patient_id', '=', patient).where('status', '=', 'pending_payment').executeTakeFirstOrThrow();
        await reception.post(`/appointments/${b.id}/status`, { status: 'confirmed', reason: 'بیمار قدیمی، در مطب پرداخت می‌کند' }).expect(303);
        expect((await db().selectFrom('appointments').select('status').where('id', '=', b.id).executeTakeFirstOrThrow()).status).toBe('confirmed');
        await setPolicy(w.clinicId, 'clinic', 0, 'payment.gate', { mode: 'deadline', deadline_hours: 72 }, w.owner.id);
    });
});

describe('patient files', () => {
    it('stores uploads encrypted, accepts only images and PDFs, and counts a patient upload only after staff accept it', async () => {
        const patient = await w.patient(w.clinicId, 'لیلا');
        await db().updateTable('patients').set({ mobile: '09351110040' }).where('id', '=', patient).execute();
        const p = await appAs(patient);
        await p.raw('/documents?kind=opg', Buffer.from('#!/bin/sh\necho hi')).expect(422);
        await p.raw('/documents?kind=contract', PNG).expect(422);
        const up = await p.raw('/documents?kind=opg&title=OPG', PNG).expect(201);
        const doc = await db().selectFrom('documents').selectAll().where('id', '=', up.body.id).executeTakeFirstOrThrow();
        expect(doc).toMatchObject({ kind: 'opg', mime: 'image/png', source: 'patient', accepted_at: null });
        const onDisk = fs.readFileSync(path.join(config.storageDir, doc.file_path!));
        expect(onDisk.includes(PNG.subarray(0, 8))).toBe(false);

        // Another person's patient is not reachable.
        const other = await appAs(await w.patient(w.clinicId, 'دیگری'));
        expect((await other.get(`/documents/${doc.id}`)).status).toBe(404);
        const mine = await p.get(`/documents/${doc.id}`).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200);
        expect(Buffer.compare(mine.body as Buffer, PNG)).toBe(0);

        // Staff see it as waiting; accepting it makes it count.
        const reception = await w.as(w.reception);
        const show = await reception.page(`/patients/${patient}`).expect(200);
        expect(show.body.props.documents[0]).toMatchObject({ id: doc.id, pending: true, has_file: true, is_image: true });
        await reception.post(`/documents/${doc.id}/accept`).expect(303);
        expect((await db().selectFrom('documents').select('accepted_by').where('id', '=', doc.id).executeTakeFirstOrThrow()).accepted_by).toBe(w.reception.id);

        // Staff uploads from the patient page; other clinics cannot open the file.
        const staffUp = await reception.raw(`/patients/${patient}/documents/upload?kind=photos`, Buffer.from('%PDF-1.4\n%test'), 'application/pdf').expect(200);
        const otherOwner = await w.as(w.otherOwner);
        await otherOwner.page(`/documents/${staffUp.body.id}`).expect(404);
        const viewed = await db().selectFrom('audit_logs').select('data').where('action', '=', 'document.viewed').execute();
        expect(viewed.length).toBeGreaterThan(0);
    });
});
