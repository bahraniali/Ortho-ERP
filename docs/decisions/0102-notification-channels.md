# 0102 — Notification channels, the patient's choice and installment notifications

- Date: 2026-10-31 (phase 8.2 «اعلان‌ها»)
- Status: accepted. The owner approved the design on 2026-10-31: SMS and Bale through Core, the patient app, the bell in the clinic app, each patient's own choice, and every setting per clinic. The following were decided by the development team under the owner's go 2026-10-31; to review:
  - installments are the first patient events;
  - the patient hears 3 days before and 1 day after;
  - finance gets the overdue ones;
  - nothing is sent before 09:00;
  - the patient app's message goes into the patient's chat with the clinic.

## Decision
- **One row per recipient and channel.** `notifications.recipient` is `s:<staff>` or `p:<patient>`, so the once-per-key rule also holds for patients. A row has one of three channels:
  - `in_app`: «اعلان‌ها» in the clinic app, done when written;
  - `msg`: Bale or SMS through Ortho Core, from the clinic's wallet;
  - `app`: the patient app's chat with the clinic, through the lab.

  `msg` and `app` rows wait as `queued`.
- **Staff.** Staff always get `in_app`. When the clinic's rule ticks «با بله یا پیامک هم», staff also get the same text as `msg`.
- **The patient.** Only an event marked `patient` in the catalogue can reach the patient, and only when the clinic's rule sends to them. The channel is chosen this way:
  - the patient's own choice comes first, recorded by staff on the patient's form («اعلان‌ها به بیمار»): `app` or `message`;
  - otherwise the rule's channel applies: `auto` (the app, else Bale or SMS), `message` or `app`;
  - the app counts only while the patient uses it: attached, treatment not over, and the lab connected;
  - a patient who chose the app but left it gets a message instead;
  - a rule set to «فقط اپ بیمار» reaches nobody outside the app.
- **Wallet.** Bale and SMS rows are written only for a clinic with a connected wallet, because the wallet pays for them.
- **Staff and patient texts differ.** For a patient event, the clinic's editable text is the patient's message (first name, plan, amount, day). Staff read the catalogue's staff text, which carries the patient's full name.
- **Delivery.** The worker (`domain/notifications/delivery.ts`) handles queued rows as follows:
  - it claims each row (queued → sending) before sending it;
  - it sends `<clinic>: <title>` through Core with the key `notify-<id>`, or posts the title in the patient's app chat as the clinic's desk (`clinicLabActor`);
  - after an outage the row is retried, up to 20 attempts;
  - a row still unsent after 24 hours is dropped as `stale`;
  - when something is missing (no mobile, no wallet, not in the app) the row fails with that reason.
- **Installments** (`domain/payments/installmentNotices.ts`) apply to active plans with money left on an installment:
  - `installment.due` is sent when the day is within the rule's days (default 3);
  - `installment.overdue` is sent the rule's days after the day (default 1), and still up to 14 days late if the worker was down;
  - each installment is told once per event (`installment:<id>`), and never before 09:00 Tehran time.
- **Each clinic's own.** Through the same rule a clinic sets:
  - which events are on;
  - the channels;
  - the number of days;
  - the patient's text.

## Consequences
- Migration 0078 changes three tables:
  - `notification_rules` gains `to_patient`, `staff_message`, `patient_channel` and `param`;
  - `notifications` gains `patient_id`, `recipient`, `channel`, `status`, `attempts`, `sent_at` and `failure`, and the unique key becomes (clinic, recipient, channel, key);
  - `patients` gains `notify_channel`.
- Changing a rule to add a channel can deliver an event already told about once more, on that new channel. That is the event's first time on that channel.
- Phase 8.3 replaces the fixed 09:00 with each clinic's quiet hours and adds a daily cap.
