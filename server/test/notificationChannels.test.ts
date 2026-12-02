import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { inboxState, seedInbox } from '../src/domain/lab/fake/inbox.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { inQuietHours, sendQueuedNotifications } from '../src/domain/notifications/delivery.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { patientChannel, saveNotificationRule } from '../src/domain/notifications/notify.js';
import { notifyInstallments } from '../src/domain/payments/installmentNotices.js';
import { createPlan } from '../src/domain/payments/plans.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** Notifications outside the clinic app: Bale/SMS through Core, the patient app, installments (decisions/0102). */
describe('notification channels', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };
    const today = localDate();
    const at = (hour: number) => zonedInstant(today, hour * 60);
    const rows = (patientId: number) => db().selectFrom('notifications').select(['id', 'event', 'channel', 'status', 'title', 'staff_id']).where('patient_id', '=', patientId).orderBy('id').execute();
    let soon: number;
    let late: number;
    let inApp: number;

    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        seedInbox();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
        [...core.api.accounts.values()][0].balance_rials = 1_000_000;
        const fin = await w.user(w.finance);
        soon = await w.patient(w.clinicId, 'سارا');
        late = await w.patient(w.clinicId, 'نگار');
        inApp = await w.patient(w.clinicId, 'مینا');
        await db().updateTable('patients').set({ mobile: '09351234567' }).where('id', 'in', [soon, late]).execute();
        await db().updateTable('patients').set({ app_account_id: 101, app_doctor_user_id: w.owner.id }).where('id', '=', inApp).execute();
        await createPlan(fin, soon, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: addDays(today, 2) });
        await createPlan(fin, late, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: addDays(today, -3) });
        await createPlan(fin, inApp, { title: 'الاینر', total: 20_000_000, count: 2, first_due_on: addDays(today, 1) });
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    it('picks the patient\'s own choice, then the rule; the app only while they use it', () => {
        const can = { lab: true, wallet: true };
        const app = { notify_channel: null, app_account_id: 7, app_finished_at: null };
        const none = { notify_channel: null, app_account_id: null, app_finished_at: null };
        expect(patientChannel(app, 'auto', can)).toBe('app');
        expect(patientChannel(none, 'auto', can)).toBe('msg');
        expect(patientChannel(none, 'app', can)).toBeNull();
        expect(patientChannel({ ...app, notify_channel: 'message' }, 'auto', can)).toBe('msg');
        expect(patientChannel({ ...none, notify_channel: 'app' }, 'app', can)).toBe('msg');
        expect(patientChannel({ ...app, app_finished_at: new Date() }, 'auto', can)).toBe('msg');
        expect(patientChannel(none, 'auto', { lab: true, wallet: false })).toBeNull();
    });

    it('tells patients before and after an unpaid installment\'s day, once', async () => {
        await notifyInstallments(at(10));
        expect(await rows(soon)).toEqual([expect.objectContaining({ event: 'installment.due', channel: 'msg', status: 'queued', title: expect.stringContaining('سارا عزیز، قسط ۱ «ارتودنسی»') })]);
        expect(await rows(late)).toEqual([expect.objectContaining({ event: 'installment.overdue', channel: 'msg', title: expect.stringContaining('پرداخت نشده است') })]);
        expect(await rows(inApp)).toEqual([expect.objectContaining({ event: 'installment.due', channel: 'app' })]);
        // Finance hears of the overdue one in the clinic app, in staff words with the full name.
        const fin = await db().selectFrom('notifications as n').innerJoin('staff as s', 's.id', 'n.staff_id').innerJoin('users as u', 'u.id', 's.user_id').select(['n.title', 'n.channel']).where('u.id', '=', w.finance.id).execute();
        expect(fin).toEqual([{ title: expect.stringMatching(/^قسط معوق نگار/), channel: 'in_app' }]);
        expect(await notifyInstallments(at(11))).toBe(0);
    });

    it('sends queued rows by Core and into the patient app\'s chat, once', async () => {
        // 23:00 is in the default quiet hours (22 to 8): nothing goes, everything waits.
        expect(await sendQueuedNotifications(at(23))).toBe(0);
        expect(await sendQueuedNotifications(at(10))).toBe(3);
        const [msg] = await rows(soon);
        expect(msg.status).toBe('sent');
        expect(core.api.messages.get(`clinic-${w.clinicId}-notify-${msg.id}`)).toMatchObject({ to: '09351234567', text: expect.stringMatching(/^مطب نمونه: سارا عزیز/) });
        const chat = inboxState(w.clinicId).messages.filter((m) => m.account_id === 101 && m.sender === 'clinic');
        expect(chat.map((m) => m.body)).toEqual([expect.stringContaining('مینا عزیز، قسط ۱ «الاینر»')]);
        expect(await sendQueuedNotifications(at(10))).toBe(0);
    });

    it('sends staff a message too when the rule says so, and nothing by message without a wallet', async () => {
        await saveNotificationRule(await w.user(w.owner), { event: 'installment.overdue', enabled: true, roles: ['finance'], to_patient: false, staff_message: true, param: 1 });
        const other = await w.patient(w.clinicId, 'رها');
        await createPlan(await w.user(w.finance), other, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: addDays(today, -2) });
        await notifyInstallments(at(10));
        expect(await rows(other)).toEqual([]);
        const staffRows = await db().selectFrom('notifications').select(['channel', 'status']).where('dedupe_key', 'like', 'installment:%').where('staff_id', 'is not', null).where('channel', '=', 'msg').execute();
        // The new patient's, and the earlier overdue one's: its message copy is new on this channel.
        expect(staffRows).toEqual([{ channel: 'msg', status: 'queued' }, { channel: 'msg', status: 'queued' }]);
        // Clinic B has no wallet: its overdue patient gets nothing by message.
        const b = await w.patient(w.otherClinicId, 'کاوه');
        await db().updateTable('patients').set({ mobile: '09359999999' }).where('id', '=', b).execute();
        await createPlan(await w.user(w.otherOwner, w.otherClinicId), b, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: addDays(today, -3) });
        await notifyInstallments(at(10));
        expect(await rows(b)).toEqual([]);
    });

    it('keeps a patient to the clinic\'s daily cap unless the event is urgent', async () => {
        const owner = await w.user(w.owner);
        await setPolicy(w.clinicId, 'clinic', 0, 'notifications.limits', { quiet_from: 22, quiet_to: 8, daily_cap: 1 }, w.owner.id);
        // سارا already got today's message: a second one waits.
        await db().insertInto('notifications').values({ clinic_id: w.clinicId, patient_id: soon, recipient: `p:${soon}`, channel: 'msg', status: 'queued', event: 'installment.due', title: 'دوم', dedupe_key: 'cap-1' }).execute();
        const capped = () => db().selectFrom('notifications').select('status').where('dedupe_key', '=', 'cap-1').executeTakeFirstOrThrow();
        await sendQueuedNotifications(at(10));
        expect((await capped()).status).toBe('queued');
        await db().updateTable('notifications').set({ urgent: 1 }).where('dedupe_key', '=', 'cap-1').execute();
        await sendQueuedNotifications(at(10));
        expect((await capped()).status).toBe('sent');
        // An urgent rule marks its rows, and they pass the quiet hours too.
        await saveNotificationRule(owner, { event: 'installment.due', enabled: true, roles: [], to_patient: true, param: 3, urgent: true });
        const fresh = await w.patient(w.clinicId, 'آوا');
        await db().updateTable('patients').set({ mobile: '09351112222' }).where('id', '=', fresh).execute();
        await createPlan(await w.user(w.finance), fresh, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: addDays(today, 1) });
        await notifyInstallments(at(23));
        expect(await rows(fresh)).toEqual([expect.objectContaining({ status: 'queued' })]);
        expect(await sendQueuedNotifications(at(23))).toBe(1);
        expect(inQuietHours(23, 22, 8) && inQuietHours(3, 22, 8) && !inQuietHours(8, 22, 8) && !inQuietHours(12, 12, 12) && inQuietHours(13, 12, 14)).toBe(true);
    });

    it('records the patient\'s own channel from the form and keeps it when left out', async () => {
        const owner = await w.as(w.owner);
        const r = await owner.put(`/patients/${soon}`, { first_name: 'سارا', last_name: 'بیمار', mobile: '09351234567', notify_channel: 'app' });
        expect([302, 303]).toContain(r.status);
        await owner.put(`/patients/${soon}`, { first_name: 'سارا', last_name: 'بیمار', mobile: '09351234567' });
        expect((await db().selectFrom('patients').select('notify_channel').where('id', '=', soon).executeTakeFirstOrThrow()).notify_channel).toBe('app');
    });
});
