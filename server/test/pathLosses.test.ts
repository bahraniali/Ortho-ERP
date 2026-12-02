import { describe, expect, it } from 'vitest';
import { graphSchema, type Graph } from '../src/domain/bpms/graph.js';
import { prerequisiteOf } from '../src/domain/services/conditions.js';
import { pathLosses } from '../src/domain/services/pathLosses.js';
import { generatePath, type Session } from '../src/domain/services/sessionShape.js';

const session = (visit: string, name: string, more: Partial<Session> = {}): Session => ({ visit, name, repeat: 1, gap: null, open: null, defaults: {}, ...more });
const list = [session('consult', 'مشاوره'), session('bonding', 'نصب براکت'), session('debond', 'برداشتن براکت')];
/** The list's own path changed by `edit`, as the old builder would have left it. */
const edited = (edit: (g: Graph) => void): Graph => {
    const g = structuredClone(generatePath(list));
    edit(g);
    return graphSchema.parse(g);
};

describe('what regenerating a hand-made path from its list would drop (decisions/0318)', () => {
    it('a path the list makes loses nothing, conditions included', () => {
        expect(pathLosses(generatePath(list))).toEqual([]);
        expect(pathLosses(generatePath(list, [{ before: 'start', prerequisite: prerequisiteOf({ kind: 'contract' }) }]))).toEqual([]);
    });

    it('names a stage a list has no step for, a hand gate, an action and an extra outcome', () => {
        const g = edited((x) => {
            x.stages[0].outcomes[0].next = 'decide';
            x.stages.push({ key: 'decide', label: 'تصمیم پزشک', kind: 'decision', role: 'clinician', description: '', checklist: [], prerequisites: [], on_enter: [], outcomes: [{ key: 'go', label: 'درمان', next: 'bonding', actions: [] }, { key: 'no', label: 'نیازی نیست', next: null, actions: [] }] });
            x.stages[1].prerequisites.push({ label: 'بهداشت دهان خوب', when: { fact: 'clinical:hygiene', op: 'eq', value: 'good' }, mode: 'block', override: 'clinical' });
            x.stages[2].outcomes[0].actions.push({ type: 'set_recall', title: 'کنترل نگهدارنده', days: 90, role: 'reception' });
            x.stages[2].outcomes.push({ key: 'refer', label: 'ارجاع', next: null, actions: [] });
        });
        const losses = pathLosses(g);
        expect(losses.map((l) => l.stage)).toEqual(['تصمیم پزشک', 'نصب براکت', 'برداشتن براکت']);
        expect(losses.find((l) => l.stage === 'تصمیم پزشک')).toMatchObject({ dropped: true });
        expect(losses.find((l) => l.stage === 'نصب براکت')?.lost).toEqual(['پیش‌نیاز دستی «بهداشت دهان خوب»']);
        expect(losses.find((l) => l.stage === 'برداشتن براکت')?.lost).toEqual(['کار خودکار «یادآوری و فراخوان»: کنترل نگهدارنده با «انجام شد»', 'گزینهٔ پایان «ارجاع»']);
    });

    it('a stage nothing reaches is dropped too', () => {
        const g = edited((x) => {
            x.stages.push({ key: 'orphan', label: 'مرحلهٔ جدا', kind: 'task', role: 'reception', description: '', checklist: [], prerequisites: [], on_enter: [], outcomes: [{ key: 'done', label: 'انجام شد', next: null, actions: [] }] });
        });
        expect(pathLosses(g)).toEqual([{ stage: 'مرحلهٔ جدا', dropped: true, lost: ['مرحلهٔ «کار همکاران مطب» در فهرست جایی ندارد'] }]);
    });
});
