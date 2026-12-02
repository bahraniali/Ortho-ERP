import { describe, expect, it } from 'vitest';
import { graphSchema } from '../src/domain/bpms/graph.js';
import { STARTING_CATALOGUE } from '../src/domain/clinical/catalogue.js';
import { GENERAL_PROCESSES } from '../src/domain/services/generalSet.js';
import { READY_OPEN_ACTIONS } from '../src/domain/services/ownActions.js';
import { READY_TEMPLATES } from '../src/domain/services/readyTemplates.js';
import { generatePath, isGeneratedPath, isOneVisit, labPlacedBySteps, pathSessions, openByVisit, samePath, sessionsFromGraph, sessionsSchema, upgradeToSessions, UNTIL_END, visitsAfterLab, withLabRows, type Session } from '../src/domain/services/sessionShape.js';
import { STARTER_PROCESSES, starterGraph } from '../src/domain/system/starter.js';

const session = (visit: string, name: string, more: Partial<Session> = {}): Session => ({ visit, name, repeat: 1, gap: null, open: null, defaults: {}, ...more });
const starter = (code: string) => starterGraph(STARTER_PROCESSES.find((p) => p.code === code)!);
const ready = (code: string) => {
    const p = GENERAL_PROCESSES.find((x) => x.code === code)!;
    return graphSchema.parse({ start: p.start, stages: p.stages });
};

