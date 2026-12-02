import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { linkedForms, linkFormsToVisits } from '../src/domain/services/visitForms.js';
import { saveServiceDraft, serviceDetail } from '../src/domain/services/store.js';
import { World } from './world.js';

/** A session form belongs to one of its treatment's visits (decisions/0287). */
describe('forms belong to visits', () => {
    const visits = [{ code: 'adjustment', name: 'ویزیت ماهانه' }, { code: 'debond', name: 'برداشتن براکت' }];

    it('keeps a valid link, drops a foreign one, links by the ready map, then by a single same name', () => {
        const out = linkedForms(
            [
                { key: 'a', name: 'هر چیز', visit: 'adjustment' },
                { key: 'b', name: 'هر چیز', visit: 'bonding' },
                { key: 'monthly', name: 'کنترل' },
                { key: 'c', name: 'برداشتن براکت' },
            ],
            visits,
            { monthly: 'adjustment' },
        );
        expect(out.map((f) => f.visit)).toEqual(['adjustment', undefined, 'adjustment', 'debond']);
    });

    describe('in a clinic', () => {
        let w: World;
        beforeAll(async () => {
            w = await World.build();
        });

        it('gives the starter’s ready forms their visits, which since decisions/0296 open them as actions', async () => {
            const v = await db().selectFrom('services as s').innerJoin('service_versions as v', 'v.service_id', 's.id').select('v.definition').where('s.clinic_id', '=', w.clinicId).where('s.code', '=', 'ortho_fixed').executeTakeFirstOrThrow();
            const def = readJson<{ session_templates?: unknown[]; sessions: Array<{ visit: string; open: string[] | null }> }>(v.definition, { sessions: [] });
            expect(def.session_templates).toBeUndefined();
            expect(def.sessions.find((x) => x.visit === 'adjustment')?.open).toContain('tpl_monthly');
            expect(def.sessions.find((x) => x.visit === 'bonding')?.open).not.toContain('tpl_monthly');
            expect(await linkFormsToVisits(db(), w.clinicId)).toBe(0);
        });

        it('refuses a form linked to a visit that is not the treatment’s', async () => {
            const owner = await w.user(w.owner);
            const id = await w.serviceId('ortho_fixed');
            const { definition } = await serviceDetail(w.clinicId, id);
            const forms = [{ key: 'odd', name: 'فرم', fields: [{ key: 'x', label: 'ایکس', type: 'text' as const }], actions: [], visit: 'aligner_checkup' }];
            const errors = await saveServiceDraft(owner, id, { ...definition, session_templates: forms });
            expect(errors['session_templates.0.visit']).toBeDefined();
        });
    });
});
