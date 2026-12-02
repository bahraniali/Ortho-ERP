# 0092 — External doctors who answer a letter as Ortho leads

- Date: 2026-10-31 (phase 6.7 «نامه و ارجاع»)
- Status: accepted. The owner's design (2026-10-27) says external responders are Ortho growth leads. Two points were decided by the development team under the owner's go of 2026-10-31 and are to review:
  - it happens only with the responder's own consent;
  - the leads go to Ortho Core's CRM, not to the clinic's «سرنخ‌ها».

## Decision
- **Consent on the reply form.** On the letter's link (decisions/0088–0089), the reply form has an optional box: «مایلم تیم ارتو دربارهٔ نرم‌افزار مطب … با من تماس بگیرد».
  - The box is unticked by default.
  - Ticking it asks for the doctor's mobile and, optionally, their specialty.
  - A colleague inside the clinic never sees the box.
- **Why consent.** The doctor's number on the letter is the clinic's note, written for the patient's care. Handing it to Ortho's sales list without the doctor's say would misuse it.
- **Where the lead goes.** To Core's CRM, through `POST /api/v1/crm/leads` (Core's decisions/0032). Growth leads are the Ortho team's work, and the team's CRM lives in Core (owner 2026-10-25). The clinic's «سرنخ‌ها» are the clinic's patient enquiries.
- **What is kept, and for how long.** domain/letters/growth.ts keeps the typed name, mobile and specialty sealed on the letter (`growth_contact`) only until Core takes them; then it clears them and sets `growth_sent_at`.
- **What goes to Core.** Only the doctor's name, mobile and specialty, with source `letter_reply`. Nothing about the patient, the letter or the clinic.
- **Sending.** The worker sends a few contacts per tick, so a reply never waits on Core.
  - While Core is not connected, or does not answer, contacts wait.
  - A contact Core refuses as invalid is dropped.
  - Audit records `letter.growth_consent`, without the contact.

## Consequences
- The Ortho team sees these doctors in Core's «مشتریان», tagged `letter_reply`.
- Ortho Core needs PR #13 (the endpoint) before contacts flow. Until then they wait on the clinic, sealed.
- The legal text of the consent sentence needs a lawyer (owner 2026-10-27).
