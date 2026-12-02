# 0091 — Letters to a colleague in the clinic

- Date: 2026-10-31 (phase 6.6 «نامه و ارجاع»)
- Status: accepted. The owner's design (2026-10-27) asks for internal referrals (same clinic) beside external ones. The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - the starter template «ارجاع داخلی به همکار»;
  - a colleague's name is recorded from their sign-in, not typed.

## Decision
- **Recipient.** A template whose recipient kind is `internal` addresses one member of staff (`recipient_staff_id`). The starter set gains «ارجاع داخلی به همکار»: an opinion, with a written reply.
- **Sending.** The letter's doctor sends it as any letter, and its `send_method` becomes `internal`. It goes to the colleague's «برای من» list on «نامه‌ها» (`letters.index?mine=1`). It is never sent by link or SMS, so nothing leaves the clinic.
- **The colleague's side.** Only the addressed colleague (domain/letters/internal.ts) can do the following:
  - open it: their first view marks it opened (`letter.opened`, `internal: true`);
  - read it back (`letters.read_back`), by the same rule as the link: the requested teeth typed again;
  - answer it once (`letters.reply`), by the same forms as the link.

  Their name comes from their account, so no one can answer in a colleague's name.
- **Shared rules.** The read-back and reply code is shared with the link (`confirmReadBack`, `takeReply`). Letters to a colleague follow the same lifecycle, timeline and «نامهٔ بی‌پاسخ» gap as external ones (decisions/0089, 0090).

## Consequences
- A colleague without `clinical.draft` cannot open letters at all, so internal letters go to staff who work on patients.
- An in-app notice for a new letter waits for phase 8 (notifications). Until then «برای من» is the inbox.
