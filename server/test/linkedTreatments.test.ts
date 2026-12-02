import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { completeStage, instanceView, versionGraph } from '../src/domain/bpms/engine.js';
import { graphSchema, isHumanStage, type Graph } from '../src/domain/bpms/graph.js';
import { addStep, removeStep, upcomingStages } from '../src/domain/bpms/personalPath.js';
import { processDetail } from '../src/domain/bpms/store.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { generatePath, isGeneratedPath, sessionsFromGraph, sessionsSchema, type Session } from '../src/domain/services/sessionShape.js';
import { createService, publishService, saveServiceDraft, startTreatment, startingTreatment, stopTreatment } from '../src/domain/services/store.js';
import { changePath, pathView, suggestPathChange } from '../src/domain/treatments/pathChange.js';
import { gather } from '../src/domain/patients/generated.js';
import { startLinkedTreatment } from '../src/domain/treatments/linked.js';
import { possibleCompanions } from '../src/domain/treatments/planDocument.js';
import { transaction } from '../src/db/index.js';
import { World } from './world.js';

/** «درمان همراه» and «تغییر مسیر این بیمار» (decisions/0312). */
const visit = (code: string, name: string, extra: Partial<Session> = {}): Session => ({ visit: code, name, repeat: 1, gap: null, open: null, defaults: {}, ...extra });
const linked = (code: string, name: string, service: string, wait: boolean, included = false): Session => ({ ...visit(code, name), link: { service, wait, included } });

describe('companion sessions in a session list (pure)', () => {
    const list = [linked('link_1', 'فتوگرافی اول', 'photo', true), visit('bonding', 'بندینگ'), visit('adjust', 'ویزیت ماهانه', { repeat: 'until_end' }), linked('link_2', 'فتوگرافی پایان', 'photo', false)];
    const gate = { label: 'قرارداد', when: { fact: 'document:contract', op: 'exists' as const }, mode: 'block' as const, override: 'document' as const };

    it('makes a companion stage that books no visit, and guards the first visit with the start conditions', () => {
        const g = generatePath(list, [{ before: 'start', prerequisite: gate }]);
        expect(g.start).toBe('link_1');
        expect(g.stages[0]).toMatchObject({ kind: 'linked', linked: { service: 'photo', wait: true, included: false }, outcomes: [{ next: 'bonding' }] });
        expect(g.stages[0].appointment_type).toBeUndefined();
        expect(g.stages[0].prerequisites).toEqual([]);
        expect(g.stages[1].prerequisites).toEqual([gate]);
        expect(g.stages[3]).toMatchObject({ kind: 'linked', outcomes: [{ next: null }] });
    });

    it('reads a generated path back as the same list, so it stays «generated»', () => {
        const g = generatePath(list);
        expect(sessionsFromGraph(g).map((s) => [s.visit, s.link?.service ?? null])).toEqual([['link_1', 'photo'], ['bonding', null], ['adjust', null], ['link_2', 'photo']]);
        expect(isGeneratedPath(g, list)).toBe(true);
    });

    it('asks the doctor at a companion marked «اگر پزشک گفت», and reads it back the same (decisions/0319)', () => {
        const maybe: Session = { ...visit('link_3', 'جرم‌گیری'), link: { service: 'scaling', wait: false, included: false, maybe: true } };
        const withMaybe = [visit('bonding', 'بندینگ'), maybe, visit('debond', 'دیباند')];
        const g = generatePath(withMaybe);
        expect(g.stages[1]).toMatchObject({ kind: 'linked', role: 'clinician', outcomes: [{ key: 'start', next: 'debond' }, { key: 'skip', next: 'debond' }] });
        expect(isHumanStage(g.stages[1])).toBe(true);
        expect(isHumanStage(generatePath(list).stages[0])).toBe(false);
        expect(sessionsFromGraph(g)[1].link).toEqual(maybe.link);
        expect(isGeneratedPath(g, withMaybe)).toBe(true);
    });

    it('refuses a companion without a link key, repeated, or a list of companions only', () => {
        expect(sessionsSchema.safeParse([{ ...linked('photo', 'x', 'photo', true) }, visit('a', 'a')]).success).toBe(false);
        expect(sessionsSchema.safeParse([{ ...linked('link_1', 'x', 'photo', true), repeat: 2 }, visit('a', 'a')]).success).toBe(false);
        expect(sessionsSchema.safeParse([linked('link_1', 'x', 'photo', true)]).success).toBe(false);
        expect(sessionsSchema.safeParse(list).success).toBe(true);
    });
});

