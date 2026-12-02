/**
 * The treatment plan's order as gates on the engine (decisions/0298, reusing decisions/0297's conditions): a row whose
 * predecessor is not done cannot be booked yet; once it is done, the row's visit can be booked from the day its rule
 * allows, and reception gets the booking task.
 *
 * Rules it guarantees:
 * - the gate is on the row's first session only (an appointment stage of a treatment with no completed visit yet):
 *   a blocking prerequisite «بعد از <predecessor>» per predecessor (fact `plan:after:<row>`, true when that row's
 *   treatment is completed), passed with a reason only by those who may pass a clinical rule (`override.roles`);
 * - «دست‌کم N روز» is a day rule on the booking: the visit's day is at least the predecessor's end + N days; earlier
 *   needs the same reason;
 * - like the advance's policy (bpms/advance.ts), nothing is written into the process graph, so every path shape,
 *   generated or custom, and every running version gets the gate; a row in no plan or waiting for nothing has none;
 * - when a predecessor completes, each row now free gets one reception task to book its open visit, due the first
 *   day it may be booked.
 * Never: book a visit by itself, change a process version, or read another clinic's rows.
 */
import type { Conn, Tx } from '../../db/index.js';
import { addDays, jalaliLabel, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { stageByKey, type Stage } from '../bpms/graph.js';
import { versionGraph } from '../bpms/engine.js';
import { createTask } from '../tasks/tasks.js';
import { bookingTaskRef } from '../bpms/advance.js';
import { readDefinition } from '../services/store.js';
import { waitsFor, type OrderRule } from './planOrder.js';
import { storedTeeth } from './planRows.js';
import { waitLabel } from './plans.js';

type Prerequisite = Stage['prerequisites'][number];

/** The fact a plan gate reads: the predecessor row's treatment is completed. */
export const planFact = (rowId: number) => `plan:after:${rowId}`;

/** One predecessor of a treatment's row, with its treatment's state. */
export interface PlanWait {
    rowId: number;
    label: string;
    minDays: number;
    treatmentId: number | null;
    status: string | null;
    endedOn: IsoDate | null;
}

/**
 * What this treatment's plan row waits for (empty for a treatment in no plan, or waiting for nothing). Rules are read
 * from each row's treatment version (a started row's pinned one, a planned row's current one). No side effects.
 */
export async function planWaits(conn: Conn, treatmentId: number): Promise<PlanWait[]> {
    const mine = await conn.selectFrom('treatment_plan_rows').select(['id', 'bundle_id']).where('treatment_id', '=', treatmentId).executeTakeFirst();
    if (!mine) return [];
    const rows = await conn
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('services as s', 's.id', 'r.service_id')
        .leftJoin('patient_treatments as t', 't.id', 'r.treatment_id')
        .leftJoin('service_versions as v', (j) => j.on((eb) => eb('v.id', '=', eb.fn.coalesce('t.service_version_id', 's.current_version_id'))))
        .select(['r.id', 'r.seq', 's.code', 's.name', 'r.teeth', 'r.treatment_id', 't.status', 't.ended_at', 'v.definition'])
        .where('r.bundle_id', '=', mine.bundle_id)
        // A declined row will not be done: nothing waits for it (decisions/0305).
        .where('r.state', '!=', 'declined')
        .execute();
    const ordered = rows.map((r) => ({ ...r, service: r.name, teeth: storedTeeth(r.teeth), rules: (r.definition ? readDefinition(r.definition).order : []) as OrderRule[] }));
    const preds = waitsFor(ordered).get(mine.id) ?? [];
    return preds.map((p) => {
        const r = ordered.find((x) => x.id === p.rowId)!;
        return { rowId: r.id, label: waitLabel(r, 0), minDays: p.minDays, treatmentId: r.treatment_id, status: r.status ?? null, endedOn: r.ended_at ? localDate(r.ended_at) : null };
    });
}

/** Whether the treatment has had a visit yet: the gate is on its first session only. */
async function hadVisit(conn: Conn, treatmentId: number): Promise<boolean> {
    const done = await conn
        .selectFrom('appointments as a')
        .innerJoin('stage_instances as s', 's.id', 'a.stage_instance_id')
        .innerJoin('process_instances as p', 'p.id', 's.instance_id')
        .select('a.id')
        .where('p.treatment_id', '=', treatmentId)
        .where('a.status', '=', 'completed')
        .executeTakeFirst();
    return !!done;
}

/** The gates a stage of this treatment gets from its plan: one prerequisite per predecessor, on its first session. */
export async function planPrerequisites(conn: Conn, treatmentId: number | null, stage: Stage): Promise<Prerequisite[]> {
    if (!treatmentId || stage.kind !== 'appointment') return [];
    const waits = await planWaits(conn, treatmentId);
    if (!waits.length || (await hadVisit(conn, treatmentId))) return [];
    return waits.map((w) => ({ label: w.label, when: { fact: planFact(w.rowId), op: 'eq' as const, value: true }, mode: 'block' as const, override: 'clinical' as const }));
}

/** `plan:after:<row>` for each of this treatment's predecessors (decisions/0298). No side effects. */
export async function planFacts(conn: Conn, treatmentId: number): Promise<Record<string, boolean>> {
    const waits = await planWaits(conn, treatmentId);
    return Object.fromEntries(waits.map((w) => [planFact(w.rowId), w.status === 'completed']));
}

/** The first day this treatment's first visit may be on: the latest predecessor's end plus its days; null when free. */
export async function planEarliestDay(conn: Conn, treatmentId: number | null): Promise<IsoDate | null> {
    if (!treatmentId) return null;
    const waits = (await planWaits(conn, treatmentId)).filter((w) => w.minDays > 0 && w.endedOn);
    if (!waits.length || (await hadVisit(conn, treatmentId))) return null;
    return waits.map((w) => addDays(w.endedOn!, w.minDays)).sort().at(-1)!;
}

/** Whether this stage of the treatment waits for the plan's predecessors now (the bundle card's «قدم بعد»). */
export async function planBlocked(conn: Conn, treatmentId: number | null, stage: Stage): Promise<boolean> {
    const gates = await planPrerequisites(conn, treatmentId, stage);
    if (!gates.length) return false;
    const facts = await planFacts(conn, treatmentId!);
    return gates.some((g) => !facts[g.when.fact!]);
}

/**
 * A treatment just completed (treatmentStatus.ts): each row of its plan that waited for it and now waits for nothing
 * gets reception's task to book its open visit, due the first day the rules allow. Safe to repeat (one open task per
 * stage). Side effect: the tasks.
 */
export async function openPlanSuccessors(tx: Tx, treatmentId: number): Promise<void> {
    const row = await tx.selectFrom('treatment_plan_rows').select(['id', 'bundle_id']).where('treatment_id', '=', treatmentId).executeTakeFirst();
    if (!row) return;
    const others = await tx
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('patient_treatments as t', 't.id', 'r.treatment_id')
        .select(['t.id', 't.clinic_id', 't.patient_id'])
        .where('r.bundle_id', '=', row.bundle_id)
        .where('r.id', '!=', row.id)
        .where('t.status', '=', 'active')
        .execute();
    for (const t of others) {
        const waits = await planWaits(tx, t.id);
        if (!waits.some((w) => w.rowId === row.id) || waits.some((w) => w.status !== 'completed')) continue;
        const from = (await planEarliestDay(tx, t.id)) ?? localDate();
        const stages = await tx
            .selectFrom('stage_instances as s')
            .innerJoin('process_instances as p', 'p.id', 's.instance_id')
            .select(['s.id', 's.stage_key', 'p.process_version_id'])
            .where('p.treatment_id', '=', t.id)
            .where('p.status', '=', 'active')
            .where('s.status', '=', 'active')
            .execute();
        for (const s of stages) {
            const stage = stageByKey(await versionGraph(s.process_version_id, tx), s.stage_key);
            if (stage?.kind !== 'appointment') continue;
            await createTask({ clinicId: t.clinic_id, patientId: t.patient_id, stageInstanceId: s.id, source: 'process', sourceRef: bookingTaskRef(s.id), title: `نوبت «${stage.label}»`, body: `${waits.map((w) => w.label.replace(/^بعد از /, '')).join('، ')} انجام شد؛ این نوبت از ${jalaliLabel(from)} گرفتنی است.`, role: 'reception', dueAt: zonedInstant(from, 17 * 60), link: `/patients/${t.patient_id}` }, tx);
        }
    }
}
