# 0201 — Letters are built from the requested work

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 5)
- Status: accepted. Owner 2026-11-01: a letter's text came from a template that could name other work than
  the one requested (an extraction template, a restoration asked); the text must come from the requested
  work, the template is only a frame, work for several specialties makes several letters, and the print
  should look like ORTHO Lab's «دستورهای کلینیکی» with one signature and no internal code.

## Decision
- «نامه» on the patient page opens on «درخواست کار از همکار»: teeth are tapped on the arch first, then
  the work for them (Components/letters/WorkPicker.tsx); work without teeth is a chip. Teeth the tooth
  chart marks «برای کشیدن» start as an extraction, carious or fractured ones as a restoration.
  «نامهٔ دیگر» keeps the templates that ask for no work (opinion, clearance, report, internal).
- The server splits the work by specialty (domain/letters/requests.ts `splitRequest`), one draft each,
  addressed to that specialty, each holding only its own items; a free note joins every letter.
  Routing (decided by the development team under the owner's go 2026-11-01; to review): extraction, exposure,
  mini-screw and frenectomy → surgery; endodontics → endodontist; restoration and scaling → general
  dentist; «ارزیابی و نظر» → an opinion request. Extraction alone keeps its own template (read-back on).
- Templates are frames: «{کار}» in a subject or body is the request's work in words, filled whenever the
  letter is shown and fixed into the text when it is sent; a referral cannot be sent without a request.
  The starter templates were rewritten this way and no longer sign the body; clinics' own saved versions
  are kept as they are (never rewritten), and «الگوهای نامه» lists «{کار}» among the placeholders.
- The printed page: clinic and letter number/date at the top, recipient, patient and treatment, the
  body, the work beside the arch (the lab's violet for the asked teeth), one signature block for the
  signing doctor; the template's code is no longer printed.
