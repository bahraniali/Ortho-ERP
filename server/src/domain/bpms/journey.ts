/**
 * «مسیر درمان من» (phase 9.4, decisions/0109): a patient's treatment as steps in the patient app: the
 * steps done, the step now, and the usual steps ahead, each with the clinic's text for the patient.
 *
 * Rules it guarantees:
 * - only the patient's own active processes, and only stages a patient takes part in (visits, tasks,
 *   approvals, decisions); waits and automatic routes are the clinic's machinery and stay hidden;
 * - the last DONE_SHOWN done steps are listed, the earlier ones only counted;
 * - the steps ahead follow each stage's first outcome (the usual path), at most AHEAD steps, never
 *   round a loop; they are a forecast, marked `upcoming`, never a promise;
 * - the text is what the clinic wrote for the patient (`patient_label`, `patient_text`), never the
 *   staff's description or checklist.
 * Never: show another patient's process or a stage's staff-only fields.
 */
import { db, type Conn } from '../../db/index.js';
import { stageByKey, type Graph, type Stage } from './graph.js';
import { versionGraph } from './engine.js';

/** How many usual steps ahead the app shows: enough for the next months, short enough to stay true. */
const AHEAD = 4;
/** Done steps shown; a long treatment's monthly visits would push the step now off the screen. */
const DONE_SHOWN = 6;
const HIDDEN_KINDS = new Set(['wait', 'auto']);

/** One step as the app draws it. */
export interface JourneyStep {
    label: string;
    text: string | null;
    state: 'done' | 'current' | 'upcoming';
    /** The day it was done, for done steps. */
    done_on: string | null;
}

/** One treatment's path. */
export interface Journey {
    treatment: string;
    /** Done steps before the ones shown. */
    earlier_done: number;
    steps: JourneyStep[];
}

const stepOf = (s: Stage, state: JourneyStep['state'], doneOn: Date | null = null): JourneyStep => ({ label: s.patient_label || s.label, text: s.patient_text || null, state, done_on: doneOn ? doneOn.toISOString().slice(0, 10) : null });

/** The usual stages after `from`, following first outcomes, without repeating a stage. Pure. */
export function usualPathAfter(g: Graph, from: string, seen: Set<string>): Stage[] {
    const out: Stage[] = [];
    let next = stageByKey(g, from)?.outcomes[0]?.next ?? null;
    while (next && !seen.has(next) && out.length < AHEAD * 3) {
        seen.add(next);
        const s = stageByKey(g, next);
        if (!s) break;
        out.push(s);
        next = s.outcomes[0]?.next ?? null;
    }
    return out.filter((s) => !HIDDEN_KINDS.has(s.kind)).slice(0, AHEAD);
}

/** The patient's active treatments as journeys, newest first. */
export async function patientJourney(clinicId: number, patientId: number, conn: Conn = db()): Promise<Journey[]> {
    const instances = await conn
        .selectFrom('process_instances as i')
        .leftJoin('patient_treatments as t', 't.id', 'i.treatment_id')
        .leftJoin('services as s', 's.id', 't.service_id')
        .select(['i.id', 'i.process_version_id', 's.name as treatment'])
        .where('i.clinic_id', '=', clinicId)
        .where('i.patient_id', '=', patientId)
        .where('i.status', '=', 'active')
        .orderBy('i.id', 'desc')
        .execute();
    const out: Journey[] = [];
    for (const inst of instances) {
        const g = await versionGraph(inst.process_version_id, conn);
        const rows = await conn.selectFrom('stage_instances').select(['stage_key', 'status', 'completed_at']).where('instance_id', '=', inst.id).orderBy('activated_at').orderBy('id').execute();
        const done: JourneyStep[] = [];
        const now: JourneyStep[] = [];
        const seen = new Set<string>();
        let current: string | null = null;
        for (const r of rows) {
            const s = stageByKey(g, r.stage_key);
            seen.add(r.stage_key);
            if (!s || HIDDEN_KINDS.has(s.kind)) {
                if (r.status === 'active') current = r.stage_key;
                continue;
            }
            if (r.status === 'completed') done.push(stepOf(s, 'done', r.completed_at));
            else if (r.status === 'active') {
                now.push(stepOf(s, 'current'));
                current = r.stage_key;
            }
        }
        const ahead = current ? usualPathAfter(g, current, seen).map((s) => stepOf(s, 'upcoming')) : [];
        out.push({ treatment: inst.treatment ?? 'درمان', earlier_done: Math.max(0, done.length - DONE_SHOWN), steps: [...done.slice(-DONE_SHOWN), ...now, ...ahead] });
    }
    return out;
}
