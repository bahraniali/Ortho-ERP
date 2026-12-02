# 0076 — Contracts and consents signed with an SMS code

- Date: 2026-10-30 (phase 4.4 «مالی و حسابداری درمان»)
- Status: accepted. The starter wording, a 15-minute code with 5 tries, and the addendum as a
  separate signed document were decided by the development team under the owner's go 2026-10-30, and are
  to review.

## Context
The phasing doc (owner's go 2026-10-30): contract and consent from a template, signature by SMS, an
addendum, and the signed version visible in the patient app. «ساخت سند» (decisions/0072) already
issues locked pages from a record; penalty and reward rules must be cited in the contract (owner,
2026-10-27).

## Decision
- Three signed templates in domain/patients/generated.ts: «قرارداد درمان» and «رضایت‌نامهٔ درمان»
  from an active treatment (service, doctor, the plan's total), and «الحاقیهٔ قرارداد» from a signed
  contract with its own text. A signed template is never issued by a click (`issueGenerated` refuses
  it).
- The terms come from Settings → «متن قرارداد و رضایت‌نامه» (`document_texts`, one term per line,
  every save a new version, a starter wording until the clinic writes its own).
- «ارسال کد امضا» (domain/patients/signatures.ts): the page's data is sealed with the request with its
  SHA-256; a six-digit code goes by SMS through the clinic's wallet in Core (decisions/0008) to the
  patient's or a guardian's mobile on file; only a keyed hash of the code is stored. 15 minutes,
  5 tries, a new code voids the older ones for the same template. The right code issues exactly the
  sealed page, with «امضا با کد پیامکی» (name, relation, masked mobile, time) printed on it, into
  «مدارک», which the patient app shows.
- An addendum never changes the contract; it names it and carries the same treatment.
- Audit `signature.requested`, `document.signed`, `document_text.saved`. Migration 0059.

## Consequences
- Without SMS connected (the phase's gate) a contract cannot be signed; the desk sees why.
- Changing the clinic's wording after a code was sent does not change what that code signs.
