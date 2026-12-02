# 0090 — Letters on the timeline, and an unanswered letter as a completion gap

- Date: 2026-10-31 (phase 6.5 «نامه و ارجاع»)
- Status: accepted. The owner's design (2026-10-27) asks for two things: the letter appears on the timeline, and an unanswered letter is a completion gap. The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - a letter becomes a gap after 14 days without its reply;
  - the gap goes to the letter's doctor and to non-doctors who draft.

## Decision
- **Timeline** (domain/patients/timeline.ts, `letterEvents`): each step of a sent letter is its own line, so the record shows exactly when the recipient saw the order. The steps are:
  - sent (how, and by whom);
  - opened;
  - read back and confirmed (with the recipient's name);
  - answered;
  - closed.

  Drafts and cancelled drafts never went anywhere and are left out. A letter closed without its reply warns and shows the reason. Each line links to the letter. Letters show only for people who may open them (`clinical.draft`), as the letter pages require.
- **Completion gap** «نامهٔ بی‌پاسخ» (`letter_unanswered` in domain/completion/gaps.ts). It counts a sent letter that:
  - waits for a reply (`reply_kind` not none);
  - got none in LETTER_WAIT_DAYS (14);
  - is still open.

  Like an unrecorded visit, it belongs to the letter's doctor and to non-doctors who draft (the assistant who follows up). It is filled by getting the reply, or by closing the letter with a reason (decisions/0089). «مورد ندارد» and «بعداً» work as for every gap.
- **On by default**, in the `completion.gaps` policy. A clinic that saved its own list before this change adds it in Settings.

## Consequences
- An unanswered referral can no longer be forgotten: it stays on «تکمیل پرونده» until someone gets the answer or records why there is none.
