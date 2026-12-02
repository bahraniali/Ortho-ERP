/**
 * The worker's task step (decisions/0151, 0152): make the due occurrences of recurring tasks and the
 * tasks the clinic's records call for (every ten minutes, with the treatments' unmet conditions, decisions/0297), then tell
 * about late ones, so a «بستن صندوق» made this tick is never announced late in the same breath.
 * Since decisions/0324 it first starts and ends staff leave (absences.ts), so a task made this tick for someone whose
 * leave began today already goes to their stand-in.
 * Each part is safe to repeat. Never: reassign tasks here beyond leave's own rule; only a data task closes by itself.
 */
import { runConditionTasks } from '../services/conditionTasks.js';
import { runAbsences } from './absences.js';
import { runDataTasks } from './fromData.js';
import { runLateTasks } from './late.js';
import { spawnRecurringTasks } from './series.js';
import { localDate } from '../../lib/time.js';

/** One tick of the task work. Returns how many tasks it made or told about. */
export async function runTaskWork(now = new Date()): Promise<number> {
    const covered = await runAbsences(localDate(now));
    const made = await spawnRecurringTasks(now);
    const data = (await runDataTasks(now)) + (await runConditionTasks(now));
    const late = await runLateTasks(now);
    return covered + made + data + late.late + late.escalated;
}
