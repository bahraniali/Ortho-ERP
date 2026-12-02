/**
 * The treatment file's package discount and its approval (decisions/0307, offers merged into the file): «منشی تا
 * سقف خودش، بیشتر با تأیید مدیر» (owner's approved proposal for offers, decisions/0132), now one rule for the file.
 *
 * Rules it guarantees:
 * - the cap is the lowest `pricing.discount_caps` of the file's general treatments for the editor's role (the owner
 *   has none), as a percent of the general rows' patient part, the same base the save checks (plans.ts);
 * - a discount above the editor's cap is saved waiting (`treatment_bundles.discount_awaiting`); the file cannot be
 *   activated while it waits (planStart.ts); someone whose cap covers it approves it;
 * - an approved discount stays approved while the same amount is saved again; a new amount is checked again;
 * - orthodontics is outside the package discount (periodicRows.ts).
 * Never: give a discount above the approver's own cap, or approve another clinic's file.
 * Side effects: audit `plan.discount_approved`.
 */
import { db, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { discountCap } from '../services/offers.js';

/** This person's discount cap over these treatments, in percent: the lowest of theirs (the owner's is 100). */
export async function capOf(user: AuthUser, serviceIds: number[]): Promise<number> {
    const caps = await Promise.all([...new Set(serviceIds)].map((id) => discountCap(user, id)));
    return Math.min(100, ...caps);
}

/** The bundle columns a save writes for its discount: waiting when above the cap, unless that amount was approved. */
export async function discountApproval(tx: Tx, bundleId: number, discount: number, overCap: boolean): Promise<{ discount_awaiting: number; discount_approved_by?: number | null; discount_approved_at?: Date | null }> {
    const before = await tx.selectFrom('treatment_bundles').select(['discount', 'discount_awaiting', 'discount_approved_by']).where('id', '=', bundleId).executeTakeFirstOrThrow();
    const sameApproved = Number(before.discount) === discount && !before.discount_awaiting && before.discount_approved_by !== null;
    if (overCap && sameApproved) return { discount_awaiting: 0 };
    return { discount_awaiting: overCap ? 1 : 0, discount_approved_by: null, discount_approved_at: null };
}

/** The general rows' patient part the discount is a percent of, and their treatments. No side effects. */
async function generalParts(bundleId: number): Promise<{ total: number; serviceIds: number[] }> {
    const rows = await db()
        .selectFrom('treatment_plan_rows')
        .select(['service_id', 'patient_share'])
        .where('bundle_id', '=', bundleId)
        .where('kind', '=', 'general')
        .where('state', 'in', ['proposed', 'accepted', 'started'])
        .execute();
    return { total: rows.reduce((s, r) => s + Number(r.patient_share), 0), serviceIds: rows.map((r) => r.service_id) };
}

/** Whether this person may approve the file's waiting discount: `offers.manage` and a cap that covers it. No side effects. */
export async function mayApproveDiscount(user: AuthUser, bundleId: number, discount: number): Promise<boolean> {
    if (!user.can('offers.manage') || discount <= 0) return false;
    const { total, serviceIds } = await generalParts(bundleId);
    return total > 0 && (discount * 100) / total <= (await capOf(user, serviceIds));
}

/**
 * Approve the file's waiting package discount. Errors: 404 another clinic's file; 403 without `offers.manage`; 422 on
 * `discount` when nothing waits or the discount is above this person's own cap too. Side effect: audit
 * `plan.discount_approved`.
 */
export async function approveFileDiscount(user: AuthUser, bundleId: number): Promise<void> {
    const b = await db().selectFrom('treatment_bundles').select(['id', 'patient_id', 'kind', 'status', 'discount', 'discount_awaiting']).where('id', '=', bundleId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!b || b.kind !== 'general') throw new HttpError(404);
    if (!user.can('offers.manage')) throw new HttpError(403);
    if (b.status !== 'open' || !b.discount_awaiting || !Number(b.discount)) throw ValidationError.of('discount', 'تخفیف این پرونده منتظر تأیید نیست.');
    if (!(await mayApproveDiscount(user, bundleId, Number(b.discount)))) throw ValidationError.of('discount', 'این تخفیف از سقف شما هم بیشتر است.');
    await db().transaction().execute(async (tx) => {
        const r = await tx.updateTable('treatment_bundles').set({ discount_awaiting: 0, discount_approved_by: user.id, discount_approved_at: new Date() }).where('id', '=', bundleId).where('discount_awaiting', '=', 1).executeTakeFirst();
        if (Number(r.numUpdatedRows)) await audit('plan.discount_approved', { type: 'patient', id: b.patient_id }, { bundle: bundleId, discount: Number(b.discount) }, tx);
    });
}
