import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { markStep, setupState } from '../src/domain/clinic/onboarding.js';
import { World } from './world.js';

/** The setup checklist (roadmap phase 2.2, decisions/0012). */
describe('setup checklist', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const stepOf = async (clinicId: number, key: string) => (await setupState(clinicId)).steps.find((s) => s.key === key)!;

    it('lists steps in the owner\'s order, and coming ones never count', async () => {
        const s = await setupState(w.clinicId);
        expect([...new Set(s.steps.map((x) => x.group))]).toEqual(['connect', 'features', 'lab', 'network']);
        expect(s.total).toBe(s.steps.filter((x) => x.available).length);
        expect(s.steps.filter((x) => !x.available).every((x) => !x.done)).toBe(true);
    });

    it('works steps out from records, and keeps only hand ticks', async () => {
        await db().updateTable('clinics').set({ phone: null, address: null, core_account_id: null }).where('id', '=', w.clinicId).execute();
        expect((await stepOf(w.clinicId, 'profile')).done).toBe(false);
        await db().updateTable('clinics').set({ phone: '02122223333', address: 'تهران' }).where('id', '=', w.clinicId).execute();
        expect(await stepOf(w.clinicId, 'profile')).toMatchObject({ done: true, marked: false });

        const owner = await w.user(w.owner);
        await markStep(owner, 'schedule', true);
        expect(await stepOf(w.clinicId, 'schedule')).toMatchObject({ done: true, marked: true });
        expect((await stepOf(w.otherClinicId, 'schedule')).done).toBe(false);
        await markStep(owner, 'schedule', false);
        expect((await stepOf(w.clinicId, 'schedule')).done).toBe(false);

        await expect(markStep(owner, 'profile', true)).rejects.toThrow();
        await expect(markStep(owner, 'lab', true)).rejects.toThrow();
        await expect(markStep(owner, 'nonsense', true)).rejects.toThrow();
    });

    it('shows the card to the owner until hidden, and the page only to settings managers', async () => {
        const owner = await w.as(w.owner);
        // The card is the dashboard's `setup` widget (decisions/0239).
        const card = async (page: Promise<{ body: { props: { widgets: Array<{ key: string; data?: { total: number } }> } } }>) => (await page).body.props.widgets.find((x) => x.key === 'setup')?.data ?? null;
        expect((await card(owner.page('/')))!.total).toBeGreaterThan(0);
        expect(await card((await w.as(w.reception)).page('/'))).toBeNull();
        expect((await (await w.as(w.reception)).page('/setup')).status).toBe(403);

        expect([302, 303]).toContain((await owner.post('/setup/steps/types', { done: true })).status);
        const page = await owner.page('/setup');
        expect(page.body.component).toBe('Setup');
        expect(page.body.props.setup.steps.find((s: { key: string }) => s.key === 'types').marked).toBe(true);
        expect((await owner.post('/setup/steps/profile', { done: true })).status).toBe(422);

        await owner.post('/setup/hidden', { hidden: true });
        expect(await card(owner.page('/'))).toBeNull();
        await owner.post('/setup/hidden', { hidden: false });
        expect(await card(owner.page('/'))).not.toBeNull();
    });
});
