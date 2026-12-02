# 0239 «میز کار» per role: the dashboard engine

- Date: 2026-11-07
- Status: accepted. Owner's request and go 2026-11-07 (proposal); phase 1 of 4.

## Context
«میز کار» was one page for everyone: today's visits, stages to book, open tasks and the setup card, with only
what a permission forbids hidden. The figures a doctor, the desk or the manager need first were already in the
clinic, spread over «امروز», «روز من», «کارکرد من», «شاخص‌ها», «صندوق استثناها», «کار لابراتوار» and the finance
page. The owner asked for one page per person, built on what each role needs: the doctor's patients, money and
lab; the manager's reports with AI analysis; the desk's tasks, bookings and lab. Case studies read for the
proposal: Dental Intelligence's Morning Huddle (tags on today's patients), Dentrix Ascend's goals beside the
previous period, Open Dental's per-user widgets, Epic Radar's components with per-role defaults.

## Decision (phase 1)
- **A widget registry on the server** (server/src/domain/dashboard/widgets.ts). Each widget has a title, a
  size, whether it comes with the page ("eager") or after it, whether it needs the full clinic (the `clinic`
  module), the permissions that open it and a loader that calls the domain function its own page uses. The
  dashboard computes no figure of its own, so it always agrees with the page behind it.
- **Order by role, content by permission.** `ROLE_LAYOUTS` gives each role its order; a widget the person's
  permissions do not open drops out, so a clinic that changes a role's permissions (decisions/0045) still gets a
  sensible page. Doctor: attention, my patients today, my lab, my earning, tasks. Desk: attention, today,
  tasks, to book, lab, till. Owner: setup, attention, KPIs, my day (when they treat), today, till, funnel, lab,
  doctors, tasks. Assistant and finance get shorter lists.
- **«نیاز به توجه»**: the person's exception queue (decisions/0084) plus what waits for them alone: patients
  waiting for this doctor, sessions to sign, lab work past its day (a doctor's own only), overdue installments.
- **Tags on today's patients** (domain/dashboard/patientTags.ts): medical alert, overdue installment, lab work
  not back or back, first visit; each only for whoever holds the permission of its subject.
- **Loading**: eager widgets (setup, attention, today, my day, tasks) come with the page and reload every two
  minutes while it is visible; the others are fetched by `GET /dashboard/widgets/:widget` (403 for a widget the
  person may not see, 404 for an unknown one) after the first paint. Their components live in
  Components/rare/LaterWidgets.tsx (the background file), and «راه‌اندازی مطب» and «حساب من» moved there too,
  so the first page stays within the 220 KB limit.
- A doctor sees only their own money (`my_earnings`); the clinic's figures need «دیدن شاخص‌ها» as before.

## Later phases (owner's cards 2026-11-07)
- Phase 2: the owner edits each role's layout, each person pins, hides and reorders (`dashboard_layouts`), goals
  for the KPIs.
- Phase 3: «تحلیل هوشمند» for whoever holds «دیدن شاخص‌ها» (owner's card «دسترسی شاخص‌ها»). A new Ortho Core
  service takes only aggregated, unnamed figures (doctors as «پزشک ۱، ۲»; never a patient's data), reaches the AI
  providers through a relay outside Iran (owner's card «درگاه واسط خارجی»), and is a Core module, free for a
  pilot and then charged per use from the clinic's wallet (owner's card «آزمایشی، بعد کیف پول»). Every number in
  an answer must be one of the figures sent, or that point is dropped.
- Phase 4: questions about the reports, answered only through the existing report functions (no generated SQL).

## Consequences
- A new widget is one registry entry and one component; its permission check is in the registry, tested in
  test/dashboard.test.ts and by routePermissions.test.ts.
- The setup card is now the `setup` widget (props.widgets) instead of `props.setup`.
