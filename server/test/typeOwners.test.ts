import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { typeBranches } from '../src/domain/scheduling/visitBranches.js';
import { World } from './world.js';

/** Appointment types owned by a treatment, general ones by none (decisions/0209). */
describe('appointment types per treatment', () => {
    let w: World;
    const ownerOf = async (code: string) => (await db().selectFrom('appointment_types').select('service_id').where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow()).service_id;

    beforeAll(async () => {
        w = await World.build();
    });

    it('gives a type to the one treatment that lists it, and keeps shared ones general', async () => {
        expect(await ownerOf('bonding')).toBe(await w.serviceId('ortho_fixed'));
        expect(await ownerOf('records')).toBeNull();
        expect(await ownerOf('emergency')).toBeNull();
    });

    it('makes a type for a treatment from its page and moves it back to general', async () => {
        const owner = await w.as(w.owner);
        const service = await w.serviceId('ortho_fixed');
        expect((await owner.post('/settings/appointment-types', { code: 'wire_change', name: 'تعویض سیم', duration_min: 20, service_id: service })).status).toBe(303);
        expect(await ownerOf('wire_change')).toBe(service);
        const id = (await db().selectFrom('appointment_types').select('id').where('code', '=', 'wire_change').executeTakeFirstOrThrow()).id;
        expect((await typeBranches(w.clinicId)).get(id)).toBe('ortho');
        expect((await owner.put(`/settings/appointment-types/${id}`, { code: 'wire_change', name: 'تعویض سیم', duration_min: 25, service_id: null })).status).toBe(303);
        expect(await ownerOf('wire_change')).toBeNull();
    });

    it('refuses another clinic\'s treatment as owner', async () => {
        const owner = await w.as(w.owner);
        const foreign = await w.serviceId('ortho_fixed', w.otherClinicId);
        const r = await owner.post('/settings/appointment-types', { code: 'stolen', name: 'دزدی', duration_min: 20, service_id: foreign });
        expect(r.status).toBe(422);
        expect(await db().selectFrom('appointment_types').select('id').where('code', '=', 'stolen').executeTakeFirst()).toBeUndefined();
    });

    it('makes up the code of a type named only in Persian', async () => {
        const owner = await w.as(w.owner);
        const service = await w.serviceId('ortho_fixed');
        expect((await owner.post('/settings/appointment-types', { code: '', name: 'جراحی ایمپلنت', duration_min: 60, service_id: service })).status).toBe(303);
        const made = await db().selectFrom('appointment_types').select(['code', 'service_id']).where('clinic_id', '=', w.clinicId).where('name', '=', 'جراحی ایمپلنت').executeTakeFirstOrThrow();
        expect(made.code).toMatch(/^type_\d+$/);
        expect(made.service_id).toBe(service);
    });

    it('shows a failed type save on the treatment page (owner\'s report 2026-11-09)', async () => {
        const owner = await w.as(w.owner);
        const service = await w.serviceId('ortho_fixed');
        await owner.page(`/services/${service}`);
        const r = await owner.inertia('post', '/settings/appointment-types', { code: 'نوبت', name: 'ک', duration_min: 20, service_id: service }).set('Referer', `/services/${service}`);
        expect(r.status).toBe(303);
        const page = await owner.page(`/services/${service}`);
        expect(page.body.props.errors.code).toBeTruthy();
        expect(page.body.props.errors.name).toBeTruthy();
        expect(page.body.props.draft_errors).toEqual({});
    });

    it('sends the treatment page every prop it reads (owner\'s report 2026-11-09: «الگوی تازه» broke the page)', async () => {
        const source = readFileSync(new URL('../../client/src/Pages/Services/Edit.tsx', import.meta.url), 'utf8');
        const params = /export default function ServiceEdit\(\{([^}]*)\}/.exec(source)![1];
        const wanted = params.split(',').map((p) => p.trim().split(':')[0].trim()).filter(Boolean);
        const page = await (await w.as(w.owner)).page(`/services/${await w.serviceId('ortho_fixed')}`);
        expect(wanted.filter((k) => !(k in page.body.props))).toEqual([]);
        expect(page.body.props.action_sources.ready.length).toBeGreaterThan(0);
        expect(page.body.props.definition.own_actions.length).toBeGreaterThan(0);
    });

    it('shows the treatment page with its own types', async () => {
        const page = await (await w.as(w.owner)).page(`/services/${await w.serviceId('ortho_fixed')}`);
        expect(page.status).toBe(200);
        expect(page.body.props.type_rows.some((t: { code: string; service_id: number | null }) => t.code === 'bonding' && t.service_id)).toBe(true);
    });
});
