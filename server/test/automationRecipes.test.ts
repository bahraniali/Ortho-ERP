import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { RECIPES } from '../src/domain/automation/recipes.js';
import { definitionSchema } from '../src/domain/automation/rules.js';
import { World } from './world.js';

/** Ready-made rules with tappable blanks (decisions/0168). */
describe('ready-made automation rules', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const at = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

    it('starts every recipe from a rule the server accepts, with each blank on a real place', () => {
        for (const r of RECIPES) {
            expect(definitionSchema.safeParse(r.definition).success, r.code).toBe(true);
            for (const b of r.blanks) {
                for (const path of [b.path, ...('also' in b ? (b.also ?? []) : [])]) expect(at(r.definition, path), `${r.code} ${path}`).not.toBeUndefined();
            }
            const used = r.sentence.flatMap((p) => (typeof p === 'string' ? [] : [p.blank]));
            expect([...used].sort(), r.code).toEqual(r.blanks.map((_, i) => i));
        }
    });

    it('is offered on «یادآورها و پیگیری‌های خودکار» and saved as an ordinary rule that remembers its recipe', async () => {
        const owner = await w.as(w.owner);
        const page = await owner.page('/automation');
        expect(page.body.props.recipes.map((r: { code: string }) => r.code)).toContain('opg_day_before');
        expect(page.body.props.vocab.medical_items).toBeTypeOf('object');
        const recipe = RECIPES.find((r) => r.code === 'opg_day_before')!;
        const res = await owner.post('/automation', { name: recipe.name, definition: { ...recipe.definition, trigger: { ...recipe.definition.trigger, days_before: 2 } }, recipe: recipe.code });
        expect([302, 303]).toContain(res.status);
        const row = await db().selectFrom('automation_rules').select(['recipe', 'definition']).where('clinic_id', '=', w.clinicId).orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(row.recipe).toBe('opg_day_before');
        await owner.post('/automation', { name: 'بی‌نام', definition: recipe.definition, recipe: 'made_up' });
        const last = await db().selectFrom('automation_rules').select('recipe').where('clinic_id', '=', w.clinicId).orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(last.recipe).toBeNull();
    });
});
