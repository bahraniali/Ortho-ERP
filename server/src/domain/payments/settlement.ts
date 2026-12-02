/**
 * The money of a stopped treatment (decisions/0270, owner's decision 2026-11-08): stopping never cancels a plan or
 * refunds by itself; finance decides (cancel, forgive the rest, keep collecting, refund) on a task made as soon as the
 * treatment stops. The task is the reconciliation's «اقساط درمان متوقف‌شده» finding (integrityChecks.ts), raised at
 * once instead of at the check's next run, so it is one task, closed by the same check when the plan ends.
 *
 * Never: change a plan, the ledger or a payment; give the task text from the stop's reason (it may be clinical).
 */
import type { Tx } from '../../db/index.js';
import { localDate } from '../../lib/time.js';
import type { DomainEvent } from '../events/events.js';
import { raiseFindings } from '../tasks/fromData.js';
import { plansOfStoppedTreatments } from '../tasks/integrityChecks.js';

/** Consumer `finance.settle` (events.ts): a stopped treatment's running plans become finance's task. Safe to repeat. */
export async function settleStoppedTreatment(tx: Tx, e: DomainEvent): Promise<void> {
    const wanted = await plansOfStoppedTreatments(e.clinicId, localDate(), null, e.subjectId);
    await raiseFindings(tx, e.clinicId, 'stopped_plan', wanted);
}
