import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { runAutomation } from '../src/domain/automation/runner.js';
import { createRule } from '../src/domain/automation/rules.js';
import { createCampaign, updateCampaign } from '../src/domain/crm/campaigns.js';
import { convertLead, createLead, leadDetail, runLeadFollowUps, updateLead } from '../src/domain/crm/leads.js';
import { fillMessage, saveTemplate, sendLeadMessage, sendQueuedCrmMessages, unknownWords } from '../src/domain/crm/messages.js';
import { addSource, clinicSources, offeredSources, setSourceHidden } from '../src/domain/crm/sources.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { reminderRows, saveReminder } from '../src/domain/reminders/registry.js';
import { groupCounts, leadFunnel, revenueByLead, type LeadFact } from '../src/domain/reports/funnel.js';
import { staffActivity, weekStart } from '../src/domain/reports/staffActivity.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { recordManualCall } from '../src/domain/telephony/calls.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** CRM growth (decisions/0302): real sources, campaigns and their cost, messages to an enquiry, one call sheet, the staff report. */
describe('CRM growth', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    const today = localDate();
    const field = async (p: Promise<unknown>) => {
        try {
            await p;
        } catch (e) {
            if (e instanceof ValidationError) return Object.keys(e.errors)[0];
            throw e;
        }
        return null;
    };
    const connectWallet = async () => {
        core.api.accounts.set('acc-crm', { id: 'acc-crm', name: 'مطب نمونه', external_ref: String(w.clinicId), owner: null, balance_rials: 1_000_000, active: true });
        await db().updateTable('clinics').set({ core_account_id: 'acc-crm' }).where('id', '=', w.clinicId).execute();
    };

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        // Messages leave at any hour in these tests; quiet hours are checked on their own below.
        await setPolicy(w.clinicId, 'clinic', 0, 'notifications.limits', { quiet_from: 0, quiet_to: 0, daily_cap: 3 }, w.owner.id);
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    describe('sources', () => {
        it('offers the real channels, keeps old codes readable and adds the clinic’s own', async () => {
            const owner = await w.user(w.owner);
            const desk = await w.user(w.reception);
            const offered = await offeredSources(w.clinicId);
            expect(offered).toEqual(expect.arrayContaining(['divar', 'google', 'instagram', 'telegram', 'whatsapp', 'bale', 'billboard', 'referral', 'website', 'smile', 'phone', 'walk_in']));
            expect(offered.at(-1)).toBe('other');
            // Set by other apps, never picked by hand.
            expect(offered).not.toContain('ortho_ir');
            expect(await field(createLead(desk, { name: 'ارتویی', source: 'ortho_ir' }))).toBe('source');

            const code = await addSource(owner, { label: 'نمایشگاه دندان' });
            expect(code).toMatch(/^c_/);
            expect(await field(addSource(owner, { label: 'نمایشگاه دندان' }))).toBe('label');
            const lead = await createLead(desk, { name: 'نمایشگاهی', mobile: '09127770001', source: code });
            await setSourceHidden(owner, code, true);
            expect(await offeredSources(w.clinicId)).not.toContain(code);
            expect(await field(createLead(desk, { name: 'دومی', source: code }))).toBe('source');
            // A lead saved with it keeps it on an edit.
            await updateLead(desk, lead, { name: 'نمایشگاهی', mobile: '09127770001', source: code });
            expect((await leadDetail(w.clinicId, lead)).lead.source).toBe(code);
            expect(await field(setSourceHidden(owner, 'other', true))).toBe('code');
            expect((await clinicSources(w.otherClinicId)).some((s) => s.code === code)).toBe(false);
        });
    });

    describe('campaigns and their cost', () => {
        it('ties a lead to a running campaign of the clinic, which gives the source', async () => {
            const owner = await w.user(w.owner);
            const desk = await w.user(w.reception);
            const id = await createCampaign(owner, { name: 'آگهی دیوار آبان', source: 'divar', starts_on: addDays(today, -10), spend_rials: 30_000_000 });
            expect(await field(createCampaign(owner, { name: 'بد', source: 'nowhere', starts_on: today }))).toBe('source');
            expect(await field(createCampaign(owner, { name: 'بد', source: 'google', starts_on: today, ends_on: addDays(today, -1) }))).toBe('ends_on');
            const lead = await createLead(desk, { name: 'دیواری', mobile: '09127770002', source: 'phone', campaign_id: id });
            expect((await leadDetail(w.clinicId, lead)).lead).toMatchObject({ source: 'divar', campaign_id: id });
            await updateCampaign(owner, id, { name: 'آگهی دیوار آبان', source: 'divar', starts_on: addDays(today, -10), spend_rials: 30_000_000, is_active: false });
            expect(await field(createLead(desk, { name: 'دیر رسید', source: 'divar', campaign_id: id }))).toBe('campaign_id');
            // Its own lead keeps it.
            await updateLead(desk, lead, { name: 'دیواری', mobile: '09127770002', source: 'divar', campaign_id: id });
            const other = await createCampaign(await w.user(w.otherOwner, w.otherClinicId), { name: 'دیگری', source: 'google', starts_on: today });
            expect(await field(createLead(desk, { name: 'غریبه', campaign_id: other }))).toBe('campaign_id');
        });

        it('counts leads, consultations, started patients and revenue against the spend, per source and per campaign', async () => {
            const owner = await w.user(w.owner);
            const desk = await w.user(w.reception);
            const serviceId = await w.serviceId('ortho_fixed');
            const def = (await serviceDetail(w.clinicId, serviceId)).definition;
            await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, base: 200_000_000 } });
            await publishService(owner, serviceId);
            const campaign = await createCampaign(owner, { name: 'اینستاگرام پاییز', source: 'instagram', starts_on: addDays(today, -5), spend_rials: 12_000_000 });
            const a = await createLead(desk, { name: 'الف', mobile: '09127770011', source: 'instagram', campaign_id: campaign });
            const b = await createLead(desk, { name: 'ب', mobile: '09127770012', source: 'instagram', campaign_id: campaign });
            await createLead(desk, { name: 'پ', mobile: '09127770013', source: 'instagram', campaign_id: campaign });
            // «مشاوره شد» comes from a consultation visit done (decisions/0303); recorded directly here.
            await db().updateTable('leads').set({ status: 'consulted', consulted_at: new Date() }).where('id', '=', b).execute();
            const patient = await convertLead(desk, a, {});
            await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
            const price = Number((await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id) > 0;
            expect(price).toBe(true);

            const f = await leadFunnel(w.clinicId, addDays(today, -29), today);
            const row = f.campaigns.find((c) => c.id === campaign)!;
            expect(row).toMatchObject({ name: 'اینستاگرام پاییز', label: 'اینستاگرام', leads: 3, consulted: 2, won: 1, spend: 12_000_000, cost_per_lead: 4_000_000, cost_per_patient: 12_000_000 });
            expect(row.revenue).toBeGreaterThan(0);
            const insta = f.sources.find((s) => s.source === 'instagram')!;
            expect(insta).toMatchObject({ leads: 3, won: 1, spend: 12_000_000, cost_per_lead: 4_000_000 });
            expect(insta.revenue).toBe(row.revenue);
            // No spend written: no cost, never a made-up 0.
            expect(f.sources.find((s) => s.source === 'phone')?.cost_per_lead ?? null).toBeNull();
            // Shown on «عملکرد مطب».
            const page = await (await w.as(w.owner)).page('/kpis?days=30');
            expect(page.body.props.funnel.campaigns.some((c: { id: number }) => c.id === campaign)).toBe(true);
        });

        it('gives each started treatment to the person’s latest won lead before it, and costs nothing without spend', () => {
            const lead = (id: number, at: string, status = 'won'): LeadFact => ({ id, source: 'divar', campaign_id: null, status, consulted: true, patient_id: 7, created_at: new Date(at) });
            const leads = [lead(1, '2026-01-01'), lead(2, '2026-05-01'), lead(3, '2026-06-01', 'lost')];
            const revenue = revenueByLead(leads, [
                { patient_id: 7, started_at: new Date('2026-02-01'), price: 100 },
                { patient_id: 7, started_at: new Date('2026-05-02'), price: 50 },
                { patient_id: 8, started_at: new Date('2026-05-02'), price: 999 },
            ]);
            expect([...revenue.entries()]).toEqual([[1, 100], [2, 50]]);
            expect(groupCounts(leads, revenue, 0)).toEqual({ leads: 3, consulted: 3, won: 2, lost: 1, rate: 66.7, revenue: 150, spend: 0, cost_per_lead: null, cost_per_patient: null });
            expect(groupCounts([], revenue, 500)).toMatchObject({ rate: null, cost_per_lead: null, cost_per_patient: null });
        });
    });

    describe('messages to an enquiry', () => {
        it('fills only the known words and refuses others', () => {
            expect(unknownWords('سلام {name} از {clinic} و {code}')).toEqual(['code']);
            expect(fillMessage('{name} عزیز\n{clinic}: {clinic_phone}', { name: 'سارا', clinic: 'مطب', clinic_phone: '021' })).toBe('سارا عزیز\nمطب: 021');
        });

        it('sends by hand through the wallet with a saved wording, logged on the lead with whether it went', async () => {
            const owner = await w.user(w.owner);
            const desk = await w.user(w.reception);
            const lead = await createLead(desk, { name: 'سارا رضایی', mobile: '09127770021', source: 'google' });
            await db().updateTable('clinics').set({ core_account_id: null }).where('id', '=', w.clinicId).execute();
            expect(await field(sendLeadMessage(desk, lead, { text: 'سلام' }))).toBe('core');
            await connectWallet();
            const template = await saveTemplate(owner, null, { title: 'پس از تماس', body: '{name} عزیز، منتظر شما در {clinic} هستیم.' });
            expect(await field(saveTemplate(owner, null, { title: 'بد', body: 'کد {code}' }))).toBe('body');
            expect(await field(sendLeadMessage(desk, lead, { text: 'کد {code}' }))).toBe('text');
            const noMobile = await createLead(desk, { name: 'بی‌شماره' });
            expect(await field(sendLeadMessage(desk, noMobile, { text: 'سلام' }))).toBe('mobile');

            const sent = await sendLeadMessage(desk, lead, { text: '{name} عزیز، منتظر شما در {clinic} هستیم.', channel: 'bale', template_id: template });
            expect(sent.status).toBe('sent');
            const [m] = [...core.api.messages.values()].filter((x) => x.to === '09127770021');
            expect(m.text).toBe('سارا عزیز، منتظر شما در مطب نمونه هستیم.');
            const log = (await leadDetail(w.clinicId, lead)).notes;
            expect(log[0]).toMatchObject({ kind: 'message', body: 'سارا عزیز، منتظر شما در مطب نمونه هستیم.', message_status: 'sent', message_channel: 'bale' });
            const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'lead.message').orderBy('id', 'desc').executeTakeFirstOrThrow();
            expect(JSON.stringify(audit.data)).not.toContain('سارا');
            // Through the page too.
            const res = await (await w.as(w.reception)).inertia('post', `/leads/${lead}/messages`, { text: 'سلام دوباره', channel: 'sms' });
            expect([302, 303]).toContain(res.status);
            expect((await (await w.as(w.reception)).page(`/leads/${lead}`)).body.props.messaging).toMatchObject({ connected: true, templates: [{ id: template, title: 'پس از تماس' }] });
        });

        it('waits for the end of the clinic’s quiet hours', async () => {
            const desk = await w.user(w.reception);
            const lead = await createLead(desk, { name: 'شبانه', mobile: '09127770022', source: 'telegram' });
            const hour = (h: number) => new Date(Date.UTC(2026, 10, 9, h - 3, 30));
            await setPolicy(w.clinicId, 'clinic', 0, 'notifications.limits', { quiet_from: 22, quiet_to: 8, daily_cap: 3 }, w.owner.id);
            const night = await sendLeadMessage(desk, lead, { text: 'سلام' }, hour(23));
            expect(night.status).toBe('queued');
            expect(await sendQueuedCrmMessages(hour(2))).toBe(0);
            expect(await sendQueuedCrmMessages(hour(9))).toBeGreaterThan(0);
            expect((await db().selectFrom('crm_messages').select('status').where('id', '=', night.id).executeTakeFirstOrThrow()).status).toBe('sent');
            await setPolicy(w.clinicId, 'clinic', 0, 'notifications.limits', { quiet_from: 0, quiet_to: 0, daily_cap: 3 }, w.owner.id);
        });

        it('lets a rule send a message to the new enquiry, once per run, under the daily cap', async () => {
            const owner = await w.user(w.owner);
            const desk = await w.user(w.reception);
            await connectWallet();
            const rule = await createRule(owner, { name: 'پیام خوش‌آمد', definition: { trigger: { kind: 'lead_created' }, actions: [{ type: 'send_message', text: '{name} عزیز، درخواست شما در {clinic} ثبت شد.' }] } });
            expect(await field(createRule(owner, { name: 'بد', definition: { trigger: { kind: 'lead_created' }, actions: [{ type: 'send_message', text: 'سلام {code}' }] } }))).toBe('definition.actions.0.text');
            await db().updateTable('automation_rules').set({ active_from: new Date(Date.now() - 60_000) }).where('id', '=', rule).execute();
            const lead = await createLead(desk, { name: 'مریم', mobile: '09127770031', source: 'whatsapp' });
            await runAutomation(new Date());
            await runAutomation(new Date(Date.now() + 1000));
            await sendQueuedCrmMessages();
            const rows = await db().selectFrom('crm_messages').select(['status', 'source', 'lead_id']).where('lead_id', '=', lead).execute();
            expect(rows).toEqual([{ status: 'sent', source: 'rule', lead_id: lead }]);
            expect((await leadDetail(w.clinicId, lead)).notes.some((n) => n.kind === 'message' && n.body === 'مریم عزیز، درخواست شما در مطب نمونه ثبت شد.')).toBe(true);

            // A rule's message waits once the person had the day's cap; one typed by hand does not.
            await setPolicy(w.clinicId, 'clinic', 0, 'notifications.limits', { quiet_from: 0, quiet_to: 0, daily_cap: 1 }, w.owner.id);
            const capped = await createLead(desk, { name: 'نگار', mobile: '09127770031'.replace('31', '32'), source: 'whatsapp' });
            await sendLeadMessage(desk, capped, { text: 'سلام' });
            await runAutomation(new Date(Date.now() + 2000));
            await sendQueuedCrmMessages();
            expect((await db().selectFrom('crm_messages').select('status').where('lead_id', '=', capped).where('source', '=', 'rule').executeTakeFirstOrThrow()).status).toBe('queued');
            await setPolicy(w.clinicId, 'clinic', 0, 'notifications.limits', { quiet_from: 0, quiet_to: 0, daily_cap: 3 }, w.owner.id);
            await db().updateTable('automation_rules').set({ is_active: 0 }).where('id', '=', rule).execute();
        });

        it('lists the message recipes on «یادآورها و کارهای خودکار» and adds the rule when switched on', async () => {
            const owner = await w.user(w.owner);
            const row = (await reminderRows(owner)).find((r) => r.key === 'lead_message:lead_win_back_message')!;
            expect(row).toMatchObject({ area: 'متقاضیان', does: 'message', enabled: false, to: 'متقاضی' });
            await saveReminder(owner, { key: 'lead_message:lead_win_back_message', enabled: true });
            const rules = await db().selectFrom('automation_rules').select(['recipe', 'is_active']).where('clinic_id', '=', w.clinicId).where('recipe', '=', 'lead_win_back_message').execute();
            expect(rules).toEqual([{ recipe: 'lead_win_back_message', is_active: 1 }]);
            const rows = await reminderRows(owner);
            expect(rows.find((r) => r.key === 'lead_message:lead_win_back_message')?.enabled).toBe(true);
            // Not listed twice: the rules' rows leave it out.
            expect(rows.filter((r) => r.title === row.title)).toHaveLength(1);
            // A rule that only sends messages reads as a message to the enquirer or patient.
            expect(rows.find((r) => r.title === 'پیام خوش‌آمد')).toMatchObject({ does: 'message', role: null });
            await saveReminder(owner, { key: 'lead_message:lead_win_back_message', enabled: false });
            expect((await db().selectFrom('automation_rules').select('is_active').where('clinic_id', '=', w.clinicId).where('recipe', '=', 'lead_win_back_message').executeTakeFirstOrThrow()).is_active).toBe(0);
        });
    });

    describe('one way to record a call on the lead', () => {
        it('closes the day’s follow-up for good when the call reached them, and keeps tomorrow’s retry when it did not', async () => {
            const desk = await w.user(w.reception);
            const reached = await createLead(desk, { name: 'رسید', mobile: '09127770041', source: 'phone', next_follow_up_on: today });
            const follow = (id: number) => db().selectFrom('tasks').select(['status', 'due_at']).where('source_ref', '=', `lead:${id}:follow`).orderBy('id').execute();
            expect(await follow(reached)).toMatchObject([{ status: 'open' }]);
            await recordManualCall(desk, { number: '09127770041', lead_id: reached, result: 'answered', note: 'فردا عکس می‌فرستد' });
            await runLeadFollowUps(w.clinicId, today);
            expect(await follow(reached)).toMatchObject([{ status: 'done' }]);
            expect((await leadDetail(w.clinicId, reached)).lead.next_follow_up_on).toBeNull();

            const missed = await createLead(desk, { name: 'نرسید', mobile: '09127770042', source: 'phone', next_follow_up_on: today });
            await recordManualCall(desk, { number: '09127770042', lead_id: missed, result: 'no_answer' });
            const before = (await follow(missed))[0].due_at!;
            await runLeadFollowUps(w.clinicId, today);
            const [after] = await follow(missed);
            expect(after.status).toBe('open');
            expect(after.due_at!.getTime()).toBe(before.getTime());
            expect(localDate(after.due_at!)).toBe(addDays(today, 1));
        });
    });

    describe('the staff report', () => {
        it('counts each person’s calls, results, bookings and late follow-ups by day and week', async () => {
            const desk = await w.user(w.reception);
            const lead = await createLead(desk, { name: 'گزارشی', mobile: '09127770051', source: 'phone' });
            await recordManualCall(desk, { number: '09127770051', lead_id: lead, result: 'no_answer' });
            await recordManualCall(desk, { number: '09127770051', lead_id: lead, result: 'booked' });
            const staffId = (await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).where('user_id', '=', w.reception.id).executeTakeFirstOrThrow()).id;
            await db().insertInto('tasks').values({ clinic_id: w.clinicId, title: 'تماس: دیرشده', category: 'call', assignee_staff_id: staffId, due_at: new Date(Date.now() - 3_600_000) }).execute();

            const day = await staffActivity(w.clinicId, 'day');
            expect(day.periods).toHaveLength(14);
            expect(day.periods[0]).toBe(today);
            const me = day.people.find((p) => p.user_id === w.reception.id)!;
            expect(me.periods[today].calls).toBeGreaterThanOrEqual(2);
            expect(me.periods[today].results.booked).toBeGreaterThanOrEqual(1);
            expect(me.periods[today].results.no_answer).toBeGreaterThanOrEqual(1);
            expect(me.total.reached).toBeLessThan(me.total.calls);
            expect(me.late_now).toBeGreaterThanOrEqual(1);
            expect(me.total.late_follow_ups).toBeGreaterThanOrEqual(1);

            const week = await staffActivity(w.clinicId, 'week');
            expect(week.periods[0]).toBe(weekStart(today));
            expect(week.people.find((p) => p.user_id === w.reception.id)!.periods[weekStart(today)].calls).toBe(me.total.calls);
            expect(weekStart('2026-11-09')).toBe('2026-11-07');

            expect((await (await w.as(w.owner)).page('/reports/staff?by=week')).body.props.report.by).toBe('week');
            expect((await (await w.as(w.reception)).page('/reports/staff')).status).toBe(403);
        });
    });

    it('opens the settings page of sources, campaigns and wordings for the manager only', async () => {
        const page = await (await w.as(w.owner)).page('/settings/lead-setup');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('Settings/LeadSetup');
        expect(page.body.props.sources.some((s: { code: string }) => s.code === 'divar')).toBe(true);
        expect((await (await w.as(w.reception)).page('/settings/lead-setup')).status).toBe(403);
    });
});
