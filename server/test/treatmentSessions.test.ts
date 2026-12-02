import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { localDate, zonedInstant } from '../src/lib/time.js';
import { addActions, openSession, sessionView } from '../src/domain/clinical/sessions.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { graphSchema, type Graph } from '../src/domain/bpms/graph.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { ownPathOf } from '../src/domain/services/ownPath.js';
import { copyDefinitionFrom, createService, publishService, saveServiceDraft, serviceDetail, startTreatment, startingTreatment } from '../src/domain/services/store.js';
import { giveTreatmentsTheirSessions } from '../src/domain/services/treatmentSessions.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { World } from './world.js';

/** «جلسه‌های درمان» against the database (decisions/0296): the start-up move, new and copied treatments, publish, general visits. */
describe('treatment sessions', () => {
    let w: World;
    let owner: AuthUser;
    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        await addGeneralSet(owner);
    });

    const definitionOf = async (serviceId: number, status: 'draft' | 'published') => {
        const v = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', serviceId).where('status', '=', status).orderBy('id', 'desc').executeTakeFirstOrThrow();
        return { id: v.id, def: readJson<Record<string, any>>(v.definition, {}) };
    };
    const pathOf = async (serviceId: number): Promise<{ graph: Graph; versionId: number }> => {
        const own = (await ownPathOf(db(), w.clinicId, serviceId))!;
        const v = await db().selectFrom('process_versions').select('graph').where('id', '=', own.current_version_id!).executeTakeFirstOrThrow();
        return { graph: graphSchema.parse(readJson(v.graph, null)), versionId: own.current_version_id! };
    };
    const typeOf = (code: string) => db().selectFrom('appointment_types').select(['code', 'name', 'service_id', 'duration_min']).where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
    const publish = async (serviceId: number, def: Record<string, unknown>) => {
        expect(await saveServiceDraft(owner, serviceId, def)).toEqual({});
        await publishService(owner, serviceId);
    };
    /** A new restorative treatment made from scratch, published with a price. */
    const newSingle = async (code: string, name: string) => {
        const id = await createService(owner, { code, name, category: 'restorative' }, await startingTreatment(w.clinicId, name, null));
        const { def } = await definitionOf(id, 'draft');
        await publish(id, { ...def, pricing: { ...def.pricing, base: 1_000_000 } });
        return id;
    };

    it('gives the starter and the ready set the new model: ortho always a list, the ready forms as actions', async () => {
        const fixed = (await definitionOf(await w.serviceId('ortho_fixed'), 'published')).def;
        expect(fixed.shape).toBeUndefined();
        expect(fixed.session_templates).toBeUndefined();
        expect(fixed.visit_actions).toBeUndefined();
        expect(fixed.sessions.map((s: { visit: string }) => s.visit)).toEqual(expect.arrayContaining(['bonding', 'adjustment', 'debond']));
        const scaling = (await definitionOf(await w.serviceId('scaling'), 'draft')).def;
        expect(scaling.sessions).toHaveLength(1);
        expect(scaling.own_actions.map((a: { code: string }) => a.code)).toContain('tpl_session');
    });

    it('moves a version made before sessions in place, once, and a running treatment keeps its process version', async () => {
        const service = await w.serviceId('ortho_fixed');
        const patient = await w.patient();
        const running = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const instance = await db().selectFrom('process_instances').select('process_version_id').where('treatment_id', '=', running).executeTakeFirstOrThrow();
        const { id, def } = await definitionOf(service, 'published');
        const { shape: _s, sessions: _l, ...old } = def;
        const form = { key: 'wires', name: 'فرم سیم', visit: 'adjustment', fields: [{ key: 'remark', label: 'توضیح', type: 'textarea' }], actions: [{ code: 'wire', details: { material: 'niti' } }] };
        await db().updateTable('service_versions').set({ definition: toJson({ ...old, session_templates: [form], visit_actions: { adjustment: ['wire'] } }) }).where('id', '=', id).execute();

        expect(await giveTreatmentsTheirSessions(db(), w.clinicId)).toBe(1);
        const moved = (await definitionOf(service, 'published')).def;
        expect(moved.shape).toBeUndefined();
        expect(moved.session_templates).toBeUndefined();
        expect(moved.own_actions.find((a: { code: string }) => a.code === 'tpl_wires')).toMatchObject({ label: 'فرم سیم' });
        const adjustment = moved.sessions.find((s: { visit: string }) => s.visit === 'adjustment');
        expect(adjustment.open).toEqual(expect.arrayContaining(['note', 'wire', 'tpl_wires']));
        expect(adjustment.defaults.wire).toEqual({ material: 'niti' });
        expect(await giveTreatmentsTheirSessions(db(), w.clinicId)).toBe(0);

        // Publishing the moved version keeps the hand-made orthodontic path, and the running treatment its version.
        await publish(service, moved);
        const after = await db().selectFrom('process_instances').select('process_version_id').where('treatment_id', '=', running).executeTakeFirstOrThrow();
        expect(after.process_version_id).toBe(instance.process_version_id);
        expect((await serviceDetail(w.clinicId, service)).path_mode).toBe('custom');
    });

    it('makes a new treatment one session, with a visit and a generated path of its own', async () => {
        const id = await newSingle('veneer', 'لمینت');
        const { def } = await definitionOf(id, 'published');
        expect(def.shape).toBeUndefined();
        expect(def.sessions).toHaveLength(1);
        const visit = await typeOf(def.sessions[0].visit);
        expect(visit).toMatchObject({ service_id: id, name: 'لمینت', duration_min: 30 });
        const { graph } = await pathOf(id);
        expect(graph.stages.map((s) => s.appointment_type)).toEqual([visit.code]);
        expect((await serviceDetail(w.clinicId, id)).path_mode).toBe('generated');
    });

    it('grows a one-session treatment into a list: an added session gets its visit, and publishing regenerates the path', async () => {
        const id = await newSingle('crown', 'روکش');
        const { def } = await definitionOf(id, 'published');
        const second = { visit: 'new_1', name: 'تحویل روکش', repeat: 2, gap: { min_days: 7, max_days: 14 }, open: null, defaults: {}, duration_min: 45 };
        await publish(id, { ...def, sessions: [{ ...def.sessions[0], name: 'تراش و قالب' }, second] });
        const saved = (await definitionOf(id, 'published')).def;
        const [first, made] = saved.sessions;
        expect(made.visit).toMatch(/^crown_\d+$/);
        expect(made.duration_min).toBeUndefined();
        expect(await typeOf(made.visit)).toMatchObject({ service_id: id, name: 'تحویل روکش', duration_min: 45 });
        expect((await typeOf(first.visit)).name).toBe('تراش و قالب');
        const { graph } = await pathOf(id);
        expect(graph.stages.map((s) => s.appointment_type)).toEqual([first.visit, made.visit]);
        expect(graph.stages[1].interval).toEqual({ min_days: 7, max_days: 14 });
        expect(graph.stages[1].outcomes.map((o) => o.key)).toEqual(['again', 'done']);
        expect((await serviceDetail(w.clinicId, id)).path_mode).toBe('generated');
        // The retired shape (decisions/0315) limits nothing and is never written, whatever an old page sends.
        expect(await saveServiceDraft(owner, id, { ...saved, shape: 'single' })).toEqual({});
        expect((await definitionOf(id, 'draft')).def.shape).toBeUndefined();
    });

    it('places a lab work by its row, holds the visit after a waiting one, and stops the path at a waiting staff task (decisions/0317)', async () => {
        const id = await newSingle('bridge', 'بریج');
        const { def } = await definitionOf(id, 'published');
        const lab = { enabled: true, works: [{ key: 'work_1', name: 'بریج', lab_id: null, price_id: null, steps: [], final_days: null, answers: {}, order_after: [] }] };
        const rows = (wait: boolean) => [
            def.sessions[0],
            { visit: 'lab_1', name: 'بریج', repeat: 1, gap: null, open: null, defaults: {}, lab: { work: 'work_1', wait } },
            { visit: 'task_1', name: 'تماس با بیمار', repeat: 1, gap: null, open: null, defaults: {}, task: { role: 'reception', due_days: 1, wait: true } },
            { visit: 'new_1', name: 'تحویل بریج', repeat: 1, gap: null, open: null, defaults: {}, duration_min: 30 },
        ];
        await publish(id, { ...def, lab, sessions: rows(true) });
        const saved = (await definitionOf(id, 'published')).def;
        const delivery = saved.sessions[3].visit;
        expect(saved.lab.works[0].order_after).toEqual([def.sessions[0].visit]);
        const needsLab = async () => (await db().selectFrom('appointment_types').select('needs_lab').where('clinic_id', '=', w.clinicId).where('code', '=', delivery).executeTakeFirstOrThrow()).needs_lab;
        expect(await needsLab()).toBe(1);
        expect((await pathOf(id)).graph.stages.map((s) => [s.kind, s.key])).toEqual([['appointment', def.sessions[0].visit], ['task', 'task_1'], ['appointment', delivery]]);
        expect((await serviceDetail(w.clinicId, id)).path_mode).toBe('generated');

        await publish(id, { ...saved, sessions: saved.sessions.map((s: Record<string, any>) => (s.lab ? { ...s, lab: { ...s.lab, wait: false } } : s)) });
        expect(await needsLab()).toBe(0);
        // The page removes a row with its order (as `labPlacedBySteps` does); an order still given the old way becomes a row again.
        const noRow = saved.sessions.filter((s: Record<string, any>) => !s.lab);
        await publish(id, { ...saved, lab: { ...lab, works: [{ ...lab.works[0], order_after: [] }] }, sessions: noRow });
        expect((await definitionOf(id, 'published')).def.lab.works[0].order_after).toEqual([]);
        await publish(id, { ...saved, lab: { ...lab, works: [{ ...lab.works[0], order_after: [def.sessions[0].visit] }] }, sessions: noRow });
        expect((await definitionOf(id, 'published')).def.sessions.filter((s: Record<string, any>) => s.lab)).toHaveLength(1);
    });

    it('leaves a path edited by hand alone until «ساختن مسیر از جلسه‌ها»', async () => {
        const id = await newSingle('inlay', 'اینله');
        const { graph, versionId } = await pathOf(id);
        const own = (await ownPathOf(db(), w.clinicId, id))!;
        const task = { key: 'call', label: 'تماس پیگیری', kind: 'task', role: 'reception', outcomes: [{ key: 'done', label: 'انجام شد', next: null, actions: [] }] };
        const custom = graphSchema.parse({ ...graph, stages: [{ ...graph.stages[0], outcomes: [{ ...graph.stages[0].outcomes[0], next: 'call' }] }, task] });
        await db().updateTable('process_versions').set({ graph: toJson(custom) }).where('id', '=', versionId).execute();
        expect((await serviceDetail(w.clinicId, id)).path_mode).toBe('custom');

        const { def } = await definitionOf(id, 'published');
        await publish(id, { ...def, sessions: [{ ...def.sessions[0], name: 'نصب اینله' }] });
        expect((await pathOf(id)).versionId).toBe(versionId);
        await publish(id, { ...(await definitionOf(id, 'published')).def, rebuild_path: true });
        const rebuilt = await pathOf(id);
        expect(rebuilt.versionId).not.toBe(versionId);
        expect(rebuilt.graph.stages.map((s) => s.label)).toEqual(['نصب اینله']);
        expect((await definitionOf(id, 'published')).def.rebuild_path).toBeUndefined();
        expect(own.id).toBe((await ownPathOf(db(), w.clinicId, id))!.id);
    });

    it('copies a treatment with visits of its own, its actions, sessions, lab works and advice', async () => {
        const source = await w.serviceId('crown');
        const { def } = await definitionOf(source, 'published');
        const lab = { enabled: true, works: [{ key: 'work_1', name: 'روکش', lab_id: null, price_id: null, steps: [], final_days: null, answers: {}, order_after: [def.sessions[0].visit] }] };
        await publish(source, { ...def, lab });
        const advice = await db().insertInto('treatment_advice').values({ clinic_id: w.clinicId, service_id: source, title: 'مراقبت', body: 'تا دو ساعت چیزی نخورید.', in_app: 1, sms: 0, position: 1 }).executeTakeFirstOrThrow();
        await db().insertInto('visit_advice').values({ clinic_id: w.clinicId, service_id: source, visit_code: def.sessions[1].visit, advice_id: Number(advice.insertId), sort: 1 }).execute();

        const copy = await createService(owner, { code: 'crown_copy', name: 'روکش زیرکونیا', category: 'restorative' }, await copyDefinitionFrom(w.clinicId, source));
        const made = (await definitionOf(copy, 'draft')).def;
        expect(made.shape).toBeUndefined();
        // The work's «سفارش بعد از» became a lab row under the visit it follows (decisions/0317).
        expect(made.sessions.map((s: { name: string }) => s.name)).toEqual(['تراش و قالب', 'روکش', 'تحویل روکش']);
        expect(made.sessions[1].lab).toEqual({ work: 'work_1', wait: false });
        const visitRows = made.sessions.filter((s: { lab?: unknown }) => !s.lab);
        for (const s of visitRows) expect((await typeOf(s.visit)).service_id).toBe(copy);
        expect(visitRows[1].repeat).toBe(2);
        expect(made.lab.works[0].order_after).toEqual([visitRows[0].visit]);
        expect(made.own_actions.map((a: { code: string }) => a.code)).toEqual(def.own_actions.map((a: { code: string }) => a.code));
        const links = await db().selectFrom('visit_advice').select('visit_code').where('service_id', '=', copy).execute();
        expect(links.map((l) => l.visit_code)).toEqual([visitRows[1].visit]);
        expect((await pathOf(copy)).graph.stages.map((s) => s.appointment_type)).toEqual(visitRows.map((s: { visit: string }) => s.visit));
    });

    it('offers the patient’s other active treatments’ actions at a general visit, recorded with that treatment’s version', async () => {
        const patient = await w.patient();
        const ortho = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const veneer = await startTreatment(owner, patient, { service_id: await w.serviceId('veneer'), clinician_id: w.clinicianStaffId, form: {} });
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        const day = localDate();
        const a = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, clinician_id: w.clinicianStaffId, appointment_type_id: await w.typeId('emergency'), day, starts_at: zonedInstant(day, 600), ends_at: zonedInstant(day, 620), status: 'confirmed', source: 'staff' })
            .executeTakeFirstOrThrow();
        await db().updateTable('visits').set({ appointment_id: Number(a.insertId) }).where('id', '=', visit).execute();
        const session = await openSession(owner, visit, veneer);

        const page = await (await w.as(w.owner)).get(`/sessions/${session}`).set('X-Inertia', 'true');
        const groups = page.body.props.action_groups as Array<{ treatment_id: number | null; name: string; actions: Array<{ code: string }> }>;
        const fromOrtho = groups.find((g) => g.treatment_id === ortho)!;
        expect(fromOrtho.actions.map((x) => x.code)).toContain('wire');
        expect(groups.some((g) => g.treatment_id === veneer)).toBe(false);

        await addActions(owner, session, { actions: [{ code: 'wire', details: { jaw: 'upper', material: 'niti', size: 'r016' }, from_treatment: ortho }] });
        const row = await db().selectFrom('clinical_actions').select('service_version_id').where('session_id', '=', session).executeTakeFirstOrThrow();
        expect(row.service_version_id).toBe((await definitionOf(await w.serviceId('ortho_fixed'), 'published')).id);
        expect((await sessionView(owner, session)).actions.map((x) => x.label)).toEqual(['تعویض وایر']);
        // A treatment that is not the patient's active one offers nothing.
        await expect(addActions(owner, session, { actions: [{ code: 'wire', details: {}, from_treatment: 999999 }] })).rejects.toMatchObject({ errors: { 'actions.0.code': expect.any(String) } });

        // At the treatment's own visit there are no groups.
        const alone = await w.patient(w.clinicId, 'سارا');
        const only = await startTreatment(owner, alone, { service_id: await w.serviceId('veneer'), clinician_id: w.clinicianStaffId, form: {} });
        const own = await openSession(owner, await startWalkIn(await w.user(w.reception), { patient_id: alone, kind: 'walk_in' }), only);
        const plain = await (await w.as(w.owner)).get(`/sessions/${own}`).set('X-Inertia', 'true');
        expect(plain.body.props.action_groups).toEqual([]);
    });
});
