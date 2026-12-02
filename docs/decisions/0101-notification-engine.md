# 0101 — The notification engine and each clinic's rules

- Date: 2026-10-31 (phase 8.1 «اعلان‌ها»)
- Status: accepted. The owner approved the team's design on 2026-10-31 (19:52Z) and asked that every tenant (clinic) can apply its own settings: «همین طرح را بساز اما هر مستاجر بتونه تنظیماتش رو اعمال کنه». Which events reach the bell first (the completion reminders) was decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- **One engine.** Every event goes the same way: the event, then this clinic's rule, then the recipients, then one row per person in `notifications`. `domain/notifications/notify.ts` `notify()` is the only way in.
- **Catalogue plus the clinic's changes.** `domain/notifications/events.ts` lists each event once, with:
  - its label and hint;
  - the words its title may use, written as `{word}`;
  - its default rule.

  A clinic stores only what it changed, in `notification_rules`. A new event therefore reaches every clinic with its default and needs no migration. «پیش‌فرض» deletes the clinic's row.
- **The rule.** Each rule says:
  - whether the event is on;
  - which staff roles hear of it;
  - whether the doctor the event names does too («پزشکِ همان مورد»);
  - the clinic's own title, if any.

  A title may use only its event's words, otherwise the rule is refused with 422. Each change is audited as `notifications.rule_saved`, with the rule before the change.
- **Recipients.** Recipients are the clinic's active staff in those roles, plus the named doctor when that doctor is this clinic's active staff. Each person is counted once.
- **Once per key.** `notify` writes in the caller's connection, so a notification exists only if the change it reports was committed. A `key` makes a repeat for the same person a no-op, because the worker runs every minute.
- **Own inbox.** «اعلان‌ها» lists each person's own notifications, newest 100. The rules for it:
  - opening a notification marks it read and leads only to a path inside the app;
  - another person's notification answers 404;
  - the menu shows the unread count, from one indexed count per page;
  - on phones the count shows as a bell in the header, so the bottom bar keeps its four items.
- **«آزمایشی برای من».** On the settings page this sends the manager the event's current title, so they see what their staff will get.
- **First events.** The completion engine's end-of-day reminder goes to the doctor, and its escalation goes to the owner role (decisions/0085). Both still make their task and now also reach the bell, under the key `task:<id>`.

## Consequences
- Migration 0077 adds `notification_rules` and `notifications`.
- New routes:
  - `notifications.index`, `notifications.open` and `notifications.read_all` are open to every staff member, because each person sees only their own;
  - `settings.notifications`, `.update` and `.test` need `settings.manage`.
- The shared prop `unreadNotifications` is added.
- Nothing leaves the clinic app yet. The next steps add more:
  - SMS, Bale and the patient app, with each patient's preferred channel (8.2);
  - quiet hours, a daily cap and priority (8.3);
  - new events (8.4).

  All of them are per-clinic settings on the same rule.
