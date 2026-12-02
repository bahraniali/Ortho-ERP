# 0060 — The session entry page: what is in the mouth, same as last time, templates, the arch, the sentence

- Date: 2026-10-30 (phase 2.4 «جلسهٔ بالینی و اقدام‌ها»; the owner's go the same day)
- Status: accepted

## Context
The needs analysis the owner reviewed (2026-10-27) asks for entry that takes the least time and avoids
mistakes. Its alpha list:
- a point-of-sale base;
- «مقدار دفعهٔ قبل» (the previous visit's value);
- session templates;
- only compatible options;
- the arch chart;
- undo instead of confirm dialogs, with a small confirmation only for the unusual, such as skipping
  two steps of the wire order;
- an automatic Persian sentence per action.

## Decision
- **«الان در دهان»** is a panel at the top of the session page, built from `mouthState`
  (decisions/0059). It shows each jaw's wire, the last elastic and the aligner set. The bracket slot of
  the patient's last bonding is now part of the state.
- **Picking actions.** Picking an action, a template or «مثل دفعهٔ قبل» stages forms on the page.
  Each form starts with the four-layer defaults; a template's own values override them. One tap saves
  everything staged through `addActions` (`sessions.actions.batch`): all or nothing, one version bump,
  and errors keyed `actions.<n>.…` so each form shows its own. Removing a staged form is the undo.
  Saved actions keep their delete button while the session is a draft.
- **«مثل دفعهٔ قبل»** stages the actions of the patient's latest earlier session for the same
  treatment (`previousSession`). They are read through today's catalogue, so an action or option the
  clinic has since switched off is left out. The doctor's «قدم بعدی» is the wire default itself: the
  next wire in the sequence.
- **Templates** live in the clinic's or a doctor's preferences (`templates`, up to 20, each up to 10
  actions). They hold only the values they fix. A template's «تعویض وایر» therefore still takes the
  next wire. The doctor's and the clinic's templates are offered together. They are edited on the two
  preferences pages.
- **Whose preferences.** A walk-in names no doctor, so a session opened for a treatment takes the
  treatment's doctor. That doctor's defaults and templates then apply.
- **Only options that fit.** `optionLimits` hides the 19×25 and 21×25 wires when the slot is 0.018.
  The slot is the patient's last bonding, else the doctor's usual one. Only the starting codes are
  known, so a clinic's own options are never hidden. The server still accepts a hidden option,
  because the form guides and does not forbid: a doctor may have a reason.
- **Wire jumps.** Saving a wire more than one step ahead in the doctor's sequence asks for one
  confirmation. Nothing else asks.
- **The arch.** The tooth picker places teeth on two half-ellipses as the doctor faces the patient,
  the patient's right on the screen's left. Positions are percentages, so it scales to a phone.
- **The Persian sentence.** `domain/clinical/sentence.ts` gives each starting action a sentence, e.g.
  «سیم 016 NiTi برای فک بالا گذاشته شد، قوس بیضی.».
  - Words come from the action's own catalogue version, and empty fields are left out.
  - Elastics use the clinic's own name for them.
  - A clinic's own actions, or a starting action missing a required field, read as «label: values».
  - The sentence is only a reading; the structured details stay the record.

## Consequences
- These belong to later steps, and they all use `actionSentence`:
  - the timeline (phase 3);
  - letters (phase 6);
  - the end-of-treatment report.
- Barcode scanning and voice stay after alpha, as the needs analysis said.
