# 0173 — The treatment plan is its own signed document; a minor signs through a guardian

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 5.2 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner's flowchart has the patient agree to the treatment plan (what will be done) apart from the
contract (what it costs and the clinic's terms). The clinic had a contract and a consent, but no page
that says which appliance, which jaws and roughly how long. A patient under 18 could also receive
the signing code on their own mobile.

## Decision
- New system document «طرح درمان» (`treatment_plan@1`, kind `treatment_plan`), issued only with an
  SMS code like the contract (decisions/0076). It prints the treatment, its price level's name, the
  doctor and the treatment form's answers in words (`formAnswers` in services/definition.ts), and the
  clinic's own terms under Settings → «متن قرارداد و رضایت‌نامه» → «متن طرح درمان» (new text code
  `plan`, starter wording by the development team, to review). No amounts: those are the contract's.
- Because it is filed as `treatment_plan`, a process stage can require `document:treatment_plan`
  like any other document.
- New clinic policy `signature.minor_signer` (default «فقط ولی»): for a patient under 18 on the day,
  the signing code of every signed document goes only to a guardian on file. A missing birth date
  does not stop the desk. «بیمار یا ولی» keeps the old choice.

## Consequences
- A change of plan (extraction, another appliance) is a new treatment plan, issued as a re-issue that
  names the one it replaces; both stay in «مدارک».
- A minor with no guardian's mobile on file cannot sign until one is added; the page says so.