/** «جلسه‌های درمان» (decisions/0296, 0315): the session list and the path generated from it. */
describe('treatment sessions', () => {
    it('generates one appointment stage per session, looping a periodic one, the gap as its window', () => {
        const g = generatePath([session('bonding', 'نصب براکت'), session('adjustment', 'ماهانه', { repeat: 18, gap: { min_days: 28, max_days: 42 } }), session('debond', 'برداشتن', { repeat: UNTIL_END })]);
        expect(g.start).toBe('bonding');
        expect(g.stages.map((s) => [s.key, s.kind, s.appointment_type])).toEqual([['bonding', 'appointment', 'bonding'], ['adjustment', 'appointment', 'adjustment'], ['debond', 'appointment', 'debond']]);
        expect(g.stages[0].outcomes).toEqual([expect.objectContaining({ key: 'done', next: 'adjustment' })]);
        expect(g.stages[1].interval).toEqual({ min_days: 28, max_days: 42 });
        // ×18: «جلسهٔ دیگر» is offered through the 17th round only; the way on always.
        expect(g.stages[1].outcomes[0]).toMatchObject({ key: 'again', next: 'adjustment', when: { fact: 'iteration', op: 'lte', value: 17 } });
        expect(g.stages[1].outcomes[1]).toMatchObject({ key: 'done', next: 'debond' });
        expect(g.stages[2].outcomes[0].when).toBeUndefined();
        expect(g.stages[2].outcomes[1]).toMatchObject({ next: null, label: 'پایان درمان' });
    });

    it('leaves room for Phase 3 conditions as prerequisites, «start» on the first session', () => {
        const opg = { label: 'OPG', when: { fact: 'document:opg', op: 'exists' as const }, mode: 'block' as const, override: 'document' as const };
        const g = generatePath([session('a', 'یک'), session('b', 'دو')], [{ before: 'start', prerequisite: opg }, { before: 'b', prerequisite: { ...opg, label: 'دوباره' } }]);
        expect(g.stages[0].prerequisites.map((p) => p.label)).toEqual(['OPG']);
        expect(g.stages[1].prerequisites.map((p) => p.label)).toEqual(['دوباره']);
    });

    it('reads a generated path back to the same list, and knows a hand-made one', () => {
        const list = [session('a', 'یک', { stage: { patient_text: 'مراقب باشید' } }), session('b', 'دو', { repeat: 6, gap: { min_days: 7, max_days: 14 } })];
        const g = generatePath(list);
        expect(sessionsFromGraph(g)).toEqual(list);
        expect(isGeneratedPath(g, list)).toBe(true);
        expect(isGeneratedPath({ ...g, stages: g.stages.map((s) => ({ ...s, pos: { x: 1, y: 2 } })) }, list)).toBe(true);
        expect(isGeneratedPath(g, [list[0]])).toBe(false);
        const edited = { ...g, stages: [...g.stages.slice(0, 1).map((s) => ({ ...s, on_enter: [{ type: 'create_lead' as const, note: '' }] })), g.stages[1]] };
        expect(isGeneratedPath(edited, list)).toBe(false);
        expect(samePath(g, edited)).toBe(false);
    });

    it('reads a fresh path of decisions/0287 (one stage keyed «visit») as generated', () => {
        const fresh = graphSchema.parse({ start: 'visit', stages: [{ key: 'visit', label: 'بلیچینگ', kind: 'appointment', role: 'clinician', appointment_type: 'bleaching', outcomes: [{ key: 'done', label: 'انجام شد', next: null }] }] });
        const sessions = sessionsFromGraph(fresh);
        expect(sessions).toEqual([session('bleaching', 'بلیچینگ')]);
        expect(isGeneratedPath(fresh, sessions)).toBe(true);
        expect(samePath(fresh, generatePath(sessions))).toBe(true);
    });

    it('reads the orthodontic starter as sessions and keeps its path custom (contract, prerequisites, recall)', () => {
        const g = starter('ortho_fixed');
        const sessions = sessionsFromGraph(g);
        // Its contract stage is staff work the path waits for (decisions/0317).
        expect(sessions.map((s) => [s.visit, s.repeat])).toEqual([['task_contract', 1], ['bonding', 1], ['adjustment', UNTIL_END], ['debond', 1], ['retainer', 1], ['retention_check', UNTIL_END]]);
        expect(sessions[0].task).toMatchObject({ wait: true });
        expect(sessions[2].gap).toEqual({ min_days: 28, max_days: 42 });
        expect(isGeneratedPath(g, sessions)).toBe(false);
    });

    it('loops a lone session seen once until the treatment is ended, and leaves every other list as it is (decisions/0315)', () => {
        const lone = [session('filling', 'ترمیم')];
        expect(isOneVisit(lone)).toBe(true);
        expect(pathSessions(lone)).toEqual([session('filling', 'ترمیم', { repeat: UNTIL_END })]);
        const counted = [session('filling', 'ترمیم', { repeat: 3 })];
        expect(pathSessions(counted)).toBe(counted);
        const two = [session('a', 'یک'), session('b', 'دو')];
        expect(pathSessions(two)).toBe(two);
        const companion = [session('a', 'یک', { link: { service: 'x', wait: true, included: false } })];
        expect(isOneVisit(companion)).toBe(false);
        expect(isOneVisit([])).toBe(false);
    });

    it('turns the fixed starter’s visit forms into actions and session defaults, keeping the open switches', () => {
        const own = STARTING_CATALOGUE.actions.filter((a) => ['note', 'bond', 'band', 'wire', 'elastic', 'chain', 'rebond', 'exam', 'debond'].includes(a.code));
        const r = upgradeToSessions({ own, visitActions: READY_OPEN_ACTIONS.ortho_fixed, forms: READY_TEMPLATES.ortho_fixed, graph: starter('ortho_fixed'), ownVisits: [] });
        // The forms with questions become actions under their recorded code; the debond form had only presets.
        expect(r.own_actions.filter((a) => a.code.startsWith('tpl_')).map((a) => [a.code, a.label])).toEqual([['tpl_bonding', 'نصب براکت'], ['tpl_monthly', 'ویزیت ماهانه']]);
        const by = Object.fromEntries(r.sessions.map((s) => [s.visit, s]));
        expect(by.bonding.open).toEqual(expect.arrayContaining(['note', 'bond', 'band', 'wire', 'exam', 'tpl_bonding']));
        expect(by.bonding.open).not.toContain('tpl_monthly');
        expect(by.adjustment.open).toEqual(expect.arrayContaining(['wire', 'elastic', 'chain', 'tpl_monthly']));
        expect(by.bonding.defaults.bond).toEqual({ jaw: 'both', bracket: 'metal', slot: 's022' });
        expect(by.debond.defaults.debond).toMatchObject({ retainer: 'fixed' });
        expect(by.retention_check.open).toEqual(['note', 'exam']);
        expect(by.retainer.open).toEqual(['note', 'debond']);
        expect(openByVisit(r.sessions).bonding).toEqual(by.bonding.open);
    });

    it('opens every action of a single treatment and adds its one form as an action', () => {
        const own = [STARTING_CATALOGUE.actions[0]];
        const r = upgradeToSessions({ own, visitActions: {}, forms: READY_TEMPLATES.restorative, graph: ready('restorative'), ownVisits: [] });
        expect(r.sessions).toEqual([expect.objectContaining({ visit: 'filling', open: null })]);
        expect(r.own_actions.map((a) => a.code)).toEqual(['note', 'tpl_session']);
    });

    it('falls back to the treatment’s own visits when its path books none', () => {
        const r = upgradeToSessions({ own: [], visitActions: {}, forms: [], graph: null, ownVisits: [{ code: 'x', name: 'ایکس' }] });
        expect(r.sessions).toEqual([session('x', 'ایکس')]);
    });
});

