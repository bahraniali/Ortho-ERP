# 0086 — Letters and referrals: templates, drafts and sending under the doctor's name

- Date: 2026-10-31 (phase 6.1 «نامه و ارجاع»)
- Status: accepted. The owner's design is from 2026-10-27: one «موتور نامه و ارجاع» for referrals and letters. A recipient is a named doctor, a specialty or a colleague of the clinic. Selected documents travel with the letter. There is an answer kind, and read-back confirmation is a per-template setting, required by default for irreversible work and optional for opinions (card, 2026-10-27 11:48Z). The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - the six starter templates and their wording (legal text needs a lawyer);
  - who drafts and who sends;
  - placeholders are filled once, at writing.

## Decision
- **Templates** (domain/letters/templates.ts, migration 0065 `letter_templates`). A template has:
  - a name;
  - a purpose (referral, opinion, health clearance, information);
  - a recipient kind (named doctor, specialty, the patient's physician, a colleague of the clinic) and a default specialty;
  - a subject and a body with placeholders;
  - suggested document kinds to attach;
  - a reply kind (none, text, clearance form);
  - read-back confirmation, on or off;
  - an on/off switch.
- **Versions.** Every save is a new version and rows are never changed. A clinic that saved nothing uses the starters (version 0). Settings → «الگوهای نامه و ارجاع» (`settings.manage`).
- **Letters** (domain/letters/letters.ts, table `letters`).
  - «نامه» on the patient's page writes a draft from a template. The placeholders are filled in, and the patient's latest document of each suggested kind is attached (in the letter's treatment when there is one).
  - The letter keeps the template's code and version, its reply kind and its read-back setting.
  - The body names the patient, so it is sealed.
  - Attachments must be the same patient's documents.
- **Who.** Anyone with `clinical.draft` writes and edits a draft, for example the assistant for the doctor. The letter goes out under its signing doctor's name, so only that doctor (`clinical.sign`, and the letter's `clinician_id`) sends it.
- **Locked once sent.** After sending, the subject, body, recipient and attachments never change, and only the lifecycle moves (sent → opened → acknowledged → answered → closed, in 6.3–6.5). A draft that should not go is cancelled, never deleted.
- **Viewing and printing.** Opening a letter is audited `patient.viewed`. The printable page is plain HTML in a sandbox, like the generated documents (decisions/0072). A draft prints with a «پیش‌نویس» mark.
- **Routes:** `letters.*` (needs the clinic module) and `settings.letter_templates*`. The menu has «نامه‌ها».

## Consequences
- 6.1 sends by print or by hand only. The secure link for the recipient, with an SMS code or Ortho account, and the read-back confirmation follow in 6.3.
- The structured request on the arch chart (6.2) is added to the draft without changing this model.
