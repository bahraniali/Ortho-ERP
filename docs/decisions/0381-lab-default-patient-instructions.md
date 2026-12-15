# 0381 — A lab order's patient starts with the lab's instructions

- Date: 2026-12-15 (owner's ask before the launch release: «کلینیک طرح درمان پیش‌فرض رو از لابراتوار [می‌گیرد]، مخصوص درمان‌هایی که از لابراتوار می‌آید»)
- Status: accepted; the reading (texts written per service by the lab team) to review with the owner. Pairs with ORTHO Lab's decisions/0018.

## Context
A patient's instruction list (decisions/0020) starts from the «در اپ» advice of the clinic's own treatments
(decisions/0289). A lab doctor's clinic (0035, 0380) starts no clinic treatment, so its patients joined the app with an
empty list, although the lab knows what an aligner or retainer patient needs.

## Decision
ORTHO Lab keeps default patient instructions per service, written by the lab team. When the clinic attaches a lab
order's patient and sends no list, the lab gives the patient those defaults and answers with them;
`adoptLabStartingList` (domain/app/instructions.ts) keeps the answered list here, so the clinic shows what the patient
reads and the doctor edits it as any other list. A list the clinic sent always wins.

## Consequences
- An older lab that does not answer with `instructions` changes nothing here.
- A case ordered after the patient joined the app does not change the list.
