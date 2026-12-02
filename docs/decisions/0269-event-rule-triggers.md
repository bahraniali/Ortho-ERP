# 0269 Automation rules on domain events

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 2.

## Decision
Three new «وقتی» for the clinic's rules, read from `domain_events`: «بیمار به نوبت نیامد» (optionally some visit
types), «پرداختی ثبت شد» (optionally from an amount), «درمانی شروع شد» (optionally some services). A missed visit's
rule task shares its reference with the `no_show.action` task, `appt:<id>:no_show`, on its first attempt, so the
policy and a rule together still leave one follow-up task per visit.
