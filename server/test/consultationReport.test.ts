import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { runAutomation } from '../src/domain/automation/runner.js';
import { createRule, setRuleActive } from '../src/domain/automation/rules.js';
import { convertLead, createLead, reopenDeferredLeads, setLeadStatus } from '../src/domain/crm/leads.js';
import { consultationReport } from '../src/domain/reports/consultations.js';
import { createOffer, offerTotal } from '../src/domain/services/offers.js';
import { publishService, saveServiceDraft, serviceDetail } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «گزارش مشاوره‌ها» and the consultation path's automation events (decisions/0236). */
describe('consultation report and events', () => {
    let w: World;
    const DAY = 86_400_000;
    const today = localDate();
    const ruleTasks = (rule: number) =>
        db().selectFrom('automation_runs as r').innerJoin('tasks as t', 't.id', 'r.task_id').select(['r.lead_id', 't.title']).where('r.rule_id', '=', rule).orderBy('r.id').execute();
    const task = (title: string) => [{ type: 'create_task', title, role: 'reception' }];

    beforeAll(async () => {
        w = await World.build();
        // A priced service, so an offer has a real quote to lose.
        const service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        await saveServiceDraft(await w.user(w.owner), service, { ...def, pricing: { ...def.pricing, levels: [{ key: 'metal', label: 'فلزی', amount: 300_000_000 }], default_level: 'metal' } });
        await publishService(await w.user(w.owner), service);
    });

    it('counts the funnel, the reasons with the revenue of real offers, and narrows to former patients', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const service = await w.serviceId('ortho_fixed');
        const priced = await createLead(desk, { name: 'گران', mobile: '09126660001', source: 'instagram' });
        const patient = await convertLead(desk, priced, {});
        await createOffer(owner, patient, { service_id: service, level: 'metal' });
        const offer = await db().selectFrom('treatment_offers').select(['service_version_id', 'choice', 'discount']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        await setLeadStatus(desk, priced, { status: 'lost', reason: 'price' });
        const later = await createLead(desk, { name: 'بعداً', mobile: '09126660002', source: 'instagram' });
        await setLeadStatus(desk, later, { status: 'deferred', reason: 'finances', revisit_on: addDays(today, 10) });
        const started = await createLead(desk, { name: 'شروع', mobile: '09126660003' });
        await db().updateTable('leads').set({ status: 'won', consulted_at: new Date() }).where('id', '=', started).execute();
        const former = await createLead(desk, { name: 'قبلی', mobile: '09126660004' });
        await db().updateTable('leads').set({ former_patient: 1 }).where('id', '=', former).execute();
        await setLeadStatus(desk, former, { status: 'lost', reason: 'price' });
        await createLead(desk, { name: 'باز', mobile: '09126660005' });

        const r = await consultationReport(w.clinicId, addDays(today, -89), today);
        expect(r.funnel).toEqual({ leads: 5, consulted: 1, won: 1, deferred: 1, lost: 2, rate: 20, open: 1 });
        const price = r.reasons.lost.find((x) => x.code === 'price')!;
        expect(price).toMatchObject({ label: 'هزینه زیاد است', count: 2, share: 100 });
        expect(price.lost_revenue).toBe(await offerTotal(w.clinicId, { ...offer, discount: Number(offer.discount) }));
        expect(price.lost_revenue).toBe(300_000_000);
        expect(r.reasons.deferred).toMatchObject([{ code: 'finances', count: 1, lost_revenue: 0 }]);
        expect(r.by.source.find((s) => s.key === 'instagram')).toMatchObject({ leads: 2, lost: 1, deferred: 1, rate: 0 });
        expect(r.deferred.upcoming.map((l) => l.id)).toEqual([later]);

        const formerOnly = await consultationReport(w.clinicId, addDays(today, -89), today, 'former');
        expect(formerOnly.funnel).toMatchObject({ leads: 1, lost: 1 });
        expect(formerOnly.reasons.lost).toMatchObject([{ code: 'price', count: 1, lost_revenue: 0 }]);
        expect((await consultationReport(w.otherClinicId, addDays(today, -89), today)).funnel.leads).toBe(0);

        const page = await (await w.as(w.owner)).page('/reports/consultations?days=30&kind=new');
        expect(page.status).toBe(200);
        expect(page.body.props).toMatchObject({ days: 30, kind: 'new' });
        expect(page.body.props.report.funnel.leads).toBe(4);
        expect((await (await w.as(w.reception)).get('/reports/consultations')).status).toBe(403);
    });

    it('calls a withdrawn consultation back only for the chosen reasons, and stops when it reopens', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const rule = await createRule(owner, { name: 'برگرداندن', definition: { trigger: { kind: 'lead_lost', reasons: ['payment_terms'] }, wait_days: 0, actions: task('پیشنهاد اقساط تازه') } });
        const terms = await createLead(desk, { name: 'اقساط', mobile: '09126660011' });
        const fear = await createLead(desk, { name: 'ترس', mobile: '09126660012' });
        await setLeadStatus(desk, terms, { status: 'lost', reason: 'payment_terms' });
        await setLeadStatus(desk, fear, { status: 'lost', reason: 'fear' });
        await runAutomation();
        expect(await ruleTasks(rule)).toEqual([{ lead_id: terms, title: 'پیشنهاد اقساط تازه' }]);
        await runAutomation();
        expect(await ruleTasks(rule)).toHaveLength(1);
        await setRuleActive(owner, rule, false);
    });

    it('calls on a deferred consultation’s return day, and once on a consultation stuck in one step', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const back = await createRule(owner, { name: 'روز برگشت', definition: { trigger: { kind: 'lead_returned' }, wait_days: 0, actions: task('تماس روز برگشت') } });
        const stuck = await createRule(owner, { name: 'ماندن', definition: { trigger: { kind: 'lead_stuck', days: 7 }, wait_days: 0, actions: task('چرا مانده؟') } });
        const deferred = await createLead(desk, { name: 'سفر', mobile: '09126660021' });
        await setLeadStatus(desk, deferred, { status: 'deferred', reason: 'travel', revisit_on: addDays(today, 2) });
        await runAutomation();
        expect(await ruleTasks(back)).toHaveLength(0);
        expect(await reopenDeferredLeads(w.clinicId, addDays(today, 2))).toBe(1);
        await runAutomation(new Date(Date.now() + 3 * DAY));
        expect(await ruleTasks(back)).toEqual([{ lead_id: deferred, title: 'تماس روز برگشت' }]);

        // Every lead of this file was moved today; after 7 days the still-open ones are stuck, each once.
        const quiet = await createLead(desk, { name: 'ساکت', mobile: '09126660022' });
        await runAutomation(new Date(Date.now() + 3 * DAY));
        expect((await ruleTasks(stuck)).map((t) => t.lead_id)).not.toContain(quiet);
        await runAutomation(new Date(Date.now() + 8 * DAY));
        await runAutomation(new Date(Date.now() + 8 * DAY + 60_000));
        expect((await ruleTasks(stuck)).filter((t) => t.lead_id === quiet)).toHaveLength(1);
        await setRuleActive(owner, back, false);
        await setRuleActive(owner, stuck, false);
    });
});
