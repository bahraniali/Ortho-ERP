import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { seal } from '../src/lib/crypto.js';
import { localDate, zonedInstant } from '../src/lib/time.js';
import { currentCatalogue } from '../src/domain/clinical/catalogueStore.js';
import { addAction, openSession, sessionView } from '../src/domain/clinical/sessions.js';
import type { ActionDef } from '../src/domain/clinical/catalogue.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { clinicActions, giveTreatmentsTheirActions, splitForVisit } from '../src/domain/services/ownActions.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { World } from './world.js';

/** Each treatment owns its session actions, open or closed per visit (decisions/0288). */
describe('a treatment owns its session actions', () => {
    let w: World;
    let owner: AuthUser;
    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
    });

    const published = async (code: string) => {
        const r = await db().selectFrom('services as s').innerJoin('service_versions as v', 'v.id', 's.current_version_id').select(['v.id', 'v.definition']).where('s.clinic_id', '=', w.clinicId).where('s.code', '=', code).executeTakeFirstOrThrow();
        const def = readJson<{ own_actions?: ActionDef[]; sessions?: Array<{ visit: string; open: string[] | null }>; actions?: string[] }>(r.definition, {});
        // Since decisions/0296 each session holds its open actions.
        return { id: r.id, def, open: Object.fromEntries((def.sessions ?? []).map((x) => [x.visit, x.open])) };
    };

    /** A session of a new fixed-orthodontics treatment, at a visit of `type` (none: a walk-in). */
    const sessionAt = async (type: string | null) => {
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        if (type) {
            const day = localDate();
            const a = await db()
                .insertInto('appointments')
                .values({ clinic_id: w.clinicId, patient_id: patient, clinician_id: w.clinicianStaffId, appointment_type_id: await w.typeId(type), day, starts_at: zonedInstant(day, 600), ends_at: zonedInstant(day, 620), status: 'confirmed', source: 'staff' })
                .executeTakeFirstOrThrow();
            await db().updateTable('visits').set({ appointment_id: Number(a.insertId) }).where('id', '=', visit).execute();
        }
        return openSession(owner, visit, t);
    };

    /** What the session page offers, read as the page does, from its props. */
    const offered = async (session: number) => {
        const page = await (await w.as(w.owner)).get(`/sessions/${session}`).set('X-Inertia', 'true');
        expect(page.status).toBe(200);
        const props = page.body.props as { actions: Array<{ code: string }>; other_actions: Array<{ code: string }> };
        return { open: props.actions.map((a) => a.code), closed: props.other_actions.map((a) => a.code) };
    };

    it('gives the starter’s treatments their branch’s actions and the ready visits their open ones, once', async () => {
        const { def: fixed, open } = await published('ortho_fixed');
        const codes = fixed.own_actions!.map((a) => a.code);
        expect(codes[0]).toBe('note');
        expect(codes).toEqual(expect.arrayContaining(['bond', 'wire', 'elastic', 'debond']));
        expect(codes).not.toContain('filling');
        expect(open.bonding).toEqual(expect.arrayContaining(['bond', 'band']));
        expect(open.adjustment).toEqual(expect.arrayContaining(['wire', 'elastic', 'chain']));
        expect(open.adjustment).not.toContain('bond');
        expect(await giveTreatmentsTheirActions(db(), w.clinicId)).toBe(0);
    });

    it('copies a pre-0288 version’s listed catalogue actions and its forms’ actions, and leaves owned ones alone', async () => {
        const v = await published('consultation');
        const { own_actions: _gone, sessions: _sessions, shape: _shape, ...old } = v.def as typeof v.def & { shape?: string };
        const forms = [{ key: 'probe', name: 'معاینه', fields: [], actions: [{ code: 'ipr', details: {} }] }];
        await db().updateTable('service_versions').set({ definition: toJson({ ...old, actions: ['exam'], session_templates: forms }) }).where('id', '=', v.id).execute();
        expect(await giveTreatmentsTheirActions(db(), w.clinicId)).toBe(1);
        expect((await published('consultation')).def.own_actions!.map((a) => a.code)).toEqual(['note', 'exam', 'ipr']);
        expect(await giveTreatmentsTheirActions(db(), w.clinicId)).toBe(0);
    });

    it('opens a visit’s actions at the top of its session and folds the rest under «کارهای دیگر»', async () => {
        const monthly = await offered(await sessionAt('adjustment'));
        expect(monthly.open).toEqual(expect.arrayContaining(['note', 'wire', 'elastic']));
        expect(monthly.open).not.toContain('bond');
        expect(monthly.closed).toContain('bond');
        expect(monthly.closed).not.toContain('wire');
        // A walk-in has no visit type: every action is open, as is a visit with no open list.
        const walkIn = await offered(await sessionAt(null));
        expect(walkIn.closed).toEqual([]);
        expect(walkIn.open).toEqual(expect.arrayContaining(['bond', 'wire']));
        expect(splitForVisit([{ code: 'note', label: 'ی', enabled: true, fields: [] }, { code: 'x', label: 'x', enabled: true, fields: [] }], { other: [] }, 'mine').closed).toEqual([]);
    });

    it('records an action with its treatment version; a later edit of the action never rewrites it, and another treatment’s copy stays', async () => {
        const session = await sessionAt('adjustment');
        const id = await addAction(owner, session, { code: 'wire', details: { jaw: 'upper', material: 'niti', size: 'r016' } });
        const row = await db().selectFrom('clinical_actions').select(['service_version_id', 'catalogue_id']).where('id', '=', id).executeTakeFirstOrThrow();
        expect(row.service_version_id).toBe((await published('ortho_fixed')).id);
        expect(row.catalogue_id).toBe((await currentCatalogue(db(), w.clinicId)).id);

        const service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        const own = def.own_actions!.map((a) => (a.code === 'wire' ? { ...a, label: 'سیم' } : a));
        expect(await saveServiceDraft(owner, service, { ...def, own_actions: own })).toEqual({});
        await publishService(owner, service);
        await addAction(owner, session, { code: 'wire', details: { jaw: 'lower', material: 'niti', size: 'r016' } });
        expect((await sessionView(owner, session)).actions.map((a) => a.label)).toEqual(['تعویض وایر', 'سیم']);
        expect((await published('ortho_aligner')).def.own_actions!.find((a) => a.code === 'wire')?.label).toBe('تعویض وایر');
        // Pages keyed by code see each code once, the first treatment's copy first.
        expect((await clinicActions(db(), w.clinicId)).filter((a) => a.code === 'wire')).toHaveLength(1);
    });

    it('still reads an action recorded with the catalogue before 0288', async () => {
        const session = await sessionAt(null);
        const catalogue = await currentCatalogue(db(), w.clinicId);
        await db().insertInto('clinical_actions').values({ clinic_id: w.clinicId, session_id: session, code: 'elastic', catalogue_id: catalogue.id, service_version_id: null, details: seal(JSON.stringify({ pattern: 'class_2' })), sort: 1, created_by: null, updated_by: null }).execute();
        expect((await sessionView(owner, session)).actions[0]).toMatchObject({ label: 'الاستیک' });
    });

    it('names an action added on the page itself, unique in the clinic, and the session’s open list follows it', async () => {
        const service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        const photo = { code: 'new_1', label: 'عکس پیشرفت', enabled: true, fields: [] };
        const sessions = def.sessions!.map((x) => (x.visit === 'adjustment' ? { ...x, open: [...x.open!, 'new_1'], defaults: { new_1: {} } } : x));
        expect(await saveServiceDraft(owner, service, { ...def, own_actions: [...def.own_actions!, photo], sessions })).toEqual({});
        const saved = (await serviceDetail(w.clinicId, service)).definition;
        const added = saved.own_actions!.find((a) => a.label === 'عکس پیشرفت')!;
        expect(added.code).toMatch(/^a_\d+$/);
        const adjustment = saved.sessions!.find((x) => x.visit === 'adjustment')!;
        expect(adjustment.open).toContain(added.code);
        expect(adjustment.open).not.toContain('new_1');
        expect(Object.keys(adjustment.defaults)).toEqual([added.code]);
    });

    it('refuses a draft without «یادداشت» and a form that adds an action the treatment does not own', async () => {
        const service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        const noNote = await saveServiceDraft(owner, service, { ...def, own_actions: def.own_actions!.filter((a) => a.code !== 'note') }).then(() => null, (e) => e);
        expect(noNote?.errors?.own_actions).toMatch(/یادداشت/);
        const form = { key: 'x', name: 'فرم', fields: [], actions: [{ code: 'filling', details: {} }] };
        const errors = await saveServiceDraft(owner, service, { ...def, session_templates: [...def.session_templates, form] });
        expect(errors[`session_templates.${def.session_templates.length}.actions.0`]).toBeDefined();
        await saveServiceDraft(owner, service, def);
    });
});
