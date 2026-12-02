# 0089 — The recipient's reply, the health clearance form, and closing a letter

- Date: 2026-10-31 (phase 6.4 «نامه و ارجاع»)
- Status: accepted. The owner's design (2026-10-27) asks for the doctor's reply and for health clearance letters with a ready form. The development team decided the following under the owner's go of 2026-10-31, and they are to review (best with a dentist):
  - the form's three outcomes and its seven points;
  - one reply per letter;
  - a reason is required to close an unanswered letter.

## Decision
- **One reply, through the opened link** (`/l/<token>/reply`, after the code of decisions/0088). The reply follows the template's `reply_kind`:
  - `text`: a written answer;
  - `clearance`: the ready form;
  - `none`: the letter takes no reply.
  The reply is sealed, kept with the name the recipient gave, and never changed (it is evidence). A second answer needs a new letter. The letter moves to answered, audited `letter.answered`.
- **The clearance form** (domain/letters/replies.ts) has three outcomes:
  - «بلامانع»;
  - «با رعایت ملاحظات»;
  - «فعلاً منع درمان».

  It also has the points that change how a dentist treats, to tick:
  - antibiotic prophylaxis;
  - anticoagulants;
  - bisphosphonates;
  - uncontrolled diabetes;
  - allergies (drugs, nickel, latex);
  - a cardiac condition;
  - other.

  Every outcome except «بلامانع», and the point «other», needs a note, so the clinic knows what to do.
- **Closing** (`letters.close`) a sent letter that is answered or needs no reply closes at once. One still waiting for its reply closes only with a reason (e.g. the patient went elsewhere), so an unanswered referral never leaves the record silently. Audited `letter.closed`.
- The letter's page shows the reply and the closing; the recipient sees their reply on the link.

## Consequences
- Answered, closed and still-waiting letters are what the timeline and the completion gap of 6.5 read.
- Printed letters take no reply through the app. The clinic closes them with a reason, or after reading the paper reply, which goes into the documents.
