import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { saveDraft } from '../src/domain/bpms/store.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { copyPathFrom, giveTreatmentsTheirPaths, pathTypes } from '../src/domain/services/ownPath.js';
import { createService, startingTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/**
 * Each treatment owns its «مسیر درمان» and the path offers only the visits of its branch (decisions/0287,
 * owner's ask 2026-11-09: no orthodontic visits in the implant's path).
 */
describe('each treatment owns its path', () => {
    let w: World;
    const pathOf = async (serviceId: number) => {
        const s = await db().selectFrom('services as s').innerJoin('service_versions as v', 'v.service_id', 's.id').select(['v.definition', 'v.status']).where('s.id', '=', serviceId).orderBy('v.id', 'desc').executeTakeFirstOrThrow();
        const code = readJson<{ process: string }>(s.definition, { process: '' }).process;
        return db().selectFrom('process_definitions').selectAll().where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
    };

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
    });

    it('gives the starter treatments their own paths, the one named after a path keeping it', async () => {
        await giveTreatmentsTheirPaths(db(), w.clinicId);
        for (const code of ['consultation', 'ortho_fixed', 'ortho_aligner']) {
            const id = await w.serviceId(code);
            const p = await pathOf(id);
            expect(p.service_id).toBe(id);
            expect(p.code).toBe(code);
        }
    });

    it('copies the category default for a treatment made by hand, with visits of its own (decisions/0296)', async () => {
        const owner = await w.user(w.owner);
        const consultation = await pathOf(await w.serviceId('consultation'));
        const id = await createService(owner, { code: 'implant_one', name: 'ایمپلنت تک‌واحدی', category: 'implant' }, await startingTreatment(w.clinicId, 'ایمپلنت تک‌واحدی', 'consultation'));
        const p = await pathOf(id);
        expect(p.service_id).toBe(id);
        expect(p.id).not.toBe(consultation.id);
        expect(p.name).toBe('مسیر ایمپلنت تک‌واحدی');
        expect(p.current_version_id).not.toBeNull();
        // The copied path books the implant's own new visits (general ones stay shared), never the consultation's own.
        const v = await db().selectFrom('process_versions').select('graph').where('id', '=', p.current_version_id!).executeTakeFirstOrThrow();
        const booked = readJson<{ stages: Array<{ appointment_type?: string }> }>(v.graph, { stages: [] }).stages.flatMap((st) => st.appointment_type ?? []);
        const owners = await db().selectFrom('appointment_types').select('service_id').where('clinic_id', '=', w.clinicId).where('code', 'in', booked).execute();
        expect(owners.some((t) => t.service_id === id)).toBe(true);
        expect(owners.every((t) => t.service_id === id || t.service_id === null)).toBe(true);
        // The consultation keeps its own path.
        expect((await pathOf(await w.serviceId('consultation'))).id).toBe(consultation.id);
    });

    it('gives a treatment with no path to start from a fresh path of one visit of its own', async () => {
        const owner = await w.user(w.owner);
        const id = await createService(owner, { code: 'whitening', name: 'بلیچینگ', category: 'restorative' }, await startingTreatment(w.clinicId, 'بلیچینگ', null));
        const p = await pathOf(id);
        expect(p.service_id).toBe(id);
        const v = await db().selectFrom('process_versions').select(['graph', 'status']).where('id', '=', p.current_version_id!).executeTakeFirstOrThrow();
        const g = readJson<{ stages: Array<{ kind: string; appointment_type: string }> }>(v.graph, { stages: [] });
        expect(g.stages).toHaveLength(1);
        const type = await db().selectFrom('appointment_types').select(['name', 'service_id']).where('clinic_id', '=', w.clinicId).where('code', '=', g.stages[0].appointment_type).executeTakeFirstOrThrow();
        expect(type).toEqual({ name: 'بلیچینگ', service_id: id });
    });

    it('offers an implant path only its own, general and implant visits, never orthodontic ones', async () => {
        const id = await w.serviceId('implant_one');
        await db().insertInto('appointment_types').values({ clinic_id: w.clinicId, service_id: id, code: 'implant_surgery', name: 'جراحی ایمپلنت', duration_min: 60 }).execute();
        // A visit no treatment owns or lists is general (visitBranches.ts), e.g. a clinic's own X-ray visit.
        await db().insertInto('appointment_types').values({ clinic_id: w.clinicId, code: 'xray', name: 'عکس', duration_min: 15 }).execute();
        const t = await pathTypes(w.clinicId, id);
        const codes = new Map(t.allowed.map((x) => [x.code, x.group]));
        expect(codes.get('implant_surgery')).toBe('own');
        expect(codes.get('xray')).toBe('general');
        // The orthodontic practice's consultation is an orthodontic treatment, so its visits are not offered either.
        expect(codes.has('consult')).toBe(false);
        expect(codes.has('bonding')).toBe(false);
        expect(codes.has('aligner_checkup')).toBe(false);
        expect(t.foreign.has('bonding')).toBe(true);
    });

    it('refuses an orthodontic visit in the implant path, naming why', async () => {
        const owner = await w.user(w.owner);
        const p = await pathOf(await w.serviceId('implant_one'));
        const stage = { key: 'surgery', label: 'جراحی', kind: 'appointment', role: 'clinician', description: '', checklist: [], prerequisites: [], on_enter: [], outcomes: [{ key: 'done', label: 'انجام شد', next: null, actions: [] }] };
        const bad = await saveDraft(owner, p.id, { start: 'surgery', stages: [{ ...stage, appointment_type: 'bonding' }] });
        expect(bad['stages.0.appointment_type']).toMatch(/شاخهٔ دیگر/);
        expect(await saveDraft(owner, p.id, { start: 'surgery', stages: [{ ...stage, appointment_type: 'implant_surgery' }] })).toEqual({});
    });

    it('lets a treatment copy another treatment’s path into its draft', async () => {
        const owner = await w.user(w.owner);
        const implant = await w.serviceId('implant_one');
        const id = await copyPathFrom(owner, implant, { from: await w.serviceId('ortho_fixed') });
        expect(id).toBe((await pathOf(implant)).id);
        const draft = await db().selectFrom('process_versions').select('graph').where('process_id', '=', id).where('status', '=', 'draft').executeTakeFirstOrThrow();
        const fixed = await db().selectFrom('process_versions').select('graph').where('id', '=', (await pathOf(await w.serviceId('ortho_fixed'))).current_version_id!).executeTakeFirstOrThrow();
        expect(readJson(draft.graph, null)).toEqual(readJson(fixed.graph, null));
        await expect(copyPathFrom(owner, implant, { from: implant })).rejects.toThrow();
    });

    it('gives each ready treatment its own path', async () => {
        const owner = await w.user(w.owner);
        await addGeneralSet(owner);
        const rows = await db().selectFrom('services').select('id').where('clinic_id', '=', w.clinicId).execute();
        const owners = new Set<number>();
        for (const r of rows) {
            const p = await pathOf(r.id);
            expect(p.service_id).toBe(r.id);
            owners.add(p.id);
        }
        expect(owners.size).toBe(rows.length);
    });

    it('is idempotent', async () => {
        expect(await giveTreatmentsTheirPaths(db(), w.clinicId)).toBe(0);
    });
});
