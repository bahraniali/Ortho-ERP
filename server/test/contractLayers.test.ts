import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { saveClause } from '../src/domain/patients/contractClauses.js';
import { gather } from '../src/domain/patients/generated.js';
import { createCategory, removeCategory } from '../src/domain/services/categories.js';
import { clinicLayers, effectiveLayer, pickLayer, saveLayer } from '../src/domain/services/contractLayers.js';
import { libraryUse } from '../src/domain/services/links.js';
import { startTreatment } from '../src/domain/services/store.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Layered contracts and consents (decisions/0230): the clinic's wording, then a category, then the treatment. */
describe('contract layers', () => {
    let w: World;
    let serviceId: number;
    let parent: number;
    let child: number;
    let general: string;
    let special: string;
    let own: string;
    beforeAll(async () => {
        w = await World.build();
        serviceId = await w.serviceId('ortho_fixed');
        const owner = await w.user(w.owner);
        const category = (await db().selectFrom('services').select('category_id').where('id', '=', serviceId).executeTakeFirstOrThrow()).category_id!;
        parent = category;
        child = await createCategory(owner, { name: 'براکت ثابت', parent_id: parent });
        await db().updateTable('services').set({ category_id: child }).where('id', '=', serviceId).execute();
        const clause = (title: string, body: string, kind = 'contract') => saveClause(owner, { kind, title, body, condition: 'always', is_active: true });
        general = await clause('دستهٔ ارتودنسی', 'این بند از دستهٔ ارتودنسی برای {{patient.name}} است.');
        special = await clause('زیردسته', 'این بند از زیردستهٔ براکت ثابت است.');
        own = await clause('خود درمان', 'این بند از خود درمان است.');
    });

    const errorOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };

    it('picks the nearest switched-on layer and sets the others aside whole', async () => {
        const owner = await w.user(w.owner);
        expect((await effectiveLayer(w.clinicId, serviceId, 'contract')).source.scope).toBe('clinic');
        await saveLayer(owner, 'category', parent, 'contract', { active: true, clauses: [general] });
        expect(await effectiveLayer(w.clinicId, serviceId, 'contract')).toEqual({ source: { scope: 'category', id: parent, name: expect.any(String) }, clauses: [general] });
        await saveLayer(owner, 'category', child, 'contract', { active: true, clauses: [special] });
        expect((await effectiveLayer(w.clinicId, serviceId, 'contract')).clauses).toEqual([special]);
        await saveLayer(owner, 'service', serviceId, 'contract', { active: true, clauses: [own] });
        expect(await effectiveLayer(w.clinicId, serviceId, 'contract')).toMatchObject({ source: { scope: 'service' }, clauses: [own] });
        // Switched off, a layer keeps its list and the next one up prints.
        await saveLayer(owner, 'service', serviceId, 'contract', { active: false, clauses: [own] });
        expect((await effectiveLayer(w.clinicId, serviceId, 'contract')).clauses).toEqual([special]);
        expect((await clinicLayers(w.clinicId)).find((l) => l.scope === 'service')).toMatchObject({ active: false, clauses: [own] });
        // The consent is a document of its own: nothing set for it, the clinic's wording prints.
        expect((await effectiveLayer(w.clinicId, serviceId, 'consent')).source.scope).toBe('clinic');
    });

    it('refuses a clause of the other kind, an empty switched-on layer and another clinic\'s place', async () => {
        const owner = await w.user(w.owner);
        expect(await errorOf(saveLayer(owner, 'category', parent, 'consent', { active: true, clauses: [general] }))).toHaveProperty('clauses');
        expect(await errorOf(saveLayer(owner, 'category', parent, 'consent', { active: true, clauses: [] }))).toHaveProperty('clauses');
        expect(await errorOf(saveLayer(owner, 'category', parent, 'contract', { active: true, clauses: ['c404'] }))).toHaveProperty('clauses');
        const other = await w.serviceId('ortho_fixed', w.otherClinicId);
        await expect(saveLayer(owner, 'service', other, 'contract', { active: false, clauses: [] })).rejects.toBeInstanceOf(HttpError);
        await expect(saveLayer(owner, 'room', parent, 'contract', { active: false, clauses: [] })).rejects.toBeInstanceOf(HttpError);
        const audits = await db().selectFrom('audit_logs').select('action').where('action', '=', 'contract_layer.saved').execute();
        expect(audits).toHaveLength(4);
    });

    it('prints the layer on the contract page and names where it came from', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'سارا');
        const t = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' }, plan: { down_percent: null, split: 'count', count: 2, every_months: 1, first_due_on: localDate() } });
        const page = await gather(owner, patient, { template: 'treatment_contract', source_id: t });
        expect(page.content.terms?.[0]).toBe('این بند از زیردستهٔ براکت ثابت است.');
        expect(page.content.layer).toBe('دستهٔ «براکت ثابت»');
        const consent = await gather(owner, patient, { template: 'treatment_consent', source_id: t });
        expect(consent.content.layer).toBe('متن کلی مطب');
        expect(consent.content.clauses ?? []).toEqual([]);
    });

    it('lists the categories and treatments using a clause, and drops a removed category\'s layers', async () => {
        const owner = await w.user(w.owner);
        const use = (await libraryUse(w.clinicId)).clauses;
        expect(use[special]).toEqual([{ id: child, name: 'براکت ثابت', category: true }]);
        expect(use[own]?.[0]).toMatchObject({ id: serviceId });
        const empty = await createCategory(owner, { name: 'خالی', parent_id: parent });
        await saveLayer(owner, 'category', empty, 'contract', { active: true, clauses: [general] });
        await removeCategory(owner, empty);
        expect((await clinicLayers(w.clinicId)).some((l) => l.target_id === empty && l.scope === 'category')).toBe(false);
    });

    it('a category\'s «now» is what a treatment placed in it would print', () => {
        const tree = [{ id: 1, parent_id: null, name: 'الف' }, { id: 2, parent_id: 1, name: 'ب' }];
        const layers = [{ scope: 'category' as const, target_id: 1, kind: 'consent' as const, active: true, clauses: ['c1'] }];
        expect(pickLayer(layers, 'consent', { id: 0, category_id: 2 }, tree).source).toEqual({ scope: 'category', id: 1, name: 'الف' });
        expect(pickLayer(layers, 'contract', { id: 0, category_id: 2 }, tree).clauses).toBeNull();
    });

    it('migration 0186 makes each published clause list its treatment\'s layer', async () => {
        await db().deleteFrom('contract_layers').execute();
        const service = await db().selectFrom('services').select('current_version_id').where('id', '=', serviceId).executeTakeFirstOrThrow();
        const v = await db().selectFrom('service_versions').select('definition').where('id', '=', service.current_version_id!).executeTakeFirstOrThrow();
        const def = readJson<Record<string, unknown>>(v.definition, {});
        await db().updateTable('service_versions').set({ definition: JSON.stringify({ ...def, contract: { clauses: [own, special], consent: [] } }) }).where('id', '=', service.current_version_id!).execute();
        const inserts = readFileSync(new URL('../migrations/0186_contract_layers.sql', import.meta.url), 'utf8').replace(/^--.*$/gm, '').split(';').filter((q) => q.includes('INSERT IGNORE'));
        for (const q of inserts) await sql.raw(q).execute(db());
        expect(await clinicLayers(w.clinicId)).toEqual([{ scope: 'service', target_id: serviceId, kind: 'contract', active: true, clauses: [own, special] }]);
    });
});
