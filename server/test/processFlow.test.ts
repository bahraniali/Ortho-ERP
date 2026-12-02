import { describe, expect, it } from 'vitest';
// The flow view's layout and its «move up/down» are plain TypeScript in the client, checked here
// against the server's graph checks, which is what a publish goes through (decisions/0242).
import { layoutFlow, moveStage, type FlowLane } from '../../client/src/Components/process/flow.js';
import { checkGraph, graphSchema, type Graph } from '../src/domain/bpms/graph.js';
import { DEFAULT_TYPES, STARTER_PROCESSES, starterGraph } from '../src/domain/system/starter.js';

const ctx = { appointmentTypes: new Set(DEFAULT_TYPES.map((t) => t.code)), processes: new Set(STARTER_PROCESSES.map((p) => p.code)) };
const consultation = () => starterGraph(STARTER_PROCESSES.find((p) => p.code === 'consultation')!) as Graph;
const keys = (lane: FlowLane) => lane.steps.map((s) => s.key);

/** Every stage key placed in a lane and its side lanes. */
function placed(lane: FlowLane): string[] {
    return lane.steps.flatMap((s) => [s.key, ...s.branches.flatMap((b) => placed(b.lane))]);
}

describe('process flow layout (decisions/0242)', () => {
    it('places every stage of the consultation exactly once', () => {
        const g = consultation();
        const flow = layoutFlow(g);
        const all = placed(flow.main);
        expect(new Set(all).size).toBe(all.length);
        expect([...all, ...flow.apart].sort()).toEqual(g.stages.map((s) => s.key).sort());
        expect(flow.apart).toEqual([]);
    });

    it('runs the main path from the start to the end, through the place where the ways meet', () => {
        const flow = layoutFlow(consultation());
        expect(keys(flow.main)[0]).toBe('consult_visit');
        expect(keys(flow.main)).toContain('treatment_plan');
        expect(keys(flow.main).at(-1)).toBe('bond_booking');
        expect(flow.main.end).toEqual({ kind: 'end' });
    });

    it('shows a loop as a lane that joins a step placed before it', () => {
        const flow = layoutFlow(consultation());
        const lanes: FlowLane[] = [];
        const collect = (l: FlowLane) => l.steps.forEach((s) => s.branches.forEach((b) => { lanes.push(b.lane); collect(b.lane); }));
        collect(flow.main);
        expect(lanes.length).toBeGreaterThan(0);
        expect(lanes.some((l) => l.end.kind === 'join')).toBe(true);
    });

    it('lists stages the start cannot reach apart', () => {
        const g = consultation();
        const lonely = { ...g.stages[1], key: 'lonely', outcomes: [] };
        const flow = layoutFlow({ ...g, stages: [...g.stages, lonely] });
        expect(flow.apart).toEqual(['lonely']);
    });

    it('is the same flow for the same graph', () => {
        expect(layoutFlow(consultation())).toEqual(layoutFlow(consultation()));
    });
});

describe('moving a step on the main path', () => {
    it('swaps two steps and the graph still publishes', () => {
        const g = consultation();
        const before = keys(layoutFlow(g).main);
        const second = before[1];
        const moved = moveStage(g, second, 'up');
        const after = keys(layoutFlow(moved).main);
        expect(after[0]).toBe(second);
        expect(after[1]).toBe(before[0]);
        expect(moved.start).toBe(second);
        expect(checkGraph(graphSchema.parse(moved), ctx)).toEqual({});
    });

    it('moves a middle step down and back up to the same graph', () => {
        const g = consultation();
        const k = keys(layoutFlow(g).main)[1];
        const there = moveStage(g, k, 'down');
        expect(keys(layoutFlow(there).main)[2]).toBe(k);
        expect(checkGraph(graphSchema.parse(there), ctx)).toEqual({});
        expect(moveStage(there, k, 'up')).toEqual(g);
    });

    it('leaves the graph alone for the first step up, the last down, or a stage off the path', () => {
        const g = consultation();
        const main = keys(layoutFlow(g).main);
        expect(moveStage(g, main[0], 'up')).toBe(g);
        expect(moveStage(g, main.at(-1)!, 'down')).toBe(g);
        expect(moveStage(g, 'nope', 'down')).toBe(g);
    });
});