/** «مرحله‌هایی که جلسه نیستند» (decisions/0317): lab and staff rows, waiting or beside the next step. */
describe('path steps that are not visits', () => {
    const lab = (visit: string, work: string, wait: boolean): Session => session(visit, work, { lab: { work, wait } });
    const task = (visit: string, name: string, wait: boolean): Session => session(visit, name, { task: { role: 'reception', due_days: 2, wait } });

    it('makes a waiting task a stage the path stops at, and a parallel one a task on the way on from the step before', () => {
        const list = [session('surgery', 'جراحی'), task('task_1', 'سفارش قطعه', true), session('abutment', 'اباتمنت'), task('task_2', 'تماس پیگیری', false), session('crown', 'روکش')];
        const g = generatePath(list);
        expect(g.stages.map((s) => [s.key, s.kind])).toEqual([['surgery', 'appointment'], ['task_1', 'task'], ['abutment', 'appointment'], ['crown', 'appointment']]);
        expect(g.stages[1].role).toBe('reception');
        const onward = g.stages[2].outcomes.find((o) => o.key === 'done')!;
        expect(onward.next).toBe('crown');
        expect(onward.actions).toEqual([{ type: 'create_task', title: 'تماس پیگیری', role: 'reception', due_days: 2 }]);
        // Read back, the same list (a parallel task's key aside) and the same path: it stays generated.
        expect(isGeneratedPath(g, sessionsFromGraph(g))).toBe(true);
        expect(isGeneratedPath(g, list)).toBe(true);
    });

    it('lets lab rows place the works and hold the visit after a waiting one, and makes no stage of them', () => {
        const list = [session('scan', 'اسکن'), lab('lab_1', 'crown', true), session('try', 'امتحان'), lab('lab_2', 'crown', false), session('deliver', 'تحویل')];
        expect(generatePath(list).stages.map((s) => s.key)).toEqual(['scan', 'try', 'deliver']);
        const placed = labPlacedBySteps(list, { works: [{ key: 'crown', name: 'روکش', order_after: ['deliver'] }, { key: 'other', name: 'دیگر', order_after: ['scan'] }] });
        expect(placed.works.map((w) => [w.key, w.order_after])).toEqual([['crown', ['scan', 'try']], ['other', []]]);
        expect([...visitsAfterLab(list)]).toEqual([['try', true], ['deliver', false]]);
    });

    it('turns a work’s old «سفارش بعد از» into a row once, waiting when the next visit waits for the lab', () => {
        const list = [session('scan', 'اسکن'), session('deliver', 'تحویل')];
        const works = { works: [{ key: 'crown', name: 'روکش', order_after: ['scan'] }] };
        const moved = withLabRows(list, works, (v) => v === 'deliver');
        expect(moved.map((s) => s.visit)).toEqual(['scan', 'lab_1', 'deliver']);
        expect(moved[1]).toMatchObject({ name: 'روکش', lab: { work: 'crown', wait: true } });
        expect(withLabRows(moved, works, () => false)).toEqual(moved);
    });

    it('refuses a lab row before any visit and a parallel task at the top, and keeps the one-visit loop beside a parallel task', () => {
        expect(sessionsSchema.safeParse([lab('lab_1', 'crown', true), session('a', 'یک')]).success).toBe(false);
        expect(sessionsSchema.safeParse([task('task_1', 'تماس', false), session('a', 'یک')]).success).toBe(false);
        expect(sessionsSchema.safeParse([task('task_1', 'قرارداد', true), session('a', 'یک')]).success).toBe(true);
        expect(sessionsSchema.safeParse([session('a', 'یک', { lab: { work: 'x', wait: true } })]).success).toBe(false);
        const filling = [session('filling', 'ترمیم'), task('task_1', 'تماس فردا', false)];
        expect(isOneVisit(filling)).toBe(true);
        expect(pathSessions(filling)[0].repeat).toBe(UNTIL_END);
    });
});
