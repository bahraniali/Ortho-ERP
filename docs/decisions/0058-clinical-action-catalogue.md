# 0058 — The clinical action catalogue

- Date: 2026-10-30 (phase 2.2 «جلسهٔ بالینی و اقدام‌ها»; the owner's go the same day)
- Status: accepted

## Context
Phase 2.1 gave each visit a session, but its actions were free text. The needs analysis the owner
reviewed (2026-10-27, «اقدامات بالینی هر جلسه») lists the orthodontic actions and the fields each
needs, asks that they be filled with taps rather than typing, that a clinic may add actions and
options, and that a recorded action stay a medical record.

## Decision
- `domain/clinical/catalogue.ts` defines an action as a code, a label, an on/off switch and up to 20
  fields. A field is one of seven kinds: one choice, several choices, number (bounds, step, unit),
  short text, long text, jaw, or teeth.
- Teeth are FDI numbers, permanent 11–48 and primary 51–85, as the lab and dental letters use them.
  A teeth field may cap how many teeth one action names (a mini-screw sits between two).
- The starting catalogue has twelve actions: note, bonding, rebond, band, wire, elastic, chain/coil,
  IPR, mini-screw, aligner, debond and retainer, and exam and hygiene. They follow the needs
  analysis. IPR names a gap by the teeth on both sides of it, with one amount per action; gaps with
  different amounts are separate actions, which keeps entry quick.
- `note` (free text, field `text`) cannot be removed. A session can always record what the catalogue
  does not name, and phase 2.1's actions are notes.
- `domain/clinical/catalogueStore.ts` stores one catalogue per clinic in versions, like services and
  processes:
  - only a draft changes;
  - publishing retires the previous version but never deletes it;
  - a clinic's first read creates version 1 from the starting catalogue, through an INSERT IGNORE on
    the (clinic, version) key. Existing and new clinics therefore need no seeding.
- Each action records its `catalogue_id`, so an action reads with the labels it was written with even
  after the clinic renames or switches off that action.
- Details store option codes, never labels. A code, once published, keeps its meaning: the editor
  locks a published action's code, and its hint asks not to recode a recorded option.
- `addAction` accepts only an enabled action of the published version, and checks its details
  through `cleanDetails`.
- Until phase 2.4 writes the Persian sentence, an action reads as «label: value، value». Numbers and
  teeth carry their field's label.
- Editing is on the page «اقدام‌های بالینی» (`clinical_actions.*`, Settings → درمان), under
  `services.manage`, because the catalogue belongs with the clinic's services. Publishing is
  audited as `action_catalogue.published`.
- The session page offers the enabled actions as cards. It shows each action's fields as cards, an
  FDI tooth grid (the patient's right on the screen's left; primary teeth behind a switch) and number
  boxes with their unit.

## Consequences
- These belong to later steps:
  - offering only options that fit, such as no 19×25 wire on a 0.018 slot (needs the doctor's slot
    from 2.3);
  - «الان در دهان» and «مثل دفعهٔ قبل»;
  - session templates;
  - the arch drawing;
  - the Persian sentence.
  The catalogue's shape does not change for them.
- Letters (phase 6) reuse the same catalogue for their request block.
