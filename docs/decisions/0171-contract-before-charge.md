# 0171 — The treatment's debt is posted after the contract is signed

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 5.4 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
«شروع درمان» built the installment plan and posted the whole debt to the patient's account at once
(decisions/0111). The contract was signed later, if at all, so a patient could owe a sum they never
agreed to in writing, and an unsigned patient could already be locked out of booking by an overdue
installment. The owner's flowchart puts the contract before the debt.

## Decision
- New policy `contract.before_charge` (clinic and service scope, default `on`): when on, the plan
  built at «شروع درمان» is saved with status `awaiting_contract` (installments shown, nothing posted).
- When the patient signs the treatment's contract (`treatment_contract@N`, data.source the treatment)
  `onContractSigned` (payments/contractCharge.ts) activates the treatment's waiting plans and posts
  their debt in the same transaction as the signature, audited `plan.activated`. A second signature
  finds nothing waiting and posts nothing.
- A waiting plan never takes payments, never locks booking and is left out of collection KPIs.
- `off` keeps the old behaviour for clinics that sign on paper.

## Consequences
- Migration 0140 widens `payment_plans.status` to VARCHAR(20).
- A plan waits as long as the contract does; the desk sees «در انتظار امضای قرارداد» on it. The
  file-completion engine already flags a missing contract.
