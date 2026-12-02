# 0289 A treatment's advice, sent after the visit by the app and SMS

- Date: 2026-11-09 (phase 2 of the owner's «one treatment page» plan)
- Status: accepted. Owner's decisions 2026-11-09 (Persian chat): advice texts («توصیه‌ها») belong to each
  treatment and are edited only on its page; the separate «الگوهای دستور درمان» page goes; every treatment may
  have advice, app or not (e.g. «مراقبت بعد از کشیدن دندان»); each advice has two independent switches «در اپ»
  and «پیامک»; the treatment has «به اپ بیمار وصل شود» with the app's treatment type; each visit picks its
  default advice; at the end of the session the doctor sends it as is, edited, with more or less, and the
  signature sends it. Builds on 0020 (patient instructions), 0063 (care from the signature), 0241 (stage
  instructions, replaced here) and 0287 (visits own their forms).

## Why
- Instruction templates lived on a settings page grouped by the patient app's treatment types, and each
  treatment's path picked some of them per stage. A tooth extraction, which has no app type, could not have
  advice at all, and patients without the app got nothing: the texts only reached the app's list.
- The visit is the moment the doctor knows what the patient needs to hear; a stage is a planning step.

## Decision
- **Advice belongs to the treatment** (`treatment_advice`, migration 0227, `domain/services/treatmentAdvice.ts`):
  title, text (up to 4000 characters), «در اپ» and «پیامک», in the treatment's order, at most 20. Edited on the
  treatment page's «ویزیت‌ها» tab (`Components/advice/TreatmentAdvice.tsx`), saved at once like doctors and
  insurance, never with the publish: it shapes the sessions signed from then on. Routes `services.advice.*`.
- **«به اپ بیمار وصل شود»** (`services.app_treatment_type`, route `services.app_link`): one of the app's types
  (ثابت، الاینر، نگهدارنده، متحرک کودکان). «در اپ» shows and counts only while the treatment is connected.
  The type is the default of «فعال کردن اپلیکیشن» for a patient of that treatment (`appTypeOfPatient`: their
  latest active connected treatment); `attachPatient` fills it in when the form sends none. Patients already
  in the app keep their own type; nothing about them changes.
- **Each visit picks its advice** (`visit_advice`, route `services.visit_advice`, by the visit's appointment
  type code), shown as «بعد از ویزیت» inside its card on «ویزیت‌ها».
- **At the end of the session** (`domain/clinical/visitAdvice.ts`, `Components/advice/SessionAdvice.tsx`):
  the card «توصیه‌های بعد از ویزیت» shows the visit's advice; the doctor edits the text for this patient, adds
  another advice of the treatment, removes one or switches a channel, and saves the list
  (`sessions.advice.update`, raises the session's version so a stale screen's signature is refused).
  `signSession` calls `sendVisitAdvice` once, in its transaction:
  - «در اپ» when the advice's switch is on, the treatment is connected and the patient is in the app: the text
    joins the patient's instruction list (never twice, the lab's cap of 20 kept) and, after the commit, the
    whole list goes to ORTHO Lab as before (`pushListToApp`);
  - «پیامک» when its switch is on: one SMS «<clinic>: <title>\n<text>» through the visit notices' outbox
    (`patient_notices` kind `advice`, channel `sms`) and the clinic's wallet in Ortho Core, sent right after
    the commit (`sendNoticesNow`) and otherwise by the worker; no wallet or no mobile is recorded instead;
  - a patient without the app gets only the SMS; with the app and both switches on, both (owner's choice);
  - an amendment's signature sends nothing again.
  What was sent is kept in `session_advice` with the text as sent and each channel's result, shown on the
  session's page; the patient's timeline lists the SMS as «توصیهٔ بعد از ویزیت (پیامک)». The page counts SMS
  parts (70 Persian characters, 67 per part when split) and warns when the text takes more than one.
- **The old page and the stage choices are gone**: route `settings.instructions`, its menu row, the stage
  column of «مسیر درمان» and the grant at a stage's completion. At start (`moveEveryClinicsTemplates`, after the
  paths are the treatments' own) each template not yet moved is copied into every treatment of its app type,
  a «همهٔ درمان‌ها» one into every treatment connected to the app; each stage choice becomes the advice of the
  visit that stage books (copying the template into that treatment if needed). Copies keep «در اپ» on and
  «پیامک» off. Moved rows are marked `moved_at`, so the copy runs once and never brings back what the clinic
  later deleted. The old tables stay (read only by this copy).
- **Existing treatments' app type**: migration 0227 gives each treatment the app type most of its patients in
  the app already have, else «ثابت» for `ortho_fixed` and «الاینر» for `ortho_aligner`; the starter connects
  those two for new clinics.
- The patient page's own list is unchanged; its «افزودن از …» now offers the advice of the patient's treatments.

## Decided by the development team under the owner's go 2026-11-09; to review
- A template whose app type no treatment has (e.g. «ریتینر» with no connected retainer treatment) is copied
  nowhere; it stays readable in the old table but no longer shows.
- A patient joining the app with no list of their own starts with all the «در اپ» advice of their active
  connected treatments (what the templates of their type gave before), not only one visit's.
- An advice SMS is not gated by the «اطلاع‌رسانی نوبت» policy (`notices.events`): the advice's own «پیامک»
  switch is the clinic's choice. There is no cap on its length beyond the 4000 characters; the page shows
  how many parts it takes. `patient_notices.text` became TEXT for it.
- Advice is for sessions with a treatment; a general session (walk-in without a treatment) proposes none.
- A failed delivery to the app is shown on the session («در اپ: نرسید»); the next save of the patient's list
  sends it whole again (0020). No task is left for it, unlike a signed action's care text (0063).