describe('a patient\'s own path edits (pure)', () => {
    const g: Graph = generatePath([visit('bonding', 'بندینگ'), visit('adjust', 'ویزیت ماهانه', { repeat: 'until_end' }), visit('debond', 'دیباند')]);
    const scaling = { kind: 'linked' as const, label: 'جرم‌گیری', link: { service: 'scaling', wait: true, included: false } };

    it('lists what is ahead of the open stage once, loops left out', () => {
        expect(upcomingStages(g, ['adjust']).map((s) => s.key)).toEqual(['debond']);
        expect(upcomingStages(g, ['bonding']).map((s) => s.key)).toEqual(['adjust', 'debond']);
    });

    it('adds a step before an upcoming stage without repeating it on the loop', () => {
        const { graph, key } = addStep(g, scaling, { at: 'before', stage: 'adjust' }, ['bonding']);
        const adjust = graph.stages.find((s) => s.key === 'adjust')!;
        expect(graph.stages.find((s) => s.key === 'bonding')!.outcomes[0].next).toBe(key);
        expect(adjust.outcomes.find((o) => o.key === 'again')!.next).toBe('adjust');
        expect(graph.stages.find((s) => s.key === key)).toMatchObject({ kind: 'linked', outcomes: [{ next: 'adjust' }] });
    });

    it('adds a step at the end, and one now that ends on its own', () => {
        const end = addStep(g, { kind: 'visit', label: 'کنترل', visit: 'check' }, { at: 'end' }, ['adjust']);
        expect(end.graph.stages.find((s) => s.key === 'debond')!.outcomes[0].next).toBe(end.key);
        const now = addStep(g, { kind: 'visit', label: 'کنترل', visit: 'check' }, { at: 'now' }, ['adjust']);
        expect(now.graph.stages.find((s) => s.key === now.key)).toMatchObject({ kind: 'appointment', appointment_type: 'check', outcomes: [{ next: null }] });
        expect(() => addStep(g, scaling, { at: 'before', stage: 'adjust' }, ['adjust'])).toThrow(/باز است/);
    });

    it('removes a stage ahead by joining its way in to its way on, never an open one', () => {
        const without = removeStep(g, 'debond', ['adjust']);
        expect(without.stages.map((s) => s.key)).toEqual(['bonding', 'adjust']);
        expect(without.stages[1].outcomes.find((o) => o.key === 'done')!.next).toBeNull();
        const skipLoop = removeStep(g, 'adjust', ['bonding']);
        expect(skipLoop.stages[0].outcomes[0].next).toBe('debond');
        expect(() => removeStep(g, 'adjust', ['adjust'])).toThrow(/باز است/);
    });
});

