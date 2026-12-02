import { describe, expect, it } from 'vitest';
import { checkGraph, graphSchema, type Graph } from '../src/domain/bpms/graph.js';
import { simulate } from '../src/domain/bpms/store.js';
import { DEFAULT_TYPES, STARTER_PROCESSES, starterGraph } from '../src/domain/system/starter.js';

const g = (stages: unknown[], start = 'a'): Graph => graphSchema.parse({ start, stages });
const out = (key: string, next: string | null) => ({ key, label: key, next });

describe('process graph checks', () => {
    it('accepts every starter process', () => {
        const ctx = { appointmentTypes: new Set(DEFAULT_TYPES.map((t) => t.code)), processes: new Set(STARTER_PROCESSES.map((p) => p.code)) };
        for (const p of STARTER_PROCESSES) expect(checkGraph(starterGraph(p), ctx), p.code).toEqual({});
    });

    it('rejects a missing next stage, an unreachable stage and a loop with no way out', () => {
        expect(checkGraph(g([{ key: 'a', label: 'A', kind: 'task', outcomes: [out('x', 'zz')] }]))).toHaveProperty(['stages.0.outcomes.0.next']);
        const unreachable = checkGraph(g([{ key: 'a', label: 'A', kind: 'task', outcomes: [out('x', null)] }, { key: 'b', label: 'B', kind: 'task', outcomes: [out('x', null)] }]));
        expect(unreachable['stages.1.key']).toMatch(/دسترسی/);
        const loop = checkGraph(g([{ key: 'a', label: 'A', kind: 'task', outcomes: [out('x', 'b')] }, { key: 'b', label: 'B', kind: 'task', outcomes: [out('x', 'a')] }]));
        expect(Object.keys(loop)).toContain('stages.0.outcomes');
    });

    it('requires an appointment type on visit stages and a known type when the clinic list is given', () => {
        const visit = g([{ key: 'a', label: 'A', kind: 'appointment', outcomes: [out('x', null)] }]);
        expect(checkGraph(visit)).toHaveProperty(['stages.0.appointment_type']);
        const typed = g([{ key: 'a', label: 'A', kind: 'appointment', appointment_type: 'bonding', outcomes: [out('x', null)] }]);
        expect(checkGraph(typed, { appointmentTypes: new Set(['consult']) })).toHaveProperty(['stages.0.appointment_type']);
    });

    it('refuses conditions on unknown facts (no free code in a process)', () => {
        expect(() => g([{ key: 'a', label: 'A', kind: 'auto', outcomes: [{ ...out('x', null), when: { fact: 'process.env', op: 'exists' } }] }])).toThrow();
    });

    it('simulates the fixed process through its monthly loop to the end', () => {
        const fixed = STARTER_PROCESSES.find((p) => p.code === 'ortho_fixed')!;
        const steps = simulate(starterGraph(fixed), { choices: { retention_check: 'finish' }, repeat: 3 });
        const keys = steps.map((s) => s.key);
        expect(keys[0]).toBe('contract');
        expect(keys.filter((k) => k === 'adjustment').length).toBe(3);
        expect(keys.slice(-3)).toEqual(['debond', 'retainer', 'retention_check']);
        expect(steps.find((s) => s.key === 'adjustment')?.note).toBe('28 تا 42 روز بعد');
    });
});
