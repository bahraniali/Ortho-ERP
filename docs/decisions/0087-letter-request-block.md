# 0087 — The letter's request block: actions on the arch, every tooth three ways

- Date: 2026-10-31 (phase 6.2 «نامه و ارجاع»)
- Status: accepted. The owner's design (2026-10-27): the request is the clinical-action way of picking on the arch chart, and each tooth is shown three ways, so a referral never reads 41 for 14. The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - the referral set of actions;
  - the words used for each tooth.

## Decision
- **The request block** (domain/letters/requests.ts, migration 0066 `letters.request`): the actions asked of the recipient, `[{code, details}]`. Each is checked by the same field rules as the chair's actions (`cleanDetails`, FDI teeth only) and is locked with the letter once sent.
- **A separate referral set.** The actions come from a referral set, not the chair's catalogue, because a letter asks for work done in another clinic:
  - extraction;
  - restoration;
  - root canal;
  - scaling;
  - exposure of an impacted tooth;
  - mini-screw placement;
  - frenectomy;
  - evaluation;
  - free text.
- **Three ways for every tooth:**
  - its FDI number;
  - its place in words: jaw, the patient's side and its name, e.g. «۱۴: بالا راست، پرمولر اول»;
  - the arch picture, drawn as the doctor faces the patient, with the requested teeth filled.
  The letter page shows all three, and the printed page draws the arch inline (no file to load).
- **Editing.** On the letter's page while it is a draft (`letters.request`, `clinical.draft`): add an action, tap teeth, save.

## Consequences
- The recipient's read-back confirmation (6.3) confirms exactly these items.
