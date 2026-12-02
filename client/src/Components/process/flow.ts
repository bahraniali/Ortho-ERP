import type { Graph, Outcome, Stage } from './types';

/**
 * The process as a column of steps (owner's review 2026-11-08, decisions/0242): the main path top to
 * bottom, each other answer of a step either a side lane (its own column of steps that comes back to
 * the main path, or goes round again) or a short note («اگر «…» ← پایان»). The flow view draws this;
 * the graph itself is unchanged.
 *
 * Rules:
 * - every stage is placed once: the main path first, then the lanes in the order the answers are
 *   listed; a stage reached again is a link back, never a second box;
 * - at a step with several ways on, the main path takes the answer whose stage the others come back
 *   to (the place where the paths meet), else the first answer, as the patient app's journey does;
 * - stages the start cannot reach are listed apart, so nothing the clinic made disappears.
 * Never: change the graph here (moveStage returns a new one), or import anything but plain types
 * (the server's test suite checks this file).
 */

/** A note under a step for an answer that does not open a lane: an end, or a link to a placed step. */
export interface FlowExit {
    outcome: string;
    label: string;
    /** The stage it goes to, or null for the end of the process. */
    to: string | null;
}

/** A side lane that starts at one answer of a step. */
export interface FlowBranch {
    outcome: string;
    label: string;
    lane: FlowLane;
}

/** One step of a lane: the stage, the answer that led to it from the step above, and what leaves it. */
export interface FlowStep {
    key: string;
    /** The answer of the step above (or of the forking step, for a lane's first step) that leads here. */
    via: { from: string; outcome: string; label: string };
    /** The answer that continues this lane, or null when the lane ends at this step. */
    next: { outcome: string; label: string } | null;
    exits: FlowExit[];
    branches: FlowBranch[];
}

/** A lane ends with the end of the process, by joining a step placed elsewhere, or not at all (a stage with no answer). */
export type LaneEnd = { kind: 'end' } | { kind: 'join'; to: string } | { kind: 'open' };

export interface FlowLane {
    steps: FlowStep[];
    end: LaneEnd;
}

export interface Flow {
    main: FlowLane;
    /** Stages the start does not reach, in the graph's order. */
    apart: string[];
}

const byKey = (g: Graph) => new Map(g.stages.map((s) => [s.key, s]));

/** Every stage reachable from `from`, itself included. */
function reachable(stages: Map<string, Stage>, from: string): Set<string> {
    const seen = new Set<string>();
    const todo = [from];
    while (todo.length) {
        const k = todo.pop()!;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const o of stages.get(k)?.outcomes ?? []) if (o.next) todo.push(o.next);
    }
    return seen;
}

/** The answer that carries a lane on from this stage, given what is already placed. */
function continuation(stages: Map<string, Stage>, s: Stage, placed: Set<string>): Outcome | null {
    const onward = s.outcomes.filter((o) => o.next && o.next !== s.key && !placed.has(o.next));
    if (onward.length > 1) {
        // Where the ways meet: the stage every other way comes back to.
        const meet = onward.find((o) => onward.every((x) => x === o || reachable(stages, x.next!).has(o.next!)));
        return meet ?? onward[0];
    }
    if (onward.length === 1) return onward[0];
    return s.outcomes.find((o) => o.next && o.next !== s.key) ?? s.outcomes.find((o) => o.next === null) ?? null;
}

/** Walk a lane from `first` until it ends or reaches a placed stage; marks its stages placed. */
function walk(stages: Map<string, Stage>, first: string, via: FlowStep['via'], placed: Set<string>): FlowLane {
    const steps: FlowStep[] = [];
    let key: string | null = first;
    let from = via;
    while (key !== null) {
        const s = stages.get(key);
        if (!s) return { steps, end: { kind: 'open' } };
        placed.add(key);
        const go = continuation(stages, s, placed);
        steps.push({ key, via: from, next: go ? { outcome: go.key, label: go.label } : null, exits: [], branches: [] });
        if (!go) return { steps, end: { kind: 'open' } };
        if (go.next === null) return { steps, end: { kind: 'end' } };
        if (placed.has(go.next)) return { steps, end: { kind: 'join', to: go.next } };
        from = { from: key, outcome: go.key, label: go.label };
        key = go.next;
    }
    return { steps, end: { kind: 'end' } };
}

/** Give each step of a lane its notes and side lanes, depth first, so lanes are placed in reading order. */
function fill(stages: Map<string, Stage>, lane: FlowLane, placed: Set<string>): void {
    for (const step of lane.steps) {
        const s = stages.get(step.key)!;
        for (const o of s.outcomes) {
            if (o.key === step.next?.outcome) continue;
            if (o.next === null || o.next === s.key || placed.has(o.next)) {
                step.exits.push({ outcome: o.key, label: o.label, to: o.next });
                continue;
            }
            const side = walk(stages, o.next, { from: s.key, outcome: o.key, label: o.label }, placed);
            fill(stages, side, placed);
            step.branches.push({ outcome: o.key, label: o.label, lane: side });
        }
    }
}

/** The process laid out as lanes of steps. Pure: the same graph always gives the same flow. */
export function layoutFlow(g: Graph): Flow {
    const stages = byKey(g);
    const placed = new Set<string>();
    const start = { from: '', outcome: '', label: '' };
    const main: FlowLane = stages.has(g.start) ? walk(stages, g.start, start, placed) : { steps: [], end: { kind: 'open' } };
    fill(stages, main, placed);
    return { main, apart: g.stages.filter((s) => !placed.has(s.key)).map((s) => s.key) };
}

/**
 * Move a step of the main path one place up or down: the two steps swap places on the path, and only
 * the answers that carry the path on change. Returns the graph unchanged when the step cannot move
 * (first up, last down, or a stage off the main path).
 */
export function moveStage(g: Graph, key: string, dir: 'up' | 'down'): Graph {
    const steps = layoutFlow(g).main.steps;
    const i = steps.findIndex((s) => s.key === key);
    const a = dir === 'up' ? i - 1 : i;
    if (i < 0 || a < 0 || a + 1 >= steps.length) return g;
    const upper = steps[a];
    const lower = steps[a + 1];
    // Before: before → upper → lower → after. After: before → lower → upper → after.
    const after = g.stages.find((s) => s.key === lower.key)!.outcomes.find((o) => o.key === lower.next?.outcome)?.next ?? null;
    const point = (s: Stage, outcome: string | undefined, to: string | null): Stage => ({ ...s, outcomes: s.outcomes.map((o) => (o.key === outcome ? { ...o, next: to } : o)) });
    const stages = g.stages.map((s) => {
        if (s.key === upper.key) return point(s, upper.next?.outcome, after);
        if (s.key === lower.key) return point(s, lower.next?.outcome, upper.key);
        if (a > 0 && s.key === steps[a - 1].key) return point(s, steps[a - 1].next?.outcome, lower.key);
        return s;
    });
    return { start: a === 0 ? lower.key : g.start, stages };
}
