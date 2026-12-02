# 0096 — Stock leaves at the doctor's signature

- Date: 2026-10-31 (phase 7.4 «انبار»)
- Status: accepted. The design is the owner's (2026-10-27):
  - stock leaves by the most precise source: a clinical action's field, then a default kit, then «مصرف امروز» by hand;
  - nothing is counted twice.
  The moment was adapted when the clinic alpha was planned (2026-10-30): stock leaves at the doctor's signature, not at «ویزیت انجام شد». The rule shapes (per tooth, per jaw, up to three conditions) and kits per appointment type were decided by the development team under the owner's go of 2026-10-31 and are to review.

## Decision
- **When.** Stock leaves when the doctor signs the session (decisions/0061). Only the signature says what was really done. A draft takes nothing.
- **Action rules («مصرف خودکار»).** A rule names an action of the catalogue and, optionally, up to three field values (bracket: metal). It takes an item:
  - a fixed number;
  - per tooth the action names (one bracket per bonded tooth);
  - or per jaw (one wire per jaw).
  Rules match the action's code, so they keep working across catalogue versions. Only choice fields can be conditions, because their values are fixed codes, never free text.
- **Kits.** A rule may instead name an appointment type: every signed session of such a visit takes the item, unless an action rule of the same session already took that item. That is the "no double count" rule. The owner's phrase was a "default kit per BPMS stage/appointment type"; the appointment type is used, because a visit always has one and booking already plans by it (decisions/0054).
- **By hand.**
  - «مصرف امروز» on the session adds what the chair used beyond the rules. It is always added on top.
  - «ثبت مصرف» on «انبار» takes stock outside any session, with what it was for.
- **Reconciled, never appended blindly.** On each signature (the first one or an amendment's), and when a signed session's hand entries change, `reconcileSession` compares what the session should have taken with the moves already written for it. Only the difference is written:
  - `use` for more, first to expire first;
  - `use_return` for less, back at the moving-average cost.
  An amended session therefore ends with the stock its final text implies.
- **Where from.** Stock leaves from the item's own place, else the clinic's first active place.

## Consequences
- Migration 0072 adds `usage_rules` and `session_usage_extras`.
- `signSession` calls `reconcileSession` in its transaction, so a signature and its stock land together or not at all.
- The rules page is `inventory.manage`. Hand entries are `inventory.use`.
- Critical items of a kit are checked at booking in 7.6. Material costs per doctor and treatment are 7.8.
