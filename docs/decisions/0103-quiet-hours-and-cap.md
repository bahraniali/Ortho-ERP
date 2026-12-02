# 0103 — Quiet hours, the daily cap and urgent notifications

- Date: 2026-10-31 (phase 8.3 «اعلان‌ها»)
- Status: accepted. The owner approved the design on 2026-10-31, with quiet hours from 22:00 to 08:00 that an urgent message passes and a cap of 3 messages a day per patient, and asked that every setting be the clinic's own.

## Decision
- **Per clinic.** Policy `notifications.limits` holds `quiet_from`, `quiet_to` and `daily_cap`. The default is 22, 8 and 3.
  - The same hour twice means no quiet hours.
  - A cap of 0 means no cap.
  - It is edited on «تنظیمات ← اعلان‌ها», beside the rules it limits, and is left out of «سیاست‌های مطب».
- **What they hold back.** The limits apply only to messages that leave the clinic app: Bale, SMS and the patient app's chat.
  - The clinic app's own «اعلان‌ها» always arrive.
  - During quiet hours a queued row waits and goes at the end of them.
  - A patient who already got the day's cap (Tehran day) waits for the next day. The count includes this engine's messages, the visit notices and the appointment reminders.
  - A row kept waiting longer than 24 hours is dropped as `stale`, like any other.
- **Urgent.** «فوری» is set per event in the clinic's rule. Its rows carry `urgent` and pass both quiet hours and the cap. Urgent rows are taken first. In «اعلان‌ها» they show the «فوری» badge.
- **When rows are written.** Installment notifications are now written at any hour. The fixed 09:00 of decisions/0102 is replaced by the clinic's quiet hours.

## Consequences
- Migration 0079 adds `notification_rules.urgent` and `notifications.urgent`.
- New route `settings.notifications.limits` (`settings.manage`).
- The worker reads each clinic's limits once per tick.
- The visit notices and reminders (decisions/0008–0009) count towards the cap but are not held back by it. They keep their own rules until they move onto the engine.
