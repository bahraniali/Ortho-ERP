import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { fillTemplate, NOTIFY_EVENT_KEYS } from '../src/domain/notifications/events.js';
import { markAllRead, myNotifications, notificationRules, notify, openNotification, saveNotificationRule, sendTest, unreadCount } from '../src/domain/notifications/notify.js';
import { World } from './world.js';

/** The notification engine: each clinic's own rules, recipients, once per key, own inbox (decisions/0101). */
describe('notifications', () => {
    let w: World;
    let receptionStaff: number;
    const staffOf = async (userId: number, clinicId: number) => (await db().selectFrom('staff').select('id').where('user_id', '=', userId).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow()).id;

    beforeAll(async () => {
        w = await World.build();
        receptionStaff = await staffOf(w.reception.id, w.clinicId);
    });

    it('fills a template and leaves out words it was not given', () => {
        expect(fillTemplate('نقص بیش از {days} روز {x}', { days: '۷' })).toBe('نقص بیش از ۷ روز');
    });

    it('starts every clinic on the catalogue and keeps one clinic\'s change to that clinic', async () => {
        const owner = await w.user(w.owner);
        await saveNotificationRule(owner, { event: 'completion.escalation', enabled: true, roles: ['owner', 'reception'], to_doctor: false, template: 'نقص {days} روزه' });
        const mine = (await notificationRules(w.clinicId)).find((r) => r.event === 'completion.escalation')!;
        const theirs = (await notificationRules(w.otherClinicId)).find((r) => r.event === 'completion.escalation')!;
        expect(mine).toMatchObject({ roles: ['owner', 'reception'], template: 'نقص {days} روزه', customized: true });
        expect(theirs).toMatchObject({ roles: ['owner'], template: null, customized: false });
        await expect(saveNotificationRule(owner, { event: 'completion.escalation', enabled: true, roles: [], template: 'بیمار {name}' })).rejects.toMatchObject({ errors: { template: expect.any(String) } });
        await expect(saveNotificationRule(owner, { event: 'nope', enabled: true })).rejects.toMatchObject({ errors: { event: expect.any(String) } });
    });

    it('reaches the rule\'s roles and the named doctor once each, and never twice for one key', async () => {
        const n = await notify({ clinicId: w.clinicId, event: 'completion.escalation', words: { days: '۷', doctors: '۱' }, key: 'k1', url: '/tasks' });
        expect(n).toBe(2);
        expect(await notify({ clinicId: w.clinicId, event: 'completion.escalation', words: { days: '۷', doctors: '۱' }, key: 'k1' })).toBe(0);
        const reception = await w.user(w.reception);
        expect((await myNotifications(reception)).map((r) => r.title)).toEqual(['نقص ۷ روزه']);
        // The doctor rule: the owner here is the clinic's doctor.
        expect(await notify({ clinicId: w.clinicId, event: 'completion.day_end', words: { counts: '۲ جلسه' }, doctorStaffId: w.clinicianStaffId, key: 'k2' })).toBe(1);
        // Another clinic's doctor id reaches no one here.
        expect(await notify({ clinicId: w.clinicId, event: 'completion.day_end', words: { counts: '۱' }, doctorStaffId: await staffOf(w.otherOwner.id, w.otherClinicId), key: 'k3' })).toBe(0);
    });

    it('stays quiet when the clinic switched the event off', async () => {
        await saveNotificationRule(await w.user(w.owner), { event: 'completion.day_end', enabled: false, roles: [], to_doctor: true });
        expect(await notify({ clinicId: w.clinicId, event: 'completion.day_end', words: { counts: '۱' }, doctorStaffId: w.clinicianStaffId, key: 'k4' })).toBe(0);
        await saveNotificationRule(await w.user(w.owner), { event: 'completion.day_end', enabled: true, reset: true });
        expect((await notificationRules(w.clinicId)).find((r) => r.event === 'completion.day_end')).toMatchObject({ enabled: true, customized: false });
    });

    it('lets a person open and clear only their own', async () => {
        const reception = await w.user(w.reception);
        const [row] = await myNotifications(reception);
        expect(await unreadCount(w.clinicId, receptionStaff)).toBe(1);
        await expect(openNotification(await w.user(w.finance), row.id)).rejects.toMatchObject({ status: 404 });
        expect(await openNotification(reception, row.id)).toBe('/tasks');
        expect(await unreadCount(w.clinicId, receptionStaff)).toBe(0);
        const owner = await w.user(w.owner);
        await sendTest(owner, { event: 'completion.escalation' });
        expect((await myNotifications(owner))[0].title).toBe('آزمایشی: نقص … روزه');
        await markAllRead(owner);
        expect(await unreadCount(w.clinicId, w.clinicianStaffId)).toBe(0);
    });

    it('shows the badge count and both pages over HTTP', async () => {
        const owner = await w.as(w.owner);
        const page = await owner.page('/settings/notifications');
        expect(page.status).toBe(200);
        expect(page.body.props.rules.map((r: { event: string }) => r.event)).toEqual(NOTIFY_EVENT_KEYS);
        const reception = await w.as(w.reception);
        expect((await reception.page('/settings/notifications')).status).toBe(403);
        const list = await reception.page('/notifications');
        expect(list.status).toBe(200);
        expect(list.body.props.unreadNotifications).toBe(0);
    });
});
