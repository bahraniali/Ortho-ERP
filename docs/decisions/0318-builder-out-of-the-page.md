# 0318 The path builder leaves the page; «نمای مسیر» is read-only, with a report before rebuilding a custom path

- Date: 2026-11-12 (owner's go on the panel's design: «فهرست جلسه‌ها تنها ویرایشگر مسیر است؛ بیلدر از UI خارج و موتور BPMS
  زیرش بماند»)
- Status: accepted. Builds on 0296 (generated or custom), 0297 (conditions), 0315–0317 (one list, its steps).

## Why
Since 0315–0317 the session list says visits, companions, lab work and staff tasks, each waiting or not. Two editors
of one path (the list and the diagram builder) disagreed by design: a builder edit made the path «مسیر سفارشی» and
the list stopped applying. The owner asked for one editor.

## Decision
1. **The treatment page no longer links to the builder.** «ویرایش مسیر» and «کپی از درمان دیگر» are gone from
   «نمای مسیر»; the page no longer loads the other treatments' paths (`path_sources`). The `processes.*` routes and
   `services.path.copy` stay on the server, unlinked from the treatment page, because the engine, the trial run and
   the publish impact still use the same code; nothing a running treatment depends on changes.
2. **«نمای مسیر» is a read-only rail** (TreatmentPath.tsx): each stage with its visit and duration, window, role and
   kit, phone and desktop alike.
3. **A custom path is never converted on its own.** Beside it the page shows what rebuilding it from its list would
   drop (`pathLosses`, domain/services/pathLosses.ts: stages the list has no step for, hand-made prerequisites, actions
   on entry or on an outcome, extra outcomes, a role, an alert window, a window counted from another stage), or that
   nothing would be lost. The owner then ticks the existing «با انتشار بعدی، مسیر دوباره از مرحله‌ها ساخته شود»
   (`rebuild_path`, 0296); treatments already running stay on their version.
4. The risk named in 0317 (a hand-made path whose only extra is a `create_task` on «done» now reads as a list) is
   accepted: the list says that task itself as a parallel «کار مطب», and regenerating gives back the same path.

## Later
«اجرای آزمایشی» on the list (the trial run needs the draft's generated path from the server) and the steps the owner
named for later (contract, consent, a decision after consultation, withdrawal at any step) are new row kinds or exits
on the list (0317), not builder features.
