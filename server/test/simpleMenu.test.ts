import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { World } from './world.js';

describe('the simple menu (decisions/0126)', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('is the clinic’s own choice, shown to every page, and changes no permission', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.page('/patients')).body.props.simpleMenu).toBe(false);
        const { name } = await db().selectFrom('clinics').select('name').where('id', '=', w.clinicId).executeTakeFirstOrThrow();
        expect((await owner.put('/settings/clinic', { name, menu_mode: 'simple' })).status).toBe(303);
        expect((await owner.page('/settings/clinic')).body.props.clinic.menu_mode).toBe('simple');
        expect((await owner.page('/patients')).body.props.simpleMenu).toBe(true);
        // A screen the menu hides still opens for whoever may see it.
        expect((await owner.page('/kpis')).status).toBe(200);
        // The other clinic keeps its full menu.
        expect((await (await w.as(w.otherOwner)).page('/patients')).body.props.simpleMenu).toBe(false);
        expect((await owner.put('/settings/clinic', { name, menu_mode: 'tiny' })).status).toBe(422);
    });
});
