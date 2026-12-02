# 0042 — Three build files, menu prefetch on touch, and page times from real devices

- Date: 2026-10-27 (owner's report «every page is slow the first time», and the owner's go the same
  day for the first group of speed work from the review «راه‌های افزایش سرعت صفحات»)
- Status: accepted

## Context
After 0029 the server answers a page in 2–8 ms and sends everything compressed over HTTP/2, yet the
staff found every page slow the first time. The build had split the client into about 100 tiny
files (one per page and one per Tabler icon); each first visit fetched several, one chained mobile
round trip at a time. Merging them (clinic 0.5.1) fixed the cause; what remained was one round trip
per tap and about 220 KB before the first page.

## Decision
- **Three build files** (client/src/lib/chunks.ts, used by vite.config.ts): `vendor` (libraries),
  `app` (daily screens and every shared component) and `setup` (settings, services, treatment
  processes, Ortho.ir's panel, the portal). The first page loads vendor and app; app.tsx fetches
  `setup` in the background once the page shows. First load 218 KB → 184 KB compressed.
- **Menu links prefetch on touch start** (client/src/lib/prefetch.ts): Inertia prefetches on mouse
  hover only, so a phone's tap gained nothing; the touch start now starts the visit, about 100 ms
  before the finger lifts. Kept five seconds only, because the calendar changes all day. Only on
  menu links: a patient link's GET is audited as `patient.viewed`, and a prefetch would record an
  opening that never happened; list rows also see touches from scrolling.
- **Instant answer to a tap**: the menu item whose visit is under way lights up (`data-loading`,
  app.css) instead of waiting for the next page.
- **A size limit in the build** (scripts/check-bundle-size.mjs, run by `npm run build`): the build
  fails when the first page needs over 220 KB compressed or the build has over 5 JS files. The
  slowness came from code splitting nobody saw grow; raise a limit only on purpose.
- **Page times from the staff's own devices** (client/src/lib/timing.ts →
  `POST /timings` → server/src/domain/system/pageTimings.ts): the time to the first page painted
  (`open`) and from a tap to the next page painted (`visit`), kept 15 minutes in memory and sent in
  Core's heartbeat as `page_open_p50_ms`, `page_open_p90_ms`, `page_visit_p50_ms`,
  `page_visit_p90_ms` and `page_timings_15m`; Core's app dashboard charts them over 90 days. No
  report means no number (never a 0). Only kind, duration and component name; pages over 3 s are
  logged by name (`slow page`) to find the screen that needs work.

Measured on a scratch clinic with mobile throttling (150 ms / 400 ms round trip, a finger held
100 ms): tap to next page 300 → 180 ms and 540 → 430 ms; cold open 2.5 → 2.3 s and 3.0 → 2.8 s.

## Not now
Service worker, HTTP/3, deferred props: after alpha, decided from the numbers above. Server-side
rendering, Preact, Early Hints and a CDN: more to maintain than they save.
