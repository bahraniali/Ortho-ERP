import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { completeStage, instanceView } from '../src/domain/bpms/engine.js';
import { evaluate, type FactSnapshot } from '../src/domain/bpms/facts.js';
import { graphSchema, type Graph } from '../src/domain/bpms/graph.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { recordDocument } from '../src/domain/patients/documents.js';
import { reminderRows, saveReminder } from '../src/domain/reminders/registry.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { syncConditionTasks } from '../src/domain/services/conditionTasks.js';
import { conditionOf, effectiveConditions, pathConditions, prerequisiteOf, STARTER_DEFAULTS, type DefaultCondition } from '../src/domain/services/conditions.js';
import { ownPathOf } from '../src/domain/services/ownPath.js';
import { generatePath, isGeneratedPath, samePath, type Session } from '../src/domain/services/sessionShape.js';
import { createService, publishService, saveServiceDraft, serviceDetail, startTreatment, startingTreatment } from '../src/domain/services/store.js';
import { applyConditionsToPaths, clinicConditionDefaults, saveConditionDefaults } from '../src/domain/services/treatmentConditions.js';
import { transaction } from '../src/db/index.js';
import { nextWeekday, World } from './world.js';

const session = (visit: string, name: string, extra: Partial<Session> = {}): Session => ({ visit, name, repeat: 1, gap: null, open: null, defaults: {}, ...extra });

/** «شرط‌ها و خودکارها» (decisions/0297): the pure rules of the checklist and its compiled path. */
describe('treatment conditions: the checklist', () => {
    const list = [session('a', 'یک'), session('b', 'دو')];

    it('inherits the clinic defaults that fit the sessions, lets a treatment switch one off and add its own before a session', () => {
        const single = effectiveConditions(STARTER_DEFAULTS, { sessions: [session('a', 'یک')] });
        expect(single.map((c) => c.key)).toEqual(['guardian_consent']);
        const multi = effectiveConditions(STARTER_DEFAULTS, { sessions: list, conditions: { off: ['guardian_consent'], add: [{ kind: 'document', doc: 'opg', before: 'b' }, { kind: 'advance', before: 'gone' }] } });
        expect(multi.map((c) => [c.key, c.before, c.inherited, c.off])).toEqual([
            ['guardian_consent', 'start', true, true],
            ['contract', 'start', true, false],
            ['document:opg', 'b', false, false],
            // A session the treatment no longer has: the condition falls back to the start.
            ['advance', 'start', false, false],
        ]);
        expect(pathConditions(multi).map((c) => c.before)).toEqual(['start', 'b', 'start']);
    });

    it('compiles into the generated path, which still reads as generated, and reads a hand-made gate by what it tests', () => {
        const conditions = pathConditions(effectiveConditions(STARTER_DEFAULTS, { sessions: list }));
        const g = generatePath(list, conditions);
        expect(g.stages[0].prerequisites.map((p) => p.label)).toEqual(['رضایت ولی (بیمار زیر ۱۸ سال)', 'قرارداد امضاشده']);
        expect(g.stages[1].prerequisites).toEqual([]);
        expect(isGeneratedPath(g, list)).toBe(true);
        expect(samePath(g, generatePath(list))).toBe(false);
        // A gate typed in the builder is «مسیر سفارشی», even when it tests a condition's fact.
        const typed: Graph = { ...g, stages: g.stages.map((s, i) => (i === 1 ? { ...s, prerequisites: [{ ...prerequisiteOf({ kind: 'contract' }), label: 'قرارداد امضاشده در پرونده' }] } : s)) };
        expect(isGeneratedPath(typed, list)).toBe(false);
        expect(conditionOf(typed.stages[1].prerequisites[0])).toEqual({ kind: 'contract' });
        expect(conditionOf({ when: { fact: 'clinical:hygiene', op: 'neq', value: 'poor' }, mode: 'block' })).toBeNull();
    });

    it('asks a guardian only for a patient under 18; an unknown age is not stopped', () => {
        const facts = (birthDate: string | null, signed: boolean): FactSnapshot => ({ documents: new Set(), form: {}, history: [], iteration: 1, birthDate, today: '2026-11-09', consent: { 'consent:guardian': signed } });
        const guardian = prerequisiteOf({ kind: 'guardian_consent' }).when;
        expect(evaluate(guardian, facts('2011-01-01', false))).toBe(false);
        expect(evaluate(guardian, facts('2011-01-01', true))).toBe(true);
        expect(evaluate(guardian, facts('1990-01-01', false))).toBe(true);
        expect(evaluate(guardian, facts(null, false))).toBe(true);
    });
});

