import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { toJson } from '../src/db/json.js';
import { STARTING_CATALOGUE, catalogueSchema, cleanDetails, type Catalogue } from '../src/domain/clinical/catalogue.js';
import { currentCatalogue } from '../src/domain/clinical/catalogueStore.js';
import { addAction, openSession, sessionView } from '../src/domain/clinical/sessions.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** The clinical action catalogue (decisions/0058); since decisions/0288 it has no editor and changes only with branches. */
describe('clinical action catalogue', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const action = (code: string, c: Catalogue = STARTING_CATALOGUE) => c.actions.find((a) => a.code === code)!;
    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    /** A new published version, as a branch switch makes one (the editor page is gone, decisions/0288). */
    const publish = async (next: Catalogue) => {
        const last = await currentCatalogue(db(), w.clinicId);
        await db().updateTable('action_catalogues').set({ status: 'retired' }).where('id', '=', last.id).execute();
        await db().insertInto('action_catalogues').values({ clinic_id: w.clinicId, version_no: last.version_no + 1, status: 'published', definition: toJson(next), published_at: new Date() }).execute();
    };
    const session = async () => openSession(await w.user(w.owner), await startWalkIn(await w.user(w.reception), { patient_id: await w.patient(), kind: 'walk_in' }), null);

    it('checks details against the action: required fields, options, FDI teeth, bounds', () => {
        const wire = action('wire');
        expect(cleanDetails(wire, { jaw: 'upper', material: 'niti', size: 'r016', bends: '' })).toEqual({ data: { jaw: 'upper', material: 'niti', size: 'r016' }, errors: {} });
        expect(Object.keys(cleanDetails(wire, { jaw: 'upper' }).errors).sort()).toEqual(['details.material', 'details.size']);
        expect(cleanDetails(wire, { jaw: 'side', material: 'gold', size: 'r016' }).errors).toEqual({ 'details.jaw': expect.any(String), 'details.material': expect.any(String) });
        expect(cleanDetails(action('rebond'), { teeth: [21, '11', 11], reason: 'debonded' }).data.teeth).toEqual([11, 21]);
        expect(cleanDetails(action('rebond'), { teeth: [19], reason: 'debonded' }).errors['details.teeth']).toBeTruthy();
        expect(cleanDetails(action('rebond'), { teeth: [55], reason: 'debonded' }).errors).toEqual({});
        expect(cleanDetails(action('tad'), { teeth: [13, 14, 15] }).errors['details.teeth']).toBeTruthy();
        expect(cleanDetails(action('ipr'), { teeth: [11, 21], amount: '0.25' }).data.amount).toBe(0.25);
        expect(cleanDetails(action('ipr'), { teeth: [11, 21], amount: 2 }).errors['details.amount']).toBeTruthy();
    });

    it('gives a clinic version 1 from the starting list once, however many read it at once', async () => {
        const versions = await Promise.all([1, 2, 3].map(() => currentCatalogue(db(), w.clinicId)));
        expect(new Set(versions.map((v) => v.id)).size).toBe(1);
        expect(versions[0]).toMatchObject({ version_no: 1, definition: STARTING_CATALOGUE });
        expect(await db().selectFrom('action_catalogues').select('id').where('clinic_id', '=', w.clinicId).execute()).toHaveLength(1);
    });

    it('records an action with its version and words it, and refuses what the catalogue does not offer', async () => {
        const s = await session();
        const id = await addAction(await w.user(w.assistant), s, { code: 'wire', details: { jaw: 'upper', material: 'niti', size: 'r016' } });
        const row = await db().selectFrom('clinical_actions').select(['catalogue_id', 'details']).where('id', '=', id).executeTakeFirstOrThrow();
        expect(row.catalogue_id).toBe((await currentCatalogue(db(), w.clinicId)).id);
        expect(row.details).not.toContain('niti');
        expect((await sessionView(await w.user(w.owner), s)).actions[0]).toMatchObject({ label: 'تعویض وایر', text: 'سیم 016 NiTi برای فک بالا گذاشته شد.' });
        expect((await errorsOf(addAction(await w.user(w.owner), s, { code: 'implant', details: {} }))).code).toBeTruthy();
        expect((await errorsOf(addAction(await w.user(w.owner), s, { code: 'wire', details: { jaw: 'upper' } })))['details.size']).toBeTruthy();
    });

    it('offers a new version to sessions without a treatment; earlier actions keep reading with theirs', async () => {
        const s = await session();
        await addAction(await w.user(w.owner), s, { code: 'elastic', details: { pattern: 'class_2', side: 'both' } });
        const next: Catalogue = structuredClone(STARTING_CATALOGUE);
        action('elastic', next).label = 'کش';
        action('exam', next).enabled = false;
        next.actions.push({ code: 'photos', label: 'عکس پیشرفت', enabled: true, fields: [{ key: 'views', label: 'نماها', type: 'multi', required: true, options: [{ value: 'front', label: 'روبه‌رو' }, { value: 'side', label: 'نیم‌رخ' }] }] });
        const owner = await w.user(w.owner);
        await publish(next);
        expect((await currentCatalogue(db(), w.clinicId)).version_no).toBe(2);

        await addAction(owner, s, { code: 'elastic', details: { pattern: 'class_3' } });
        await addAction(owner, s, { code: 'photos', details: { views: ['front', 'side'] } });
        expect((await errorsOf(addAction(owner, s, { code: 'exam', details: { hygiene: 'good' } }))).code).toBeTruthy();
        expect((await sessionView(owner, s)).actions.map((a) => a.text)).toEqual(['الاستیک کلاس II سمت دو طرف داده شد.', 'کش کلاس III داده شد.', 'عکس پیشرفت: روبه‌رو و نیم‌رخ']);
    });

    it('keeps «یادداشت» and unique codes in every version', () => {
        const noNote: Catalogue = { actions: STARTING_CATALOGUE.actions.filter((a) => a.code !== 'note') };
        expect(catalogueSchema.safeParse(noNote).error?.issues[0].message).toMatch(/یادداشت/);
        const twice: Catalogue = { actions: [...STARTING_CATALOGUE.actions, action('wire')] };
        expect(catalogueSchema.safeParse(twice).success).toBe(false);
    });

    it('has no page of its own any more: each treatment owns its actions (decisions/0288)', async () => {
        expect((await (await w.as(w.owner)).page('/clinical-actions')).status).toBe(404);
    });
});
