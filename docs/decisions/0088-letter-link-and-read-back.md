# 0088 — The recipient's secure link and read-back confirmation

- Date: 2026-10-31 (phase 6.3 «نامه و ارجاع»)
- Status: accepted. The owner's design (2026-10-27) asks for two things:
  - a secure letter, opened by the recipient with a code, as evidence they read the order;
  - a read-back confirmation where a template asks for one, so that 41 is never done for 14.
- The development team decided the following under the owner's go of 2026-10-31, and they are to review:
  - a link works for 30 days;
  - a code lasts 15 minutes and allows 5 tries;
  - a browser stays open for 12 hours after the right code;
  - the read-back is the teeth typed again, plus the recipient's name.

## Decision
- **Two ways to send** (`letters.send`, `method`): `print` (printed or handed over, as in 6.1) or `link`.
  - Sending by link gives the letter a random token (`domain/letters/access.ts`), kept sealed plus a keyed hash (migration 0067).
  - When the letter has the recipient's mobile, the link is texted from the clinic's wallet.
  - A refused SMS does not undo the sending: the letter's page shows the link to copy.
- **A letter to a colleague in the clinic is never sent by link**, because it stays inside the clinic (6.6).
- **Opening** `/l/<token>` without a code shows only the clinic's name and the code form, never the patient. The code is six digits and is never stored, only its keyed hash. It comes in one of two ways:
  - by SMS to the letter's recipient mobile, and to no other number;
  - read out by the clinic over the phone: «کد برای تلفن» on the letter's page shows it once (`letters.access_code`).
  - A new code voids the older ones, and each code works once.
  - The right code keeps this browser open for 12 hours (`session.letters`).
  - The first opening moves the letter from sent to opened and is audited `letter.opened`.
- **After the code**, the recipient sees what the clinic decided they may see, without the clinic's own fields such as the recipient's mobile:
  - the letter itself;
  - the request with every tooth in words and on the arch;
  - the attached documents, each served only if attached (`/l/<token>/documents/<id>`, audited `document.viewed`).
- **The read-back** (when the template asks for it) has three parts:
  - the recipient types the requested teeth again, in any order and in Persian or Latin digits;
  - they type their name;
  - they tick that they read the letter and will do just that.
  - Teeth that differ from the request are refused («شمارهٔ دندان‌ها با نامه یکی نیست»).
  - The confirmation moves the letter to acknowledged, keeps the name, and is audited `letter.acknowledged`.
  - The letter's page shows when it was opened and who confirmed.
- **Not built: access through an Ortho account.** Recipients do not sign in with an Ortho account, because the clinic has no «ورود با حساب ارتو» and no OIDC (docs/DEVELOPING.md). The link plus a code covers both external doctors and colleagues without an account.

## Consequences
- The external doctor's reply (6.4) uses the same opened browser.
- The lifecycle's opened and acknowledged steps feed the timeline (6.5).
