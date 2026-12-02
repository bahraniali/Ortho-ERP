/**
 * Switching a practice's branches of dentistry on and off (decisions/0280, owner 2026-11-08: «فقط با انتخاب
 * گزینه ارتودنسی در تنظیمات، ارتودنسی‌ها فعال بشه»). One save changes `clinics.branches` and everything that
 * follows it, in one transaction:
 * - off: the branch's treatments and the visit types they own are switched off, and its ready actions leave
 *   the action catalogue (a new published version), so nothing of it is offered any more;
 * - on: the branch's treatments and their visit types are switched back on, its ready actions return, and what
 *   the practice lacks is added: the orthodontic starter set for orthodontics (starter.ts), the ready
 *   treatments for the other branches (generalSet.ts, drafts without prices).
 *
 * Rules it guarantees:
 * - a branch with a running treatment cannot be switched off: its patients still need its visits and actions;
 * - nothing is deleted: switching off only hides, so switching on again brings everything back (including a
 *   treatment the practice had switched off by hand, which it switches off again if it wants);
 * - the consultation belongs to every practice and is never switched, even where it sits under orthodontics.
 * Never: touch another clinic, a treatment already started, or a recorded action.
 */
import { transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { switchCatalogueBranches } from '../clinical/catalogueStore.js';
import type { AuthUser } from '../identity/users.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { BRANCHES, type Branch } from '../services/branches.js';
import { addReadySet } from '../services/generalSet.js';
import { seedOrtho } from '../system/starter.js';
import { branchListSchema, normalizeBranches, parseBranches } from './branches.js';

const inputSchema = z.object({ branches: branchListSchema });

/** What a save changed. */
export interface BranchChange {
    branches: Branch[];
    on: Branch[];
    off: Branch[];
}

/**
 * Save the practice's branches. Input: `{ branches }`, codes of BRANCHES (`general` is added). Result: the new
 * list and what was switched. Errors: 403 without `settings.manage`; ValidationError on `branches` when a
 * branch being switched off has running treatments. Side effects: the treatments, visit types and catalogue
 * described above; audit `clinic.branches_changed`.
 */
export async function saveBranches(user: AuthUser, input: unknown): Promise<BranchChange> {
    if (!user.can('settings.manage')) throw new HttpError(403);
    const clinicId = user.clinic!.clinicId;
    const next = normalizeBranches(parse(inputSchema, input).branches);
    return transaction(async (tx) => {
        const row = await tx.selectFrom('clinics').select('branches').where('id', '=', clinicId).forUpdate().executeTakeFirstOrThrow();
        const current = parseBranches(row.branches);
        const on = next.filter((b) => !current.includes(b));
        const off = current.filter((b) => !next.includes(b));
        if (!on.length && !off.length) return { branches: next, on, off };
        await refuseRunningTreatments(tx, clinicId, off);
        await tx.updateTable('clinics').set({ branches: JSON.stringify(next), updated_at: new Date() }).where('id', '=', clinicId).execute();
        await setTreatmentsActive(tx, clinicId, off, false);
        await setTreatmentsActive(tx, clinicId, on, true);
        if (on.includes('ortho')) await seedOrtho(tx, clinicId, user.id);
        if (on.some((b) => b !== 'ortho')) await addReadySet(tx, clinicId, user.id, on);
        await switchCatalogueBranches(tx, clinicId, user.id, on, off);
        await audit('clinic.branches_changed', { type: 'clinic', id: clinicId }, { on, off }, tx);
        return { branches: next, on, off };
    });
}

/** Throw a ValidationError naming the branches that still have running treatments, with their count. */
async function refuseRunningTreatments(tx: Tx, clinicId: number, off: readonly Branch[]): Promise<void> {
    if (!off.length) return;
    const rows = await tx
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['s.category', (eb) => eb.fn.countAll<number>().as('n')])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'active')
        .where('s.category', 'in', [...off])
        .where('s.code', '!=', CONSULTATION_SERVICE)
        .groupBy('s.category')
        .execute();
    if (!rows.length) return;
    const names = rows.map((r) => `«${BRANCHES[r.category as Branch]?.label ?? r.category}» (${Number(r.n).toLocaleString('fa-IR')} درمان)`).join('، ');
    throw ValidationError.of('branches', `${names} هنوز درمان در جریان دارد؛ تا پایان یا توقف آن‌ها این رشته خاموش نمی‌شود.`);
}

/** Switch the branches' treatments (never the consultation) and the visit types they own on or off. */
async function setTreatmentsActive(tx: Tx, clinicId: number, branches: readonly Branch[], active: boolean): Promise<void> {
    if (!branches.length) return;
    const ids = (await tx.selectFrom('services').select('id').where('clinic_id', '=', clinicId).where('category', 'in', [...branches]).where('code', '!=', CONSULTATION_SERVICE).execute()).map((s) => s.id);
    if (!ids.length) return;
    const flag = active ? 1 : 0;
    await tx.updateTable('services').set({ is_active: flag }).where('clinic_id', '=', clinicId).where('id', 'in', ids).execute();
    await tx.updateTable('appointment_types').set({ is_active: flag }).where('clinic_id', '=', clinicId).where('service_id', 'in', ids).execute();
}
