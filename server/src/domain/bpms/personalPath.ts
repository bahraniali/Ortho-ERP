/**
 * The edits of «تغییر مسیر این بیمار» (decisions/0312, owner's go 2026-11-11: «باید بشه که در روند یک درمان در حال
 * انجام، مرحله ای رو کم یا زیاد کرد»): pure changes to one running treatment's path, which treatments/pathChange.ts
 * saves as that patient's own version (engine.ts `movePersonal`). The treatment's settings and every other patient's
 * path are untouched.
 *
 * Rules it guarantees:
 * - a step is added before an upcoming stage (every way into that stage, but its own loop, goes through the step
 *   first, so a monthly visit's loop does not repeat it), at the end (every way out of the path goes through it), or as
 *   an extra stage opened now beside the open ones (it ends on its own and never blocks the main path);
 * - a stage is removed only when it is not open and has one way on (its outcomes that do not loop back all lead to the
 *   same place): every way into it then leads there; a window counted from it counts from the stage before instead;
 * - keys are never reused: a new stage gets `x<n>_<base>`, free in the graph;
 * - `upcomingStages` lists what is still ahead of the open stages, in walking order, once each.
 * Never: read or write the database, or change an open stage.
 */
import { graphSchema, stageByKey, type Graph, type Stage } from './graph.js';

/** A stage the doctor adds: a visit (an appointment type of this treatment or a general one), or a companion treatment. */
export type NewStep =
    | { kind: 'visit'; label: string; visit: string }
    | { kind: 'linked'; label: string; link: { service: string; wait: boolean; included: boolean } };

/** Where it goes: opened now beside the open stages, before an upcoming stage, or at the end. */
export type Placement = { at: 'now' } | { at: 'before'; stage: string } | { at: 'end' };

/** An edit the page cannot make, with the field it belongs to. */
export class PathEditError extends Error {
    constructor(public field: string, message: string) {
        super(message);
    }
}

/** The stages ahead of the open ones, in walking order (each once; open stages and loops left out). Pure. */
export function upcomingStages(g: Graph, openKeys: string[]): Stage[] {
    const seen = new Set(openKeys);
    const out: Stage[] = [];
    const queue = openKeys.flatMap((k) => stageByKey(g, k)?.outcomes.map((o) => o.next) ?? []);
    while (queue.length) {
        const k = queue.shift();
        if (!k || seen.has(k)) continue;
        seen.add(k);
        const s = stageByKey(g, k);
        if (!s) continue;
        out.push(s);
        queue.push(...s.outcomes.map((o) => o.next));
    }
    return out;
}

/** A key the graph does not use yet, from the step's base: `x<n>_<base>`. Pure. */
export function freeKey(g: Graph, base: string): string {
    const stem = base.replace(/[^a-z0-9_]/g, '').slice(0, 30) || 'step';
    let n = 1;
    while (g.stages.some((s) => s.key === `x${n}_${stem}`)) n++;
    return `x${n}_${stem}`;
}

/** The stage a step becomes, going on to `next`. Pure. */
export function stepStage(step: NewStep, key: string, next: string | null): Stage {
    const outcomes = [{ key: 'done', label: 'انجام شد', next, actions: [] }];
    const base = { key, label: step.label.trim().slice(0, 120) || 'مرحلهٔ افزوده', description: '', checklist: [], prerequisites: [], on_enter: [], outcomes };
    if (step.kind === 'visit') return { ...base, kind: 'appointment', role: 'clinician', appointment_type: step.visit };
    return { ...base, kind: 'linked', role: 'reception', linked: step.link };
}

/**
 * The graph with a step added at `place` (see the module's rules). Result: the graph and the new stage's key.
 * Throws PathEditError `place` for a stage that is open or not in the graph. Pure.
 */
export function addStep(g: Graph, step: NewStep, place: Placement, openKeys: string[]): { graph: Graph; key: string } {
    const key = freeKey(g, step.kind === 'visit' ? step.visit : step.link.service);
    if (place.at === 'now') return { graph: parsed({ ...g, stages: [...g.stages, stepStage(step, key, null)] }), key };
    if (place.at === 'end') {
        const stages = g.stages.map((s) => ({ ...s, outcomes: s.outcomes.map((o) => (o.next === null ? { ...o, next: key } : o)) }));
        return { graph: parsed({ ...g, stages: [...stages, stepStage(step, key, null)] }), key };
    }
    const target = stageByKey(g, place.stage);
    if (!target) throw new PathEditError('place', 'این مرحله در مسیر بیمار نیست.');
    if (openKeys.includes(target.key)) throw new PathEditError('place', 'این مرحله الان باز است؛ «همین حالا» را انتخاب کنید.');
    const stages = g.stages.map((s) => (s.key === target.key ? s : { ...s, outcomes: s.outcomes.map((o) => (o.next === target.key ? { ...o, next: key } : o)) }));
    return { graph: parsed({ ...g, start: g.start === target.key ? key : g.start, stages: [...stages, stepStage(step, key, target.key)] }), key };
}

/**
 * The graph without `key` (see the module's rules). Throws PathEditError `stage` for an open stage, one not in the
 * graph, one with more than one way on, or the start with nowhere to go. Pure.
 */
export function removeStep(g: Graph, key: string, openKeys: string[]): Graph {
    const gone = stageByKey(g, key);
    if (!gone) throw new PathEditError('stage', 'این مرحله در مسیر بیمار نیست.');
    if (openKeys.includes(key)) throw new PathEditError('stage', 'این مرحله الان باز است؛ برای رد شدن از آن «رد کردن این مرحله» را بزنید.');
    const ways = [...new Set(gone.outcomes.filter((o) => o.next !== key).map((o) => o.next))];
    if (ways.length !== 1) throw new PathEditError('stage', 'این مرحله چند راه دارد و برداشتنش مسیر را مبهم می‌کند.');
    const onward = ways[0];
    if (g.start === key && onward === null) throw new PathEditError('stage', 'مسیر بدون این مرحله خالی می‌شود.');
    const stages = g.stages
        .filter((s) => s.key !== key)
        .map(({ interval_from, ...s }) => ({ ...s, ...(interval_from && interval_from !== key ? { interval_from } : {}), outcomes: s.outcomes.map((o) => (o.next === key ? { ...o, next: onward } : o)) }));
    return parsed({ start: g.start === key ? onward! : g.start, stages });
}

/** The graph through the language's schema, so a step never leaves an unparsable path behind. */
function parsed(g: Graph): Graph {
    return graphSchema.parse(g);
}
