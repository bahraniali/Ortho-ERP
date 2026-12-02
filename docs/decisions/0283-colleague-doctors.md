# 0283 «پزشکان همکار»: the doctors a clinic writes letters to

- Date: 2026-11-09
- Status: accepted. Owner's ask 2026-11-09: a list of colleague doctors in the letter settings so the «به:» fields
  are not typed each time, with doctors who use Ortho's apps searchable. Part 2 of the clinic appearance and
  letters work (decisions/0282).

## Decision
- `colleague_doctors` (migration 0222): name, specialty, city, mobile, office address, note and, when picked
  from Ortho.ir, the doctor's directory id. One list per clinic, kept by whoever writes letters
  (`clinical.draft`) at «پزشکان همکار» (route `colleagues.index`, linked from Settings and from the letter).
  Archived, never deleted.
- The list fills itself: the migration adds every doctor the clinic already wrote to, and sending a letter to an
  outside doctor adds them or marks them as written to now, filling a missing specialty or mobile
  (domain/letters/colleagues.ts `rememberRecipient`, inside the sending transaction).
- The letter's «به:» is a picker (Components/letters/RecipientPicker.tsx): the clinic's colleagues, most recently
  written to first, and from two typed letters the verified doctors of Ortho.ir's public directory, marked «ارتو»
  (`GET /api/v1/app/doctors?q`, which Ortho.ir opened to every person of the clinic app in its 4.0.1, its
  decisions/0037). Picking an Ortho.ir doctor saves them on the list; their mobile is not public, so it is typed once.
- When Ortho.ir is not connected or does not answer, the picker shows the clinic's own list and nothing else.

## Why
- Ortho.ir's directory, not Core's accounts: it holds only what the doctors chose to show publicly (owner's
  rule that private data never leaves its app); Core's list of people is not a directory.
- Only the typed words go to Ortho.ir, never a patient's details.
