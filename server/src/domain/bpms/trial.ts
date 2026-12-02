/**
 * The process builder's trial run and publish preview (decisions/0169).
 *
 * `trialRun` walks a graph with a made-up patient, one human decision at a time: automatic and
 * waiting stages move by themselves, a person's stage stops and shows its prerequisites (met or not
 * for this patient) and the outcomes it would offer. It uses the engine's own evaluator, so the
 * trial says exactly what a real treatment would see.
 *
 * `publishImpact` says, before publishing, what the new version touches: how many treatments are
 * running on this process (they stay on their version), how many of them sit on a stage the draft
 * no longer has (they would need a hand-picked stage if moved later), and how many treatments
 * started in the last 30 days (about how many the new version will meet next month).
 *
 * Never: write anything, or read another clinic's treatments.
 */
import { db } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, localDate } from '../../lib/time.js';
import { prerequisiteStates, type PrerequisiteState } from './engine.js';
import { evaluate, type FactSnapshot } from './facts.js';
import { parse } from '../../lib/validate.js';
import { graphSchema, stageByKey, type Graph } from './graph.js';

/** The made-up patient of a trial run. */
export interface TrialPatient {
    /** Age in years; null when unknown. */
    age: number | null;
    documents: string[];
    /** Medical history questions answered «بله», by item code. */
    medical_yes: string[];
    medical_complete: boolean;
}

export interface TrialStep {
    key: string;
    label: string;
    kind: string;
    outcome: string;
    /** True when the stage moved by itself (automatic or waiting). */
    by_itself: boolean;
    note?: string;
}

export interface TrialStop {
    key: string;
    label: string;
    kind: string;
    role: string;
    prerequisites: PrerequisiteState[];
    outcomes: Array<{ key: string; label: string; next: string | null; next_label: string }>;
}

export interface TrialState {
    steps: TrialStep[];
    /** The person's stage the trial waits at; null when the process ended. */
    at: TrialStop | null;
    /** Set when the walk stopped for another reason (a loop that never asks anyone, a dead end). */
    stopped?: string;
}

const MAX_STEPS = 80;

function snapshot(p: TrialPatient, history: FactSnapshot['history'], iteration: number): FactSnapshot {
    const today = localDate();
    const birthDate = p.age === null ? null : addDays(today.replace(/^\d{4}/, (y) => String(Number(y) - p.age!)), -1);
    const medical: Record<string, boolean> = Object.fromEntries(p.medical_yes.map((c) => [`medical:${c}`, true]));
    medical['medical:complete'] = p.medical_complete;
    return { documents: new Set(p.documents), form: {}, history, iteration, birthDate, today, medical };
}

/**
 * Walk `g` for `patient`, taking `choices` (outcome keys, in order) at each person's stage. Returns
 * the steps taken and where the walk waits now. A choice that the stage does not offer stops the
 * walk at that stage, so a stale choice list never jumps ahead.
 */
export function trialRun(g: Graph, patient: TrialPatient, choices: string[]): TrialState {
    const steps: TrialStep[] = [];
    const visits = new Map<string, number>();
    const history: FactSnapshot['history'] = [];
    let key: string | null = g.start;
    let next = 0;
    while (key) {
        if (steps.length >= MAX_STEPS) return { steps, at: null, stopped: 'این مسیر بی‌آنکه از کسی چیزی بپرسد بیش از حد تکرار شد.' };
        const s = stageByKey(g, key);
        if (!s) return { steps, at: null, stopped: 'مرحلهٔ بعدی پیدا نشد.' };
        const n = (visits.get(key) ?? 0) + 1;
        visits.set(key, n);
        const facts = snapshot(patient, history, n);
        const offered = s.outcomes.filter((o) => !o.when || evaluate(o.when, facts));
        const byItself = s.kind === 'auto' || s.kind === 'wait';
        const chosen = byItself ? (offered[0] ?? s.outcomes[s.outcomes.length - 1]) : offered.find((o) => o.key === choices[next]);
        if (!chosen) {
            visits.set(key, n - 1);
            return {
                steps,
                at: {
                    key: s.key,
                    label: s.label,
                    kind: s.kind,
                    role: s.role,
                    prerequisites: prerequisiteStates(s, facts),
                    outcomes: offered.map((o) => ({ key: o.key, label: o.label, next: o.next, next_label: o.next ? (o.next === s.key ? 'تکرار همین مرحله' : (stageByKey(g, o.next)?.label ?? o.next)) : 'پایان مسیر درمان' })),
                },
            };
        }
        if (!byItself) next++;
        steps.push({ key: s.key, label: s.label, kind: s.kind, outcome: chosen.label, by_itself: byItself, note: s.kind === 'wait' ? `${s.wait_days} روز صبر` : undefined });
        history.push({ key: s.key, outcome: chosen.key, completedAt: new Date() });
        key = chosen.next;
    }
    return { steps, at: null };
}

/**
 * What publishing the draft touches (see the module comment). The process is looked up in the
 * clinic before the draft is read, so another clinic's id answers 404, never a validation error.
 * No side effects.
 */
export async function publishImpact(clinicId: number, processId: number, draftInput: unknown) {
    const p = await db().selectFrom('process_definitions').select(['id', 'current_version_id']).where('id', '=', processId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const draft = parse(graphSchema, draftInput);
    const kept = new Set(draft.stages.map((s) => s.key));
    const [open, recent] = await Promise.all([
        db()
            .selectFrom('process_instances as i')
            .innerJoin('process_versions as v', 'v.id', 'i.process_version_id')
            .leftJoin('stage_instances as si', (j) => j.onRef('si.instance_id', '=', 'i.id').on('si.status', '=', 'active'))
            .select(['i.id', 'v.graph', 'si.stage_key'])
            .where('i.clinic_id', '=', clinicId)
            .where('v.process_id', '=', processId)
            .where('i.status', '=', 'active')
            .execute(),
        db()
            .selectFrom('process_instances as i')
            .innerJoin('process_versions as v', 'v.id', 'i.process_version_id')
            .select((eb) => eb.fn.countAll<number>().as('n'))
            .where('i.clinic_id', '=', clinicId)
            .where('v.process_id', '=', processId)
            .where('i.started_at', '>=', new Date(Date.now() - 30 * 86_400_000))
            .executeTakeFirst(),
    ]);
    const running = new Set(open.map((r) => r.id)).size;
    const gone = new Map<string, { label: string; count: number }>();
    for (const r of open) {
        if (!r.stage_key || kept.has(r.stage_key)) continue;
        const label = readJson<Graph>(r.graph, { start: '', stages: [] }).stages.find((s) => s.key === r.stage_key)?.label ?? r.stage_key;
        const g = gone.get(r.stage_key) ?? { label, count: 0 };
        g.count++;
        gone.set(r.stage_key, g);
    }
    return { running, started_last_30_days: Number(recent?.n ?? 0), on_removed_stages: [...gone.values()] };
}
