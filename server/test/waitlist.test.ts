import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { sendQueuedNotices } from '../src/domain/messaging/notices.js';
import { recordPayment } from '../src/domain/payments/receive.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { bookAppointment, bookAsPatient, changeStatus, expireBookings } from '../src/domain/scheduling/booking.js';
import { acceptOffer, addToWaitlist, declineOffer, offerToken, runWaitlist } from '../src/domain/scheduling/waitlist.js';
import { portalJoinWaitlist } from '../src/domain/portal/portal.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays } from '../src/lib/time.js';
import { assetVersion } from '../src/http/inertia.js';
import { startFakeCore } from './fakeCore.js';
import { nextWeekday, World, xsrf } from './world.js';

const HOUR = 3600_000;

/** Notices to patients and the waitlist (decisions/0009, phase 1.5), against a fake Ortho Core. */
describe('patient notices and the waitlist', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };

    const notices = (patientId: number) => db().selectFrom('patient_notices').selectAll().where('patient_id', '=', patientId).orderBy('id').execute();
    const kinds = async (patientId: number) => (await notices(patientId)).map((n) => n.kind);
    const reception = () => w.user(w.reception);
    const tokenOf = (offerId: number) => offerToken(offerId);
    const offersOf = (entryId: number) => db().selectFrom('waitlist_offers').selectAll().where('entry_id', '=', entryId).orderBy('id').execute();
    async function patient(name: string, mobile: string) {
        const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: name, last_name: 'احمدی', mobile, birth_date: '2008-03-01' }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    }
    async function book(patientId: number, day: string, start: string, code = 'consult') {
        return (await bookAppointment(await reception(), { patient_id: patientId, appointment_type_id: await w.typeId(code), day, start })).id;
    }

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
        [...core.api.accounts.values()][0].balance_rials = 1_000_000;
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    describe('notices', () => {
        it('tells the patient of a booking and a clinic cancel, once each, and sends them through Core', async () => {
            const p = await patient('سارا', '09121110001');
            const id = await book(p, nextWeekday(0), '09:00');
            await changeStatus(await reception(), id, 'cancelled_by_clinic', 'پزشک در کنگره است');
            expect(await kinds(p)).toEqual(['booked', 'cancelled']);
            const [booked, cancelled] = await notices(p);
            expect(booked.text).toContain('سارا');
            expect(booked.text).toContain('/r/');
            expect(cancelled.text).not.toContain('کنگره');

            expect(await sendQueuedNotices()).toBeGreaterThanOrEqual(2);
            expect((await notices(p)).map((n) => n.status)).toEqual(['sent', 'sent']);
            expect([...core.api.messages.keys()].filter((k) => k.includes(`notice-booked-${id}`))).toHaveLength(1);
            expect(await sendQueuedNotices()).toBe(0);
        });

        it('announces a visit waiting for payment, its payment, and freeing an unpaid one', async () => {
            const type = await w.typeId('adjustment');
            await db().updateTable('appointment_types').set({ fee: 300_000 }).where('id', '=', type).execute();
            const paid = await patient('نگار', '09121110002');
            const unpaid = await patient('لیلا', '09121110003');
            const actor = (mobile: string) => ({ kind: 'patient' as const, clinicId: w.clinicId, mobile });
            const day = nextWeekday(6, 5);
            const a = await bookAsPatient(actor('09121110002'), { patient_id: paid, appointment_type_id: type, day, start: '10:00' });
            const b = await bookAsPatient(actor('09121110003'), { patient_id: unpaid, appointment_type_id: type, day, start: '10:30' });
            await recordPayment(await w.user(w.finance), a.id, { amount: 300_000, method: 'pos' });
            await db().updateTable('appointments').set({ payment_due_at: new Date(Date.now() - 1000) }).where('id', '=', b.id).execute();
            await expireBookings();
            expect(await kinds(paid)).toEqual(['payment_due', 'payment_received']);
            expect(await kinds(unpaid)).toEqual(['payment_due', 'expired']);
            expect((await notices(unpaid))[0].text).toContain('/portal');
            await db().updateTable('appointment_types').set({ fee: 0 }).where('id', '=', type).execute();
        });

        it('follows the clinic policy, and queues nothing for a clinic without a wallet', async () => {
            await setPolicy(w.clinicId, 'clinic', 0, 'notices.events', { mode: 'sms', events: ['cancelled'] }, null);
            const p = await patient('مهسا', '09121110004');
            const id = await book(p, nextWeekday(1), '09:00');
            expect(await kinds(p)).toEqual([]);
            await changeStatus(await reception(), id, 'cancelled_by_clinic', 'تعطیلی');
            expect((await notices(p)).map((n) => [n.kind, n.channel])).toEqual([['cancelled', 'sms']]);
            await setPolicy(w.clinicId, 'clinic', 0, 'notices.events', { mode: 'auto', events: ['booked', 'payment_due', 'payment_received', 'moved', 'cancelled', 'expired', 'waitlist_offer'] }, null);

            const other = await w.patient(w.otherClinicId);
            await bookAppointment(await w.user(w.otherOwner, w.otherClinicId), { patient_id: other, appointment_type_id: await w.typeId('consult', w.otherClinicId), day: nextWeekday(1), start: '10:00' });
            expect(await notices(other)).toHaveLength(0);
        });

        it('keeps a notice queued while Core is down and drops it after a day', async () => {
            const p = await patient('آزاده', '09121110005');
            settings.url = 'http://127.0.0.1:9';
            await book(p, nextWeekday(2), '09:00');
            await sendQueuedNotices();
            expect((await notices(p))[0]).toMatchObject({ status: 'queued', attempts: 1 });
            settings.url = core.url;
            await sendQueuedNotices(new Date(Date.now() + 25 * HOUR));
            expect((await notices(p))[0].status).toBe('stale');
        });
    });

    describe('waitlist', () => {
        it('offers a freed time to the highest priority first, then to the next after a decline, and books on accept', async () => {
            const day = nextWeekday(3, 3);
            const holder = await patient('رها', '09121110010');
            const early = await patient('نازنین', '09121110011');
            const urgent = await patient('کیان', '09121110012');
            const type = await w.typeId('consult');
            const freed = await book(holder, day, '11:00');
            const first = await addToWaitlist(await reception(), { patient_id: early, appointment_type_id: type, earliest_day: addDays(day, -1), latest_day: addDays(day, 2) });
            const second = await addToWaitlist(await reception(), { patient_id: urgent, appointment_type_id: type, earliest_day: day, latest_day: day, priority: 2, note: 'درد' });

            expect((await runWaitlist()).offered).toBe(0);
            await changeStatus(await reception(), freed, 'cancelled_by_patient', 'تماس تلفنی');
            expect((await runWaitlist()).offered).toBe(1);
            const [toUrgent] = await offersOf(second);
            expect(toUrgent.status).toBe('open');
            expect((await notices(urgent)).map((n) => n.kind)).toEqual(['waitlist_offer']);
            expect((await notices(urgent))[0].text).toContain('کیان');
            expect((await notices(urgent))[0].text).not.toContain('رها');
            expect((await runWaitlist()).offered).toBe(0);

            await declineOffer(tokenOf(toUrgent.id));
            expect((await runWaitlist()).offered).toBe(1);
            const [toEarly] = await offersOf(first);
            await acceptOffer(tokenOf(toEarly.id));
            const booked = await db().selectFrom('appointments').select(['patient_id', 'starts_at', 'status']).where('id', '=', (await offersOf(first))[0].appointment_id!).executeTakeFirstOrThrow();
            expect(booked).toMatchObject({ patient_id: early, status: 'confirmed' });
            expect(booked.starts_at.getTime()).toBe(toEarly.starts_at.getTime());
            expect((await db().selectFrom('waitlist_entries').select('status').where('id', '=', first).executeTakeFirstOrThrow()).status).toBe('booked');
            expect((await db().selectFrom('waitlist_entries').select('status').where('id', '=', second).executeTakeFirstOrThrow()).status).toBe('waiting');
            expect((await db().selectFrom('waitlist_openings').select('status').where('appointment_id', '=', freed).executeTakeFirstOrThrow()).status).toBe('filled');
            await acceptOffer(tokenOf(toEarly.id));
        });

        it('moves the visit a patient already holds instead of booking a second one', async () => {
            const day = nextWeekday(0, 9);
            const later = addDays(day, 14);
            const holder = await patient('بهار', '09121110020');
            const waiting = await patient('امید', '09121110021');
            const freed = await book(holder, day, '12:00');
            const held = await book(waiting, later, '12:00');
            const entry = await addToWaitlist(await reception(), { patient_id: waiting, appointment_type_id: await w.typeId('consult'), earliest_day: day, latest_day: addDays(later, -1), replaces_appointment_id: held });
            await changeStatus(await reception(), freed, 'cancelled_by_clinic', 'درخواست بیمار');
            await runWaitlist();
            const [offer] = await offersOf(entry);
            await acceptOffer(tokenOf(offer.id));
            const mine = await db().selectFrom('appointments').select(['id', 'status', 'rescheduled_from_id']).where('patient_id', '=', waiting).orderBy('id').execute();
            expect(mine.filter((a) => a.status === 'confirmed')).toHaveLength(1);
            expect(mine.find((a) => a.status === 'confirmed')!.rescheduled_from_id).toBe(held);
        });

        it('refuses a time someone took meanwhile, and lets an unanswered offer lapse to the next entry', async () => {
            const day = nextWeekday(1, 9);
            const type = await w.typeId('consult');
            const [holder, a, b, walkIn] = await Promise.all([patient('مریم', '09121110030'), patient('سینا', '09121110031'), patient('آرش', '09121110032'), patient('پریا', '09121110033')]);
            const freed = await book(holder, day, '09:00');
            const ea = await addToWaitlist(await reception(), { patient_id: a, appointment_type_id: type, earliest_day: day, latest_day: day });
            const eb = await addToWaitlist(await reception(), { patient_id: b, appointment_type_id: type, earliest_day: day, latest_day: day });
            await changeStatus(await reception(), freed, 'cancelled_by_clinic', 'جابه‌جایی پزشک');
            await runWaitlist();
            const [offerA] = await offersOf(ea);
            await runWaitlist(new Date(Date.now() + 3 * HOUR));
            expect((await offersOf(ea))[0].status).toBe('expired');
            const [offerB] = await offersOf(eb);
            expect(offerB.status).toBe('open');

            await book(walkIn, day, '09:00');
            const refused = await acceptOffer(tokenOf(offerB.id)).catch((e: unknown) => e);
            expect(refused).toBeInstanceOf(ValidationError);
            expect((await offersOf(eb))[0].status).toBe('gone');
            expect((await db().selectFrom('waitlist_entries').select('status').where('id', '=', eb).executeTakeFirstOrThrow()).status).toBe('waiting');
            await expect(acceptOffer(tokenOf(offerA.id))).rejects.toThrow(ValidationError);
        });

        it('sends no offers in manual mode', async () => {
            await setPolicy(w.clinicId, 'clinic', 0, 'waitlist.strategy', { mode: 'manual', offer_hours: 2 }, null);
            const day = nextWeekday(2, 9);
            const [holder, wants] = await Promise.all([patient('حنا', '09121110040'), patient('ماهان', '09121110041')]);
            const freed = await book(holder, day, '09:00');
            await addToWaitlist(await reception(), { patient_id: wants, appointment_type_id: await w.typeId('consult'), earliest_day: day, latest_day: day });
            await changeStatus(await reception(), freed, 'cancelled_by_clinic', 'دلیل');
            expect((await runWaitlist()).offered).toBe(0);
            await setPolicy(w.clinicId, 'clinic', 0, 'waitlist.strategy', { mode: 'priority_then_fifo', offer_hours: 2 }, null);
        });

        it('checks entries: one per patient and type, inside the clinic, before the held visit', async () => {
            const p = await patient('یاس', '09121110050');
            const type = await w.typeId('consult');
            const day = nextWeekday(3, 20);
            await addToWaitlist(await reception(), { patient_id: p, appointment_type_id: type, earliest_day: day, latest_day: day });
            await expect(addToWaitlist(await reception(), { patient_id: p, appointment_type_id: type, earliest_day: day, latest_day: day })).rejects.toThrow(ValidationError);
            await expect(addToWaitlist(await reception(), { patient_id: await w.patient(w.otherClinicId), appointment_type_id: type, earliest_day: day, latest_day: day })).rejects.toThrow(ValidationError);
            const held = await book(p, day, '10:00', 'records');
            await expect(addToWaitlist(await reception(), { patient_id: p, appointment_type_id: await w.typeId('records'), earliest_day: day, latest_day: day, replaces_appointment_id: held })).rejects.toThrow(ValidationError);
        });

        it('lets a patient join from the portal for an earlier time', async () => {
            const p = await patient('تینا', '09121110060');
            const type = await w.typeId('adjustment');
            const day = nextWeekday(6, 20);
            const held = await bookAsPatient({ kind: 'patient', clinicId: w.clinicId, mobile: '09121110060' }, { patient_id: p, appointment_type_id: type, day, start: '10:00' });
            await portalJoinWaitlist({ clinicId: w.clinicId, mobile: '09121110060' }, { appointment_id: held.id });
            const entry = await db().selectFrom('waitlist_entries').selectAll().where('patient_id', '=', p).executeTakeFirstOrThrow();
            expect(entry).toMatchObject({ source: 'patient', priority: 0, replaces_appointment_id: held.id, latest_day: addDays(day, -1) });
            await expect(portalJoinWaitlist({ clinicId: w.clinicId, mobile: '09129999999' }, { appointment_id: held.id })).rejects.toMatchObject({ status: 404 });
        });

        it('is reception\'s page: the assistant may look but not add, and the offer link refuses forgeries', async () => {
            const owner = await w.as(w.owner);
            const page = await owner.page('/waitlist').expect(200);
            expect(page.body.component).toBe('Waitlist');
            expect(page.body.props.entries.length).toBeGreaterThan(0);
            const assistant = await w.as(w.assistant);
            await assistant.page('/waitlist').expect(200);
            expect((await assistant.post('/waitlist', { patient_id: 1 })).status).toBe(403);

            const offer = await db().selectFrom('waitlist_offers').select('id').orderBy('id').executeTakeFirstOrThrow();
            const view = await request(w.app).get(`/w/${tokenOf(offer.id)}`).set('X-Inertia', 'true').set('X-Inertia-Version', assetVersion());
            expect(view.body.component).toBe('WaitlistOffer');
            expect(view.body.props.can_answer).toBe(false);
            expect((await request(w.app).get(`/w/${offer.id}.${'A'.repeat(22)}`)).status).toBe(404);
            const agent = request.agent(w.app);
            await agent.get(`/w/${tokenOf(offer.id)}`);
            expect((await agent.post(`/w/${offer.id + 1}.${'B'.repeat(22)}/accept`).set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json')).status).toBe(404);
        });
    });
});
