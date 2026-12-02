# 0271 Policy history

- Date: 2026-11-08
- Status: accepted. A change applies to decisions made after it, not to what a contract or an offer already holds:
  owner's decision 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 2.

## Decision
`policy_history` (migration 0214) gets a row with every `setPolicy` (a cleared scope is a row with value NULL), in the
same transaction as `policy_values`; today's values were copied in once. `policyAt(clinic, key, ctx, at)` gives the
value that applied at a moment by the usual scope order. The engine also writes the `visit.interval_basis` it used
into the `stage.entered` process event.
