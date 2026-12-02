/**
 * The instalment terms of one activation of a «پروندهٔ درمان» (decisions/0306): what the desk chose in «شروع» (a ready
 * option or terms it typed) turned into the one instalment plan of the rows activated together, by the clinic's
 * policy `plan.instalments` (fileTerms.ts), not by the first row's level as before.
 *
 * Rules it guarantees:
 * - while the file's proposal is valid, its options' discounts hold (the patient was shown them); after it, the policy's;
 * - a ready option's discount comes off the payable and is kept as the plan's `cash_discount`;
 * - typed terms are checked against the policy unless the person may adjust payments (`payments.adjust`).
 * Never: write anything (planStart.ts writes the plan), or price a row (the rows are priced by their treatments).
 */
import type { Conn, Tx } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import type { AuthUser } from '../identity/users.js';
import { parsePlan, splitRest } from '../payments/plans.js';
import { policy } from '../policies/policies.js';
import { checkTerms, optionDiscount, paymentOptions, type InstalmentRule, type PaymentOption } from './fileTerms.js';
import { currentProposal } from './proposalPrices.js';

/** The terms an activation's instalment plan is written with, and the option's discount. */
export interface FileTerms {
    /** The plan's input for payments/plans.ts `parsePlan`, its `total` the payable less the option's discount. */
    input: Record<string, unknown>;
    cashDiscount: number;
}

/**
 * The rule that applies to this file now: the policy, with the options' discounts of its proposal while that is
 * valid (the patient was promised them). No side effects.
 */
export async function fileRule(conn: Conn, clinicId: number, bundleId: number): Promise<InstalmentRule> {
    const rule = await policy(clinicId, 'plan.instalments', {}, conn);
    const proposal = await currentProposal(conn, clinicId, bundleId);
    if (!proposal || proposal.expired || !proposal.options.length) return rule;
    return { ...rule, options: proposal.options.map((o: PaymentOption) => ({ count: o.count, discount_percent: o.percent })) };
}

/**
 * The checked terms of an activation's instalment plan. `option`: the ready option's count, or null for terms typed
 * at the desk. Errors: 422 on `plan.<field>` (the plan's own checks, an advance below the policy's least, more
 * instalments than its band allows). No side effects.
 */
export async function fileTerms(tx: Tx, user: AuthUser, bundleId: number, payable: number, plan: Record<string, unknown>, option: number | null): Promise<FileTerms> {
    const clinicId = user.clinic!.clinicId;
    const rule = await fileRule(tx, clinicId, bundleId);
    const cashDiscount = optionDiscount(paymentOptions(payable, rule), option);
    const input = { every_months: rule.every_months, first_due_on: localDate(), ...plan, total: payable - cashDiscount };
    try {
        const v = parsePlan({ ...input, title: 'طرح درمان' });
        const count = v.down_payment >= v.total ? 0 : splitRest(v).count;
        if (!user.can('payments.adjust')) checkTerms({ total: v.total, down: v.down_payment, count }, rule);
    } catch (e) {
        if (e instanceof ValidationError) throw new ValidationError(Object.fromEntries(Object.entries(e.errors).map(([k, m]) => [`plan.${k}`, m])));
        throw e;
    }
    return { input, cashDiscount };
}
