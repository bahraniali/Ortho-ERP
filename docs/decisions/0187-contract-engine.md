# 0187 — Contract engine: a clause library and each treatment's own contract

- Date: 2026-11-01 (the work on «ساخت قیمت‌گذاری ۳ و ۴ و درمان عمومی», phase 6.3)
- Status: accepted. Asked by the pricing proposal (stage 3: «هر درمان قالب قرارداد خودش، بندهای
  مشترک از کتابخانهٔ بندها»); the shape below was decided by the development team under the owner's go
  2026-11-01; to review.

## Context
The clinic had one wording for every treatment's contract and one for the consent (decisions/0076).
An orthodontic contract needs clauses a scaling never prints (mini-screws, retainers, a minor's
guardian), and the page did not show the agreed price, level or installment schedule. The debt is
already posted only after signing (decisions/0171), so the page the patient signs must say exactly
what will be owed.

## Decision
- **Library.** Settings → «متن قرارداد و رضایت‌نامه» → «کتابخانهٔ بندها» (`contract_clauses`, migration
  0161, domain/patients/contractClauses.ts). A clause has a kind (contract or consent), a title, a body
  with merge fields `{{patient.name}}`, `{{total}}`, `{{form.<key>}}`… inserted from chips, and a
  condition: always, minor, adult, installments, single payment, `extra:<key>` (that extra is in the
  frozen price) or `level:<key>`. Each save is a new version; the code (`c1`, `c2`…) never changes.
  Unknown fields are refused on save. Switching a clause off removes it from new pages only.
- **Each treatment's list.** The service page «بندهای قرارداد و رضایت‌نامه» picks and orders clauses per
  document (`definition.contract.clauses` / `.consent`, checked on save and publish). A service that
  picks none prints the clinic's single wording, as before.
- **The page.** `treatment_contract@2` prints the level, the frozen price lines and discount and every
  installment with its due date, then the clauses whose condition holds. `treatment_consent@2` prints
  its clauses the same way. The page keeps the code and version of each printed clause
  (`content.clauses`), so a later edit never changes a signed page.
- **Pre-send check.** If a printed clause needs a field the record lacks (a minor without a guardian,
  no national code…), preview and «ارسال برای امضا» refuse with the missing items named; a page with a
  blank in it is never sent for signing.

## Consequences
- Old signed pages stay `@1` and render as they were.
- Signing still runs `onContractSigned` (decisions/0171); this record changes only what the page says.
- Not done here: the patient choosing a level or plan in the app (6.4).