/** Against the database: publish, booking, tasks, the contract stage and the clinic's defaults. */
describe('treatment conditions in the clinic', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    let service: number;

    const pathOf = async (serviceId: number): Promise<{ graph: Graph; versionId: number }> => {
        const own = (await ownPathOf(db(), w.clinicId, serviceId))!;
        const v = await db().selectFrom('process_versions').select('graph').where('id', '=', own.current_version_id!).executeTakeFirstOrThrow();
        return { graph: graphSchema.parse(readJson(v.graph, null)), versionId: own.current_version_id! };
    };
    const adult = async () => {
        const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'آرش', last_name: 'بزرگسال', mobile: '09350000001', birth_date: '1990-01-01' }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const conditionTasks = (patient: number) => db().selectFrom('tasks').select(['title', 'assignee_role', 'status', 'source_ref']).where('patient_id', '=', patient).where('source_ref', 'like', 'data:condition:%').orderBy('id').execute();

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        // A crown in two sessions, made from scratch: its path follows its sessions.
        service = await createService(owner, { code: 'crown', name: 'روکش', category: 'prostho' }, await startingTreatment(w.clinicId, 'روکش', null));
        const draft = await db().selectFrom('service_versions').select('definition').where('service_id', '=', service).where('status', '=', 'draft').executeTakeFirstOrThrow();
        const def = readJson<Record<string, any>>(draft.definition, {});
        const sessions = [...def.sessions, { visit: 'new_2', name: 'تحویل روکش', repeat: 1, gap: { min_days: 7, max_days: 21 }, open: null, defaults: {}, duration_min: 30 }];
        expect(await saveServiceDraft(owner, service, { ...def, sessions, pricing: { ...def.pricing, base: 1_000_000 }, conditions: { off: [], add: [{ kind: 'document', doc: 'periapical', before: 'start' }] } })).toEqual({});
        await publishService(owner, service);
    });

    it('publishes the defaults and the treatment’s own conditions into its path, shown on its page', async () => {
        const { graph } = await pathOf(service);
        expect(graph.stages[0].prerequisites.map((p) => p.label)).toEqual(['رضایت ولی (بیمار زیر ۱۸ سال)', 'قرارداد امضاشده', 'مدرک: پری‌اپیکال یا بایت‌وینگ']);
        const detail = await serviceDetail(w.clinicId, service);
        expect(detail.path_mode).toBe('generated');
        expect(detail.conditions.defaults.map((d) => d.key)).toEqual(['guardian_consent', 'contract']);
        // A hand-made path shows its own gates instead.
        const fixed = await serviceDetail(w.clinicId, await w.serviceId('ortho_fixed'));
        expect(fixed.path_mode).toBe('custom');
        expect(fixed.conditions.gates.map((g) => g.key)).toEqual(expect.arrayContaining(['treatment_plan', 'contract', 'guardian_consent']));
    });

    it('blocks booking the first session with the reason, makes one task per unmet condition and closes each when met', async () => {
        const patient = await adult();
        const treatment = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId });
        const stage = await w.openStage(patient);
        const type = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', w.clinicId).where('service_id', '=', service).orderBy('sort').executeTakeFirstOrThrow();
        const day = nextWeekday(0, 7);
        await expect(bookAppointment(reception, { patient_id: patient, appointment_type_id: type.id, day, start: '09:00', stage_instance_id: stage.id })).rejects.toMatchObject({ errors: { stage_instance_id: expect.stringContaining('قرارداد امضاشده') } });
        expect((await conditionTasks(patient)).map((t) => [t.title, t.assignee_role, t.status])).toEqual([
            ['قرارداد صادر و امضا شود', 'reception', 'open'],
            ['مدرک «پری‌اپیکال یا بایت‌وینگ» گرفته شود', 'reception', 'open'],
        ]);
        // The stage card offers to issue the contract.
        const view = await instanceView(owner, (await db().selectFrom('process_instances').select('id').where('treatment_id', '=', treatment).executeTakeFirstOrThrow()).id);
        expect(view.open[0].issue).toEqual(['treatment_contract']);

        await recordDocument(reception, patient, { kind: 'periapical' });
        expect((await conditionTasks(patient)).map((t) => t.status)).toEqual(['open', 'done']);
        await recordDocument(reception, patient, { kind: 'contract' });
        expect((await conditionTasks(patient)).map((t) => t.status)).toEqual(['done', 'done']);
        await bookAppointment(reception, { patient_id: patient, appointment_type_id: type.id, day, start: '09:00', stage_instance_id: stage.id });
        // Made once: a sync after the task closed does not bring it back.
        await syncConditionTasks(w.clinicId, patient);
        expect(await conditionTasks(patient)).toHaveLength(2);
    });

    it('asks the guardian’s consent for a patient under 18 until a guardian consent is on file', async () => {
        const minor = await w.patient();
        await startTreatment(owner, minor, { service_id: service, clinician_id: w.clinicianStaffId });
        expect((await conditionTasks(minor)).map((t) => t.title)).toContain('رضایت ولی گرفته شود');
        await recordDocument(reception, minor, { kind: 'guardian_consent' });
        expect((await conditionTasks(minor)).find((t) => t.title === 'رضایت ولی گرفته شود')?.status).toBe('done');
    });

    it('closes the contract stage by itself once the plan and the contract are signed, and the bonding waits for booking', async () => {
        const patient = await adult();
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        expect((await w.openStage(patient)).stage_key).toBe('contract');
        await recordDocument(reception, patient, { kind: 'treatment_plan' });
        expect((await w.openStage(patient)).stage_key).toBe('contract');
        await recordDocument(reception, patient, { kind: 'contract' });
        const next = await w.openStage(patient);
        expect(next.stage_key).toBe('bonding');
        const done = await db().selectFrom('stage_instances').select(['outcome_key', 'completed_by']).where('stage_key', '=', 'contract').where('status', '=', 'done').orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(done).toEqual({ outcome_key: 'done', completed_by: reception.id });
        // A stage with a choice to make is never closed for the person.
        await expect(completeStage(owner, next.id, 'done')).rejects.toThrow();
    });

    it('applies new defaults as a new path version; a running treatment keeps the version it started on', async () => {
        const patient = await adult();
        const treatment = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId });
        const before = await pathOf(service);
        const items: DefaultCondition[] = (await clinicConditionDefaults(w.clinicId)).map((d) => (d.kind === 'contract' ? { ...d, on: false } : d.kind === 'advance' ? { ...d, on: true } : d));
        expect(await saveConditionDefaults(owner, { items })).toBe(1);
        const after = await pathOf(service);
        expect(after.versionId).not.toBe(before.versionId);
        expect(after.graph.stages[0].prerequisites.map((p) => p.label)).toEqual(['رضایت ولی (بیمار زیر ۱۸ سال)', 'پیش‌پرداخت (قسط اول) پرداخت شده', 'مدرک: پری‌اپیکال یا بایت‌وینگ']);
        const running = await db().selectFrom('process_instances').select('process_version_id').where('treatment_id', '=', treatment).executeTakeFirstOrThrow();
        expect(running.process_version_id).toBe(before.versionId);
        // The hand-made orthodontic path is left alone, and applying again changes nothing.
        expect(await transaction((tx) => applyConditionsToPaths(tx, w.clinicId, null))).toBe(0);
        const audit = await db().selectFrom('audit_logs').select('action').where('action', '=', 'treatment_conditions.updated').execute();
        expect(audit).toHaveLength(1);
    });

    it('lists each kind’s task on «یادآورها و کارهای خودکار» and saves its switch and role there', async () => {
        const rows = (await reminderRows(owner)).filter((r) => r.key.startsWith('condition:'));
        expect(rows.find((r) => r.key === 'condition:medical_review')).toMatchObject({ role: 'clinician', enabled: true, edit: { route: 'settings.treatment_conditions' } });
        await saveReminder(owner, { key: 'condition:contract', enabled: false, role: 'finance' });
        expect((await reminderRows(owner)).find((r) => r.key === 'condition:contract')).toMatchObject({ enabled: false, role: 'finance' });
    });
});
