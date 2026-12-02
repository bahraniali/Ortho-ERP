/**
 * One contract per «پروندهٔ درمان» (decisions/0306; owner's decision 2 of 2026-11-10: «ONE contract for the file»), and
 * the end of a proposal's follow-up once the patient answered it.
 *
 * Rules it guarantees:
 * - every row activated from the file — from its page or as a single «شروع درمان» — joins the file's contract part:
 *   while that part's contract is not signed, the contract (issued later) lists every row of it; once it is signed,
 *   the next activation opens the next part, whose contract is printed as an annex («الحاقیهٔ قرارداد») to it, since a
 *   signed page never changes (decisions/0072); a single start that is the file's only row is simply part 1;
 * - a row started before this decision keeps what it had: rows of origin `plan` are part 1, others their own contract;
 * - a proposal is settled when its rows are answered: accepted when any of them is accepted or started, declined when
 *   none is left proposed and none was taken; then its 3- and 7-day follow-ups close.
 * Never: change a signed contract, money, or another clinic's file; orthodontics' periodic rows have no part.
 */
import { db, type Conn, type Tx } from '../../db/index.js';
import { closeTasks } from '../tasks/tasks.js';
import { currentProposal } from './proposalPrices.js';

/** The `source_ref` prefix of a proposal's follow-up tasks (`proposal:<id>:3`, `proposal:<id>:7`). */
export const proposalFollowUpPrefix = (proposalId: number) => `proposal:${proposalId}:`;

/**
 * The contract part a row activated now joins: the file's latest part while its contract is unsigned, else the next
 * (an annex). 1 for the file's first. No side effects; call it in the activation's transaction.
 */
export async function fileContractPart(conn: Conn, bundleId: number): Promise<number> {
    const last = await lastPart(conn, bundleId);
    if (!last) return 1;
    return last.signed ? last.part + 1 : last.part;
}

/** The file's latest contract part, its treatments in order and whether its contract is signed; null before any. */
async function lastPart(conn: Conn, bundleId: number): Promise<{ part: number; treatments: number[]; signed: boolean } | null> {
    const rows = await conn.selectFrom('treatment_plan_rows').select(['contract_part', 'treatment_id']).where('bundle_id', '=', bundleId).where('contract_part', 'is not', null).where('treatment_id', 'is not', null).orderBy('seq').execute();
    if (!rows.length) return null;
    const part = Math.max(...rows.map((r) => r.contract_part!));
    const treatments = rows.filter((r) => r.contract_part === part).map((r) => r.treatment_id!);
    // A contract is only ever issued signed (decisions/0076): one on the part's treatments means the part is closed.
    const signed = !!(await conn.selectFrom('documents').select('id').where('treatment_id', 'in', treatments).where('template', 'like', 'treatment_contract@%').executeTakeFirst());
    return { part, treatments, signed };
}

/**
 * Close the file's open proposal when the patient answered it (see the module's rules), with its follow-up tasks.
 * Call it in the transaction that changed a row. Side effects: the proposal's status; its tasks closed.
 */
export async function settleProposal(tx: Tx, clinicId: number, bundleId: number, userId: number | null): Promise<void> {
    const p = await currentProposal(tx, clinicId, bundleId);
    if (!p || p.status !== 'open') return;
    const ids = p.rows.map((r) => r.row_id);
    const rows = ids.length ? await tx.selectFrom('treatment_plan_rows').select(['state', 'treatment_id']).where('bundle_id', '=', bundleId).where('id', 'in', ids).execute() : [];
    const taken = rows.some((r) => r.treatment_id !== null || r.state === 'accepted');
    const waiting = rows.some((r) => r.treatment_id === null && r.state === 'proposed');
    if (!taken && waiting) return;
    await tx.updateTable('plan_proposals').set({ status: taken ? 'accepted' : 'declined', closed_at: new Date() }).where('id', '=', p.id).where('status', '=', 'open').execute();
    await closeTasks(tx, { clinicId, sourcePrefix: proposalFollowUpPrefix(p.id), doneBy: userId });
}

/**
 * The file's contract part still to sign (decisions/0306): the latest part whose rows started without a signed
 * contract, with the treatment to issue it on and whether it prints as an annex; null when every part is signed.
 * No side effects.
 */
export async function unsignedPart(bundleId: number, conn: Conn = db()): Promise<{ treatment_id: number; annex: boolean } | null> {
    const last = await lastPart(conn, bundleId);
    return last && !last.signed ? { treatment_id: last.treatments[0], annex: last.part > 1 } : null;
}
