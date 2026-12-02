# 0192 — Rules written in plain words, drafted by AI

- Date: 2026-11-01 (the work on «ساخت قیمت‌گذاری ۳ و ۴ و درمان عمومی», phase 7.4)
- Status: accepted. The owner chose «بله، با هوش مصنوعی» (2026-11-01): the sentence goes to an external AI
  service and comes back as a draft, saved only after a person confirms it. The details below were decided
  by the development team under the owner's go 2026-11-01; to review.

## Context
«کارهای خودکار» (decisions/0134) builds each rule from lists, which is exact but slow for a manager who
already knows the sentence they want: «اگر تا ۷ روز OPG نیاورد، منشی هر ۳ روز تماس بگیرد، حداکثر ۳ بار».

## Decision
- A box «با زبان خودتان بنویسید» on «کارهای خودکار» sends the sentence to `POST /automation/draft`
  (`automation.draft`, `processes.manage`, 20 per 10 minutes). domain/automation/plainWords.ts asks the
  model through the official Anthropic SDK for a draft and checks it with the runner's own
  `definitionSchema`; the draft opens in the usual editor, marked as an AI draft, and is saved only with
  the editor's «ذخیره» (`automation.store`). Nothing is ever saved or run from the model's answer.
- Only the sentence and the clinic's words (triggers, roles, document kinds, medical-history questions,
  appointment types, processes and stages) are sent: never a patient's record. A sentence with seven or
  more digits in a row (a mobile or national code) is refused before sending.
- When the model does not understand, its short question is shown under the box.
- Configuration in the server's .env: `AI_API_KEY` (empty = the box is hidden), `AI_BASE_URL` for a relay
  (the server is in Iran), `AI_MODEL` (the provider's current model by default, with server-side fallbacks).
- Each draft is audited `automation.drafted` with the trigger kind only, never the sentence.

## Consequences
- The rule language stays the single source: a draft the runner could not run never reaches the editor.
- The key is a server secret, not a Core setting yet; if several clinics' servers need it, Core can hand it
  out later like the other settings.
