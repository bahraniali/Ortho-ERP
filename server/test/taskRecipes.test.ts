import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { setupState } from '../src/domain/clinic/onboarding.js';
import { firstOn, nextAfter } from '../src/domain/tasks/schedule.js';
import { addRecipes, recipeChoices, RECIPES } from '../src/domain/tasks/recipes.js';
import { seriesSchema } from '../src/domain/tasks/series.js';
import { fromJalali } from '../src/lib/time.js';
import { World } from './world.js';

/** Ready-made recurring tasks in «راه‌اندازی مطب» (decisions/0155). */
describe('ready-made recurring tasks', () => {
    let w: World;

    beforeAll(async () => {
        w = await World.build();
    });

    it('offers about fifteen valid recipes with unique keys', () => {
        expect(RECIPES.length).toBeGreaterThanOrEqual(15);
        expect(new Set(RECIPES.map((r) => r.key)).size).toBe(RECIPES.length);
        for (const r of RECIPES) expect(seriesSchema.safeParse(r.series).success, r.key).toBe(true);
    });

    it('runs an anchored yearly series in its own month', () => {
        const yearly = { frequency: 'monthly' as const, every: 12, weekday: null, month_day: 31, anchor_month: 3, workdays_only: false };
        const work = new Set([0, 1, 2, 3, 4, 6]);
        // From «آبان ۱۴۰۵» the next end of «خرداد» is in 1406 (31 days in «خرداد»).
        expect(firstOn(yearly, fromJalali(1405, 8, 10), work)).toBe(fromJalali(1406, 3, 31));
        expect(firstOn(yearly, fromJalali(1405, 3, 5), work)).toBe(fromJalali(1405, 3, 31));
        expect(nextAfter(yearly, fromJalali(1406, 3, 31), work)).toBe(fromJalali(1407, 3, 31));
        const quarterly = { ...yearly, every: 3, month_day: 15, anchor_month: 1 };
        expect(firstOn(quarterly, fromJalali(1405, 8, 10), work)).toBe(fromJalali(1405, 10, 15));
    });

    it('adds the chosen recipes once, and «راه‌اندازی مطب» counts the step done', async () => {
        const owner = await w.user(w.owner);
        expect((await setupState(w.clinicId)).steps.find((s) => s.key === 'tasks')).toMatchObject({ done: false, route: 'tasks.recurring' });
        expect(await addRecipes(owner, ['till_close', 'income_tax'])).toBe(2);
        expect(await addRecipes(owner, ['till_close', 'stock_count'])).toBe(1);
        const rows = await db().selectFrom('task_series').select(['recipe', 'done_when', 'anchor_month', 'assignee_role']).where('clinic_id', '=', w.clinicId).orderBy('id').execute();
        expect(rows).toEqual([
            { recipe: 'till_close', done_when: 'till_closed', anchor_month: null, assignee_role: 'reception' },
            { recipe: 'income_tax', done_when: null, anchor_month: 3, assignee_role: 'finance' },
            { recipe: 'stock_count', done_when: 'stock_counted', anchor_month: null, assignee_role: 'finance' },
        ]);
        expect((await recipeChoices(w.clinicId)).filter((c) => c.added).map((c) => c.key)).toEqual(['till_close', 'stock_count', 'income_tax']);
        expect((await recipeChoices(w.otherClinicId)).some((c) => c.added)).toBe(false);
        expect((await setupState(w.clinicId)).steps.find((s) => s.key === 'tasks')?.done).toBe(true);
        await expect(addRecipes(owner, ['nope'])).rejects.toMatchObject({ errors: { recipes: expect.any(String) } });
        await expect(addRecipes(owner, [])).rejects.toMatchObject({ errors: { recipes: expect.any(String) } });
    });

    it('is offered on «کارهای تکراری» and added there by a task manager only', async () => {
        const owner = await w.as(w.owner);
        const page = await owner.page('/tasks/recurring').expect(200);
        expect(page.body.props.recipes.length).toBe(RECIPES.length);
        expect([302, 303]).toContain((await owner.post('/tasks/recurring/recipes', { recipes: ['payroll'] })).status);
        expect((await (await w.as(w.assistant)).post('/tasks/recurring/recipes', { recipes: ['rent'] })).status).toBe(403);
    });
});