describe('companion treatments and path changes (database)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    let parentService: number;
    const SCALING = 10_000_000;

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        await addGeneralSet(owner);
        // Scaling has a price of its own: the companion is charged at it.
        const scaling = await w.serviceId('scaling');
        const v = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', scaling).where('status', '=', 'draft').executeTakeFirstOrThrow();
        const d = readJson<{ pricing: { base: number; levels: Array<{ amount: number; unit?: string }> } }>(v.definition, null as never);
        d.pricing.base = SCALING;
        d.pricing.levels = d.pricing.levels.map((l) => ({ ...l, amount: SCALING, unit: 'treatment' }));
        await db().updateTable('service_versions').set({ definition: toJson(d) }).where('id', '=', v.id).execute();
        await publishService(owner, scaling);
        // A treatment whose list starts and ends with a scaling: the first waited for, the last free and alongside.
        parentService = await createService(owner, { name: 'درمان با همراه', category: 'restorative' }, await startingTreatment(w.clinicId, 'درمان با همراه', null));
        const draft = await db().selectFrom('service_versions').select('definition').where('service_id', '=', parentService).where('status', '=', 'draft').executeTakeFirstOrThrow();
        const def = readJson<Record<string, any>>(draft.definition, {});
        const own = def.sessions[0];
        const sessions = [linked('link_1', 'جرم‌گیری پیش از درمان', 'scaling', true), { ...own, name: 'ویزیت', repeat: 'until_end' }, linked('link_2', 'جرم‌گیری پایانی', 'scaling', false, true)];
        expect(await saveServiceDraft(owner, parentService, { ...def, sessions, pricing: { ...def.pricing, base: 50_000_000 } })).toEqual({});
        await publishService(owner, parentService);
    });

    const start = async () => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', patient).execute();
        const treatment = await startTreatment(owner, patient, { service_id: parentService, clinician_id: w.clinicianStaffId });
        const inst = await db().selectFrom('process_instances').select(['id', 'process_version_id']).where('treatment_id', '=', treatment).executeTakeFirstOrThrow();
        return { patient, treatment, inst };
    };
    const companionsOf = (treatment: number) => db().selectFrom('patient_treatments').select(['id', 'status', 'holds_parent', 'parent_stage_instance_id']).where('parent_treatment_id', '=', treatment).orderBy('id').execute();
    const openOf = (instanceId: number) => db().selectFrom('stage_instances').select(['id', 'stage_key']).where('instance_id', '=', instanceId).where('status', '=', 'active').execute();
    /** Finish a treatment's path by its outcomes that lead to the end (a loop's way on). */
    const finish = async (treatmentId: number) => {
        const inst = await db().selectFrom('process_instances').select(['id', 'process_version_id']).where('treatment_id', '=', treatmentId).executeTakeFirstOrThrow();
        for (let i = 0; i < 5; i++) {
            const open = await openOf(inst.id);
            if (!open.length) return;
            const g = await versionGraph((await db().selectFrom('process_instances').select('process_version_id').where('id', '=', inst.id).executeTakeFirstOrThrow()).process_version_id);
            const stage = g.stages.find((s) => s.key === open[0].stage_key)!;
            await completeStage(owner, open[0].id, stage.outcomes.find((o) => o.next !== stage.key)!.key, { reason: 'آزمون' });
        }
    };

    it('starts the first companion as its own priced treatment, and the parent\'s visit waits for it', async () => {
        const { treatment, inst } = await start();
        const [companion] = await companionsOf(treatment);
        expect(companion).toMatchObject({ status: 'active', holds_parent: 1 });
        expect(companion.parent_stage_instance_id).not.toBeNull();
        const plan = await db().selectFrom('payment_plans').select('total').where('treatment_id', '=', companion.id).executeTakeFirstOrThrow();
        expect(Number(plan.total)).toBe(SCALING);
        const view = await instanceView(owner, inst.id);
        expect(view.open).toHaveLength(1);
        expect(view.open[0].plan_wait).toBe(true);
        expect(view.open[0].wait_label).toBe('منتظر جرم‌گیری');
        expect(view.open[0].prerequisites.map((p) => p.label).join()).toMatch(/منتظر/);

        await finish(companion.id);
        expect((await db().selectFrom('patient_treatments').select('status').where('id', '=', companion.id).executeTakeFirstOrThrow()).status).toBe('completed');
        const after = await instanceView(owner, inst.id);
        expect(after.open[0].plan_wait).toBe(false);
        const task = await db().selectFrom('tasks').select('title').where('open_ref', '=', `stage:${after.open[0].id}:book`).executeTakeFirst();
        expect(task?.title).toMatch(/ادامهٔ/);
    });

    it('starts the last companion free, beside the parent, in no contract part, and the parent ends', async () => {
        const { treatment, inst } = await start();
        const [first] = await companionsOf(treatment);
        await stopTreatment(owner, first.id, 'بیمار جای دیگر انجام داد');
        expect((await instanceView(owner, inst.id)).open[0].plan_wait).toBe(false);
        await finish(treatment);
        const companions = await companionsOf(treatment);
        expect(companions).toHaveLength(2);
        expect(companions[1]).toMatchObject({ status: 'active', holds_parent: 0 });
        expect(await db().selectFrom('payment_plans').select('id').where('treatment_id', '=', companions[1].id).executeTakeFirst()).toBeUndefined();
        const row = await db().selectFrom('treatment_plan_rows').select(['contract_part', 'amount']).where('treatment_id', '=', companions[1].id).executeTakeFirstOrThrow();
        expect(row.contract_part).toBeNull();
        expect(Number(row.amount)).toBe(0);
        expect((await db().selectFrom('patient_treatments').select('status').where('id', '=', treatment).executeTakeFirstOrThrow()).status).toBe('completed');
    });

    it('lets only a doctor or the manager change a patient\'s path; others suggest to the doctor', async () => {
        const { treatment } = await start();
        await expect(changePath(reception, treatment, { action: 'remove', stage: 'link_2', reason: 'لازم نیست' })).rejects.toMatchObject({ status: 403 });
        await suggestPathChange(reception, treatment, { note: 'بیمار جرم‌گیری پایانی نمی‌خواهد' });
        const task = await db().selectFrom('tasks').select(['assignee_staff_id', 'title']).where('title', 'like', 'پیشنهاد تغییر مسیر%').orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(task.assignee_staff_id).toBe(w.clinicianStaffId);
    });

    it('adds, removes and passes steps for this patient only, on a version of their own', async () => {
        const { treatment, inst } = await start();
        const view = await pathView(owner, treatment);
        expect(view.can_change).toBe(true);
        expect(view.upcoming.map((s) => s.key)).toEqual(['link_2']);
        const check = view.visits[0];

        await changePath(owner, treatment, { action: 'add', kind: 'visit', visit: check.code, at: 'end', reason: 'کنترل پس از درمان' });
        await changePath(owner, treatment, { action: 'remove', stage: 'link_2', reason: 'بیمار نمی‌خواهد' });
        const after = await pathView(owner, treatment);
        expect(after.personal).toBe(true);
        expect(after.upcoming).toHaveLength(1);
        expect(after.upcoming[0].kind).toBe('appointment');
        const version = await db().selectFrom('process_instances as i').innerJoin('process_versions as v', 'v.id', 'i.process_version_id').select(['v.status', 'v.version_no', 'v.process_id']).where('i.id', '=', inst.id).executeTakeFirstOrThrow();
        expect(version.status).toBe('personal');
        expect(version.version_no).toBeLessThan(0);
        expect((await processDetail(w.clinicId, version.process_id)).versions.some((v) => v.status === 'personal')).toBe(false);

        // A scaling now, waited for: a second companion holds the visit.
        await changePath(owner, treatment, { action: 'add', kind: 'linked', service: 'scaling', wait: true, at: 'now', reason: 'جرم زیاد' });
        expect((await companionsOf(treatment)).filter((c) => c.holds_parent)).toHaveLength(2);

        // Passing the open visit (with a reason) moves on to the added check.
        const open = (await pathView(owner, treatment)).open[0];
        expect(open.can_skip).toBe(true);
        await changePath(owner, treatment, { action: 'skip', stage_instance_id: open.id, reason: 'جلسه لازم نشد' });
        const now = await openOf(inst.id);
        expect(now[0].stage_key).toBe(after.upcoming[0].key);
        const audits = await db().selectFrom('audit_logs').select('data').where('action', '=', 'treatment.path_changed').where('subject_id', '=', treatment).execute();
        expect(audits).toHaveLength(4);

        // Another patient's same treatment keeps the treatment's own path.
        const other = await start();
        expect((await pathView(owner, other.treatment)).personal).toBe(false);
    });

    it('refuses a companion that is the treatment itself, and a visit the path may not book', async () => {
        const { treatment } = await start();
        const code = (await db().selectFrom('services').select('code').where('id', '=', parentService).executeTakeFirstOrThrow()).code;
        await expect(changePath(owner, treatment, { action: 'add', kind: 'linked', service: code, at: 'now', reason: 'x' })).rejects.toMatchObject({ errors: { service: expect.any(String) } });
        await expect(changePath(owner, treatment, { action: 'add', kind: 'visit', visit: 'bonding', at: 'end', reason: 'x' })).rejects.toMatchObject({ errors: { visit: expect.any(String) } });
    });

    it('keeps the generated path of a treatment with companions «generated» at its next publish', async () => {
        const own = await db().selectFrom('process_definitions').select('current_version_id').where('service_id', '=', parentService).executeTakeFirstOrThrow();
        const g = graphSchema.parse(readJson((await db().selectFrom('process_versions').select('graph').where('id', '=', own.current_version_id!).executeTakeFirstOrThrow()).graph, null));
        expect(g.stages.filter((s) => s.kind === 'linked').map((s) => s.linked?.service)).toEqual(['scaling', 'scaling']);
        expect(isGeneratedPath(g, sessionsFromGraph(g))).toBe(true);
    });

    it('prints a companion «اگر پزشک گفت» «احتمالی» and charges it only when the doctor starts it (decisions/0319)', async () => {
        const maybeService = await createService(owner, { name: 'درمان با همراه احتمالی', category: 'restorative' }, await startingTreatment(w.clinicId, 'درمان با همراه احتمالی', null));
        const draft = await db().selectFrom('service_versions').select('definition').where('service_id', '=', maybeService).where('status', '=', 'draft').executeTakeFirstOrThrow();
        const def = readJson<Record<string, any>>(draft.definition, {});
        const own = def.sessions[0];
        const sessions = [{ ...own, name: 'ویزیت' }, { ...linked('link_1', 'جرم‌گیری', 'scaling', false), link: { service: 'scaling', wait: false, included: false, maybe: true } }];
        expect(await saveServiceDraft(owner, maybeService, { ...def, sessions, pricing: { ...def.pricing, base: 20_000_000 } })).toEqual({});
        await publishService(owner, maybeService);
        const twice = async () => {
            const patient = await w.patient();
            const treatment = await startTreatment(owner, patient, { service_id: maybeService, clinician_id: w.clinicianStaffId });
            const inst = await db().selectFrom('process_instances').select('id').where('treatment_id', '=', treatment).executeTakeFirstOrThrow();
            const [visitStage] = await openOf(inst.id);
            await completeStage(owner, visitStage.id, 'done', { reason: 'آزمون' });
            const [ask] = await openOf(inst.id);
            return { patient, treatment, inst, ask };
        };

        const a = await twice();
        expect(a.ask.stage_key).toBe('link_1');
        expect(await companionsOf(a.treatment)).toEqual([]);
        expect((await db().selectFrom('tasks').select('title').where('open_ref', '=', `stage:${a.ask.id}`).executeTakeFirstOrThrow()).title).toBe('جرم‌گیری لازم است؟');
        const contract = await gather(owner, a.patient, { template: 'treatment_contract', source_id: a.treatment });
        expect(contract.content.rows).toContainEqual(['احتمالی: جرم‌گیری', expect.stringMatching(/اگر پزشک لازم بداند/)]);
        expect(contract.content.terms?.join()).toMatch(/احتمالی/);
        const plan = await gather(owner, a.patient, { template: 'treatment_plan', source_id: a.treatment });
        expect(plan.content.rows).toContainEqual(['احتمالی: جرم‌گیری', 'اگر پزشک لازم بداند']);
        expect(await possibleCompanions(db(), w.clinicId, [a.treatment])).toEqual([{ service: 'جرم‌گیری', amount: SCALING }]);
        await completeStage(owner, a.ask.id, 'skip');
        expect(await companionsOf(a.treatment)).toEqual([]);

        const b = await twice();
        await completeStage(owner, b.ask.id, 'start');
        const [companion] = await companionsOf(b.treatment);
        expect(companion).toMatchObject({ status: 'active', holds_parent: 0 });
        expect(Number((await db().selectFrom('payment_plans').select('total').where('treatment_id', '=', companion.id).executeTakeFirstOrThrow()).total)).toBe(SCALING);
        // Answered either way, it is no longer «احتمالی».
        expect(await possibleCompanions(db(), w.clinicId, [b.treatment])).toEqual([]);
        expect(await possibleCompanions(db(), w.clinicId, [a.treatment])).toEqual([]);
    });

    it('nests companions two levels deep, never three, and never back to a treatment above (decisions/0319)', async () => {
        const top = await start();
        const [level1] = await companionsOf(top.treatment);
        const parentCode = (await db().selectFrom('services').select('code').where('id', '=', parentService).executeTakeFirstOrThrow()).code;
        const others = await db().selectFrom('services').select('code').where('clinic_id', '=', w.clinicId).where('is_active', '=', 1).where('current_version_id', 'is not', null).where('code', 'not in', ['scaling', parentCode]).orderBy('id').execute();
        const at = (parent: number, service: string) => transaction((tx) => startLinkedTreatment(tx, { clinicId: w.clinicId, patientId: top.patient, parentTreatmentId: parent, stageInstanceId: null, actor: null }, { service, wait: false, included: true }));
        expect(await at(level1.id, parentCode)).toBeNull();
        const level2 = await at(level1.id, others[0].code);
        expect(level2).not.toBeNull();
        expect(await at(level2!, others[1].code)).toBeNull();
    });
});
