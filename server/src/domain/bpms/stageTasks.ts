/**
 * Gives the human stages that were already open before decisions/0267 their one task, once after the worker starts.
 * New stages get theirs on entry (engine.ts `ensureStageTask`); this only covers treatments running from before.
 *
 * Rules: one task per stage visit (the open reference `stage:<sid>` makes a repeat return the same task); pages of
 * BATCH stages, so the first tick after an update does not hold the worker for long.
 * Never: touch a stage that is not active, or a stage whose task someone already closed by its outcome.
 */
import { db, transaction } from '../../db/index.js';
import { ensureStageTask, versionGraph } from './engine.js';
import { isHumanStage, stageByKey } from './graph.js';

const BATCH = 200;
/** The last stage visit looked at since the worker started; null once every page was read. */
let cursor: number | null = 0;

/** One page of the backfill. Result: how many tasks were made. Safe to repeat. */
export async function backfillStageTasks(): Promise<number> {
    if (cursor === null) return 0;
    const rows = await db()
        .selectFrom('stage_instances as si')
        .innerJoin('process_instances as pi', 'pi.id', 'si.instance_id')
        .select(['si.id', 'si.stage_key', 'si.due_at', 'pi.clinic_id', 'pi.patient_id', 'pi.process_version_id'])
        .where('si.status', '=', 'active')
        .where('pi.status', '=', 'active')
        .where('si.id', '>', cursor)
        .orderBy('si.id')
        .limit(BATCH)
        .execute();
    let made = 0;
    for (const r of rows) {
        const stage = stageByKey(await versionGraph(r.process_version_id), r.stage_key);
        if (!stage || !isHumanStage(stage)) continue;
        const before = await db().selectFrom('tasks').select('id').where('clinic_id', '=', r.clinic_id).where('open_ref', '=', `stage:${r.id}`).executeTakeFirst();
        if (before) continue;
        await transaction((tx) => ensureStageTask(tx, { clinic_id: r.clinic_id, patient_id: r.patient_id }, stage, r.id, r.due_at));
        made++;
    }
    cursor = rows.length < BATCH ? null : rows[rows.length - 1].id;
    return made;
}

/** Start over (tests, which reset the database). */
export function resetStageTaskBackfill(): void {
    cursor = 0;
}
