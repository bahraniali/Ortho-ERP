# 0029 — Compressed responses, quiet sessions and the indexes the pages need

- Date: 2026-10-25 (the owner's go to build the roadmap, 2026-10-25; measured on a scratch clinic
  with 4,000 patients and 30,000 appointments)
- Status: accepted

## Context
Clinics sit on Iranian mobile networks, often slow. The 2026-10-25 measurement found:
- nothing was compressed: the main script is 447 KB, a dashboard visit 62 KB of JSON, the first
  page 114 KB of HTML;
- every response sent two cookies and wrote the session row (`rolling: true` meant an UPDATE of
  `web_sessions` per request, and remembering the last page for `back()` an INSERT … ON DUPLICATE
  per navigation): 619 session writes for 619 page views;
- one page read the same `clinics` row up to three times (`needsModule`, the shared `modules` and
  `coreBilling` props) and the patient page more;
- the finance screen, the reminder worker, booking expiry, the dashboard's treatment count and the
  monthly app-usage sweep read whole tables (no index on what they filter by); the dashboard read
  `appointment_types` once per stage waiting for a visit (N+1).

## Decision
- **Compression without a dependency** (ported from ORTHO Lab, `server/src/http/compress.ts`):
  `scripts/precompress.mjs` writes `.br` and `.gz` copies of the built JS, CSS, SVG and JSON at
  build time; the server sends the copy the browser accepts. Pages and Inertia/JSON answers over
  1,400 bytes are compressed as sent (brotli quality 5, else gzip 6). Downloads and patient files
  are never compressed on the fly. The page already preloads its own chunk and the three main
  Bonyade Koodak weights.
- **Sessions are refreshed at most every five minutes** (`SESSION_REFRESH_MS`, http/app.ts):
  `rolling` is off; when the last refresh (`session.refreshedAt`) is five minutes old the request
  marks the session, which saves the row with a new expiry and re-sends the cookie. The store's
  `touch` writes nothing. A session therefore ends at most five minutes earlier than "lifetime
  after the last request", never later, so expiry is not weakened.
- **The XSRF-TOKEN cookie is sent only when needed:** when the browser lacks it or holds another
  token, at every session refresh (so it never dies before the session) and at sign-in and
  sign-out (new token). The CSRF check itself is unchanged: every non-GET must send the session's
  token in a header (or `_token`), compared in constant time; 419 otherwise.
- **`back()` uses the Referer**, else its fallback. The session no longer stores the last page:
  that made every navigation a session write, and browsers send a same-origin Referer on Inertia
  visits and form posts (Referrer-Policy `same-origin`).
- **One read of the clinic per request** (`http/requestClinic.ts`): the module columns are read
  once and kept in `res.locals` for `needsModule`, the controllers and the shared props.
- **Indexes (migration 0026):** `appointments (clinic_id, status, starts_at)` for the finance
  screen and the reminder worker; `appointments (status, hold_expires_at, payment_due_at)` for
  booking expiry across clinics; `patient_treatments (clinic_id, status)` for the dashboard count;
  `patients (app_account_id, app_finished_at)` for the app-usage sweep.
- **The app-usage sweep runs once a month** (first worker tick of a month, and after a restart):
  within a month, access is noted when it is given (`noteActive`).

## Consequences
- A release is about a third larger on disk (the .br/.gz copies); the browser downloads about a
  quarter of what it did. A reverse proxy in front must not strip `Content-Encoding`; one that
  compresses again leaves already-encoded answers alone.
- A test that sets up app access behind the app's back within one month calls
  `resetAppUsageSweep()` (test/world.ts does it with every fresh database).
- Code that changes the clinic's modules and renders a page in the same request calls
  `forgetRequestClinic(req)`; today every such change redirects.
- Numbers before and after are in docs/progress.md (2026-10-25, "fast and lean").
