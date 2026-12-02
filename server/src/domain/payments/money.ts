/**
 * The clinic's limits on amounts of money (decisions/0043).
 *
 * Guarantees: every amount the clinic accepts (a payment, a plan's total, a visit fee) is checked
 * against the same ceiling, far above any real orthodontic treatment and far below what a BIGINT
 * column or a JavaScript number holds exactly.
 * Never: store or compare amounts in anything but whole rials.
 */

/**
 * Largest amount, in rials, the clinic accepts for one payment, plan or fee: 100 billion rials
 * (10 billion tomans). The old caps (2 and 4 billion rials) refused real contracts of large clinics;
 * this one is a typo guard, not a business rule. Well under Number.MAX_SAFE_INTEGER (9e15).
 */
export const MAX_AMOUNT_RIALS = 100_000_000_000;
