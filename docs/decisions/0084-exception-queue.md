# 0084 — «صندوق استثناها»: one queue of what the automation could not finish

- Date: 2026-10-31 (phase 5.3 «موتور تکمیل پرونده»)
- Status: accepted. From the automation report (2026-10-24, wave 1 «صندوق کار امروز») and the owner's go of 2026-10-31. The development team decided the following under that go, and they are to review:
  - the eight sources;
  - "urgent" means a source that costs a visit or money today if left;
  - the two-day window for unconfirmed visits and freed slots;
  - the seven-day window for failed messages.

## Decision
- **Sources** (domain/completion/exceptions.ts). Each source is shown only to a person who holds its permission, and only when it has something in it:
  - card transfers waiting for a check (`payments.review`, urgent);
  - visits of the next two days the patient has not confirmed (`appointments.manage`, urgent when one is tomorrow);
  - visits held for a payment (`appointments.manage`, urgent when the deadline is within a day);
  - freed slots of the next days with no open offer (`appointments.manage`);
  - visit messages that failed or were skipped in the last seven days (`appointments.manage`);
  - receipt pictures not yet recorded (`payments.record`);
  - unfiled scans (`patients.manage`);
  - the person's overdue tasks (`tasks.view`).
- **Nothing is stored.** The queue is read from the records each time. An item leaves once it is handled on its own screen, and every source links to that screen.
- **Order.** Urgent sources come first, then the larger ones. Each source spells out its first three items.
- **Route.** `exceptions`, open to all staff: the sources check their own permissions.

## Consequences
- A new source is one finder and one line in `SOURCES`.
- The queue reads only. It never confirms, files or pays anything itself.
