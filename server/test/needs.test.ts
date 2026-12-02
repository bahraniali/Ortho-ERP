import { beforeAll, describe, expect, it } from 'vitest';
import { needLabel, readNeeds } from '../src/domain/scheduling/needs.js';
import { World } from './world.js';

/** What an appointment type needs ready (decisions/0054). */
describe('appointment type needs', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const typeForm = (needs: unknown) => ({ code: 'bonding', name: 'نصب براکت', duration_min: 60, needs_clinician: true, resource_kind: 'chair', needs });

    it('saves people, devices and items with the type, and shows them back', async () => {
        const owner = await w.as(w.owner);
        const id = await w.typeId('bonding');
        const needs = [
            { kind: 'staff', ref: 'assistant', qty: 1 },
            { kind: 'device', ref: 'scanner', qty: 1 },
            { kind: 'item', ref: 'کیت براکت', qty: 2 },
        ];
        expect((await owner.put(`/settings/appointment-types/${id}`, typeForm(needs))).status).toBe(303);
        const page = await owner.page('/settings/appointment-types');
        expect(page.body.props.types.find((t: { id: number }) => t.id === id).needs).toEqual(needs);
        expect(page.body.props.roles.assistant).toBe('دستیار');
        expect(needs.map((n) => needLabel(n as never))).toEqual(['دستیار', 'اسکنر', 'کیت براکت ×۲']);
    });

    it('refuses a role or device the app does not know, an unnamed item and a long list', async () => {
        const owner = await w.as(w.owner);
        const id = await w.typeId('bonding');
        for (const bad of [[{ kind: 'staff', ref: 'janitor', qty: 1 }], [{ kind: 'device', ref: 'laser', qty: 1 }], [{ kind: 'item', ref: ' ', qty: 1 }], Array.from({ length: 21 }, () => ({ kind: 'item', ref: 'کش', qty: 1 }))]) {
            expect((await owner.put(`/settings/appointment-types/${id}`, typeForm(bad))).status).toBe(422);
        }
    });

    it('reads a missing or broken stored list as empty', () => {
        expect(readNeeds(null)).toEqual([]);
        expect(readNeeds('not json')).toEqual([]);
        expect(readNeeds('[{"kind":"staff","ref":"nobody","qty":1}]')).toEqual([]);
    });
});
