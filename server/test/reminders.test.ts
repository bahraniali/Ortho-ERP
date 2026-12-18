import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { connectClinicWallet } from '../src/domain/messaging/core.js';
import { reminderToken, sendDueReminders } from '../src/domain/messaging/reminders.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { localDate } from '../src/lib/time.js';
import { signAppToken } from '../src/http/appApi.js';
import { startFakeCore } from './fakeCore.js';
import { World, xsrf } from './world.js';

const HOUR = 3600_000;

/** Appointment reminders through Ortho Core and the patient's link (decisions/0008, phase 1.4). */
describe('appointment reminders', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let typeId: number;
    let patientId: number;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };

    /** A visit `hoursAhead` from `now`, booked `bookedAgo` hours before `now`. */
    async function visit(now: Date, hoursAhead: number, opts: { status?: string; bookedAgo?: number; clinicId?: number } = {}) {
        const starts = new Date(now.getTime() + hoursAhead * HOUR);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: opts.clinicId ?? w.clinicId, patient_id: patientId, appointment_type_id: typeId, day: localDate(starts), starts_at: starts, ends_at: new Date(starts.getTime() + 30 * 60_000), status: opts.status ?? 'confirmed', created_at: new Date(now.getTime() - (opts.bookedAgo ?? 240) * HOUR) })
            .executeTakeFirstOrThrow();
        return { id: Number(r.insertId), starts };
    }
    const sentTo = (id: number) => [...core.api.messages.entries()].filter(([k]) => k.startsWith(`clinic-${w.clinicId}-appointment-${id}-`));
    const tokenOf = (id: number, starts: Date) => reminderToken(id, starts);
    /** The reminder's view as the patient app gets it through the lab (decisions/0033; the clinic's page sends there, decisions/0391). */
    const page = (token: string) => request(w.app).get(`/api/app/v1/links/r/${token}`).set('Authorization', `Bearer ${signAppToken({ clinic_id: w.clinicId, account_id: 0, mobile: '', scope: 'link' }, 'test-lab-secret')}`);
    async function act(token: string, action: 'confirm' | 'cancel') {
        const b = request.agent(w.app);
        await b.get('/login');
        return b.post(`/r/${token}/${action}`).set('X-XSRF-TOKEN', xsrf(b)).set('Accept', 'application/json');
    }

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await connectClinicWallet(await w.user(w.owner));
        [...core.api.accounts.values()][0].balance_rials = 100_000;
        typeId = (await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        patientId = await w.patient();
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    it('sends one reminder 72 hours before a confirmed visit, with the first name and a link', async () => {
        const now = new Date();
        const due = await visit(now, 47);
        const later = await visit(now, 80);
        const unpaid = await visit(now, 40, { status: 'pending_payment' });
        const justBooked = await visit(now, 30, { bookedAgo: 1 });

        expect(await sendDueReminders(now)).toBe(1);
        const [[, message]] = sentTo(due.id);
        expect(message.to).toBe('09350000000');
        expect(message.text).toContain('مطب نمونه');
        expect(message.text).toContain('مینا');
        expect(message.text).toContain(`/r/${w.clinicId}.${tokenOf(due.id, due.starts)}`);
        for (const other of [later, unpaid, justBooked]) expect(sentTo(other.id)).toHaveLength(0);

        expect(await sendDueReminders(now)).toBe(0);
        expect(sentTo(due.id)).toHaveLength(1);
    });

    it('reminds a moved visit again, and the old link stops working', async () => {
        const now = new Date();
        const v = await visit(now, 20);
        await sendDueReminders(now);
        const moved = new Date(v.starts.getTime() + 2 * HOUR);
        await db().updateTable('appointments').set({ starts_at: moved, ends_at: new Date(moved.getTime() + 30 * 60_000) }).where('id', '=', v.id).execute();
        await sendDueReminders(now);
        expect(sentTo(v.id)).toHaveLength(2);
        expect((await page(tokenOf(v.id, v.starts))).status).toBe(404);
        expect((await page(tokenOf(v.id, moved))).status).toBe(200);
    });

    it('follows the clinic policy and sends nothing for a clinic without a wallet', async () => {
        const now = new Date();
        const other = await visit(now, 10, { clinicId: w.otherClinicId });
        await setPolicy(w.clinicId, 'clinic', 0, 'reminders.schedule', { mode: 'off', before_hours: [72] }, null);
        const mine = await visit(now, 10);
        expect(await sendDueReminders(now)).toBe(0);
        expect(sentTo(mine.id)).toHaveLength(0);
        expect(await db().selectFrom('appointment_reminders').select('id').where('appointment_id', '=', other.id).execute()).toHaveLength(0);
        await setPolicy(w.clinicId, 'clinic', 0, 'reminders.schedule', { mode: 'sms', before_hours: [72, 2] }, null);
        expect(await sendDueReminders(now)).toBe(1);
    });

    it('records an empty wallet as failed without retrying, and retries after Core was down', async () => {
        const now = new Date();
        const account = [...core.api.accounts.values()][0];
        const balance = account.balance_rials;
        account.balance_rials = 0;
        const a = await visit(now, 5);
        await sendDueReminders(now);
        expect(await db().selectFrom('appointment_reminders').select(['status', 'error']).where('appointment_id', '=', a.id).executeTakeFirstOrThrow()).toMatchObject({ status: 'failed', error: expect.stringContaining('insufficient_balance') });
        account.balance_rials = balance;
        await sendDueReminders(now);
        expect(sentTo(a.id)).toHaveLength(0);

        settings.url = 'http://127.0.0.1:9';
        const b = await visit(now, 6);
        await sendDueReminders(now);
        expect(await db().selectFrom('appointment_reminders').select('id').where('appointment_id', '=', b.id).execute()).toHaveLength(0);
        settings.url = core.url;
        await sendDueReminders(now);
        expect(sentTo(b.id)).toHaveLength(1);
    });

    it('lets the patient say «می‌آیم» from the link, and refuses a forged one', async () => {
        const v = await visit(new Date(), 30);
        const token = tokenOf(v.id, v.starts);
        const view = await page(token);
        expect(view.body).toMatchObject({ visit: { first_name: 'مینا' }, upcoming: true, confirmed_by_patient: false, can_cancel: false });
        expect([302, 303]).toContain((await act(token, 'confirm')).status);
        expect((await db().selectFrom('appointments').select('patient_confirmed_at').where('id', '=', v.id).executeTakeFirstOrThrow()).patient_confirmed_at).not.toBeNull();
        expect((await page(token)).body.confirmed_by_patient).toBe(true);

        const [id, starts, sig] = token.split('.');
        expect((await page(`${Number(id) + 1}.${starts}.${sig}`)).status).toBe(404);
        expect((await page(`${id}.${starts}.${'A'.repeat(22)}`)).status).toBe(404);
    });

    it('cancels from the link only while the clinic allows it', async () => {
        const late = await visit(new Date(), 30);
        const refused = await act(tokenOf(late.id, late.starts), 'cancel');
        expect(refused.status).toBe(422);
        expect(refused.body.errors.visit).toContain('۴۸');

        const early = await visit(new Date(), 72);
        expect([302, 303]).toContain((await act(tokenOf(early.id, early.starts), 'cancel')).status);
        expect((await db().selectFrom('appointments').select('status').where('id', '=', early.id).executeTakeFirstOrThrow()).status).toBe('cancelled_by_patient');
        expect((await page(tokenOf(early.id, early.starts))).body.upcoming).toBe(false);
    });
});
