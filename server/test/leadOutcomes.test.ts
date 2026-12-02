import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { createLead, leadDetail, runLeadFollowUps, setLeadStatus } from '../src/domain/crm/leads.js';
import { addReason, clinicReasons, setReasonHidden } from '../src/domain/crm/outcomeReasons.js';
import { ValidationError } from '../src/lib/errors.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** How a consultation ends without treatment: «درمان در آینده» and «انصراف» with a reason (decisions/0232). */
describe('lead outcomes', () => {
    let w: World;
    const today = localDate();
    const lead = (id: number) => db().selectFrom('leads').select(['status', 'outcome_reason', 'outcome_note', 'next_follow_up_on']).where('id', '=', id).executeTakeFirstOrThrow();
    const field = async (p: Promise<unknown>) => {
        try {
            await p;
        } catch (e) {
            if (e instanceof ValidationError) return Object.keys(e.errors)[0];
            throw e;
        }
        return null;
    };

    beforeAll(async () => {
        w = await World.build();
    });

    it('closes as lost only with a reason from the list, and «سایر» only with a note', async () => {
        const desk = await w.user(w.reception);
        const id = await createLead(desk, { name: 'رها', mobile: '09125551001' });
        expect(await field(setLeadStatus(desk, id, { status: 'lost' }))).toBe('reason');
        expect(await field(setLeadStatus(desk, id, { status: 'lost', reason: 'made_up' }))).toBe('reason');
        expect(await field(setLeadStatus(desk, id, { status: 'lost', reason: 'other' }))).toBe('note');
        await setLeadStatus(desk, id, { status: 'lost', reason: 'other', note: 'به شهر دیگری رفت' });
        expect(await lead(id)).toEqual({ status: 'lost', outcome_reason: 'other', outcome_note: 'به شهر دیگری رفت', next_follow_up_on: null });
        const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'lead.status').orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(JSON.stringify(audit.data)).not.toContain('شهر');
        // Back on the path, the outcome is cleared.
        await setLeadStatus(desk, id, { status: 'contacted' });
        expect(await lead(id)).toMatchObject({ status: 'contacted', outcome_reason: null, outcome_note: null });
    });

    it('defers to a return day after today, keeps the mobile taken, and comes back on that day', async () => {
        const desk = await w.user(w.reception);
        const id = await createLead(desk, { name: 'آرمان', mobile: '09125551002' });
        expect(await field(setLeadStatus(desk, id, { status: 'deferred', reason: 'finances' }))).toBe('revisit_on');
        expect(await field(setLeadStatus(desk, id, { status: 'deferred', reason: 'finances', revisit_on: today }))).toBe('revisit_on');
        expect(await field(setLeadStatus(desk, id, { status: 'deferred', reason: 'price', revisit_on: addDays(today, 30) }))).toBe('reason');
        await setLeadStatus(desk, id, { status: 'deferred', reason: 'finances', revisit_on: addDays(today, 30) });
        expect(await lead(id)).toEqual({ status: 'deferred', outcome_reason: 'finances', outcome_note: null, next_follow_up_on: addDays(today, 30) });
        expect(await field(createLead(desk, { name: 'آرمان', mobile: '09125551002' }))).toBe('mobile');

        // Nothing happens before the day; on the day it is back on the follow-up list and reception hears of it.
        await runLeadFollowUps(w.clinicId, addDays(today, 29));
        expect((await lead(id)).status).toBe('deferred');
        const made = await runLeadFollowUps(w.clinicId, addDays(today, 30));
        expect(await lead(id)).toEqual({ status: 'contacted', outcome_reason: null, outcome_note: null, next_follow_up_on: addDays(today, 30) });
        expect(made).toBeGreaterThan(0);
        const log = (await leadDetail(w.clinicId, id)).notes.map((n) => n.body);
        expect(log).toEqual(['contacted', 'deferred: وضع مالی فعلی']);
    });

    it('lets a clinic add its own reasons and switch base ones off, never «سایر»', async () => {
        const owner = await w.user(w.owner);
        const desk = await w.user(w.reception);
        const code = await addReason(owner, { outcome: 'lost', label: 'بیمه پوشش نمی‌دهد' });
        expect(await field(addReason(owner, { outcome: 'lost', label: 'بیمه پوشش نمی‌دهد' }))).toBe('label');
        await setReasonHidden(owner, 'lost', 'fear', true);
        expect(await field(setReasonHidden(owner, 'lost', 'other', true))).toBe('code');
        const list = await clinicReasons(w.clinicId, 'lost');
        expect(list.at(-1)).toMatchObject({ code: 'other', hidden: false });
        expect(list.find((r) => r.code === code)).toMatchObject({ label: 'بیمه پوشش نمی‌دهد', custom: true, hidden: false });
        expect(list.find((r) => r.code === 'fear')?.hidden).toBe(true);
        // Another clinic does not see it.
        expect((await clinicReasons(w.otherClinicId, 'lost')).some((r) => r.code === code)).toBe(false);

        const id = await createLead(desk, { name: 'سپیده', mobile: '09125551003' });
        expect(await field(setLeadStatus(desk, id, { status: 'lost', reason: 'fear' }))).toBe('reason');
        await setLeadStatus(desk, id, { status: 'lost', reason: code });
        expect((await leadDetail(w.clinicId, id)).lead.outcome_label).toBe('بیمه پوشش نمی‌دهد');
        // A reason switched off later still names the leads closed with it.
        await setReasonHidden(owner, 'lost', code, true);
        expect((await leadDetail(w.clinicId, id)).lead.outcome_label).toBe('بیمه پوشش نمی‌دهد');
    });

    it('serves the settings page to the manager only', async () => {
        const owner = await w.as(w.owner);
        const desk = await w.as(w.reception);
        expect((await owner.page('/settings/lead-reasons')).status).toBe(200);
        expect((await desk.page('/settings/lead-reasons')).status).toBe(403);
        expect((await owner.post('/settings/lead-reasons', { outcome: 'deferred', label: 'منتظر وام' })).status).toBe(303);
        expect((await owner.put('/settings/lead-reasons/deferred/travel', { hidden: true })).status).toBe(303);
        expect((await owner.put('/settings/lead-reasons/nope/travel', { hidden: true })).status).toBe(404);
        expect((await clinicReasons(w.clinicId, 'deferred')).find((r) => r.code === 'travel')?.hidden).toBe(true);
    });
});
