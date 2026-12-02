# 0059 — Clinical defaults in four layers, and the doctor's wire sequence

- Date: 2026-10-30 (phase 2.3 «جلسهٔ بالینی و اقدام‌ها»; the owner's go the same day)
- Status: accepted

## Context
The needs analysis the owner reviewed (2026-10-27) asks that each action's fields start filled, so
that most visits need a tap rather than a form. The values come from four layers, each lower one
overridden by the one above:

1. the system;
2. the clinic (for example, the bracket brand in stock);
3. each doctor (system, slot and the doctor's wire sequence, e.g. 014 NiTi → 016 NiTi → 16×22 NiTi →
   19×25 steel);
4. the patient's current state, so the next step is offered.

## Decision
- Layer 1 is an optional `default` on a catalogue field. A few are set in the starting catalogue:
  - arch form: ovoid;
  - bonding: direct;
  - elastics: 22 hours a day;
  - aligners: one set at a time, changed every 14 days.

  They are copied into each clinic's catalogue with it and checked against their field.
- Layers 2 and 3 live in `clinical_preferences` (migration 0047). There is one row for the clinic
  (`staff_id` NULL, kept unique through a generated `staff_key`) and one row per doctor. Each row
  holds defaults by action and field, and the doctor's row also holds the wire sequence (pairs of
  the `wire` action's material and size codes).
  - Saving checks the values against the clinic's published catalogue, treating every field as
    optional (`cleanDetails(…, { partial: true })`).
  - Reading puts the merged values through the published catalogue again, so an option that a later
    version dropped is ignored rather than offered.
- Layer 4 is computed, never stored. `mouthState` reads the treatment's recorded actions in order and
  works out:
  - the wire in each jaw;
  - the last elastic;
  - the last aligner set handed over.

  A debond empties a jaw. `sessionDefaults` turns that state into starting values:
  - «تعویض وایر» starts at the next wire in the doctor's sequence: for both jaws when they hold the
    same wire, otherwise for the upper jaw first;
  - «الاینر» starts at the next set.

  Off the sequence or past its end, nothing is suggested, so the doctor chooses.
- Signed actions only (phase 2.5) will feed layer 4. Until then every recorded action does.
- The session's doctor is the one whose preferences apply. When an assistant drafts, they still get
  that doctor's defaults.
- Pages:
  - «ترجیحات بالینی من» (`clinical_preferences.mine`, `clinical.draft`, for clinicians only, each
    their own);
  - «پیش‌فرض‌های بالینی مطب» (`clinical_preferences.clinic`, `services.manage`).

  Both are listed under Settings → درمان. Saving them is not audited, because they only prefill
  forms.

## Consequences
- These belong to phase 2.4, which uses the same state:
  - the visible «الان در دهان» panel;
  - «مثل دفعهٔ قبل»;
  - asking for confirmation when a step of the sequence is skipped;
  - offering only wires that fit the doctor's slot.
- A doctor editing another doctor's preferences is not offered yet. The owner can grant this later
  if it is needed.
