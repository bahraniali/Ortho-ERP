# 0237 Server-Timing and the slow-request log

- Date: 2026-11-06
- Status: accepted. Decided by the development team under the owner's go 2026-11-06; to review.

## Context
The request context already summed each request's database time and query count (`dbMs`, `dbQueries` in
server/src/lib/context.ts, fed by the Kysely log hook), but nothing reported them. A slow screen or a query per
row of a list (N+1) could only be found by guessing.

## Decision
- **Server-Timing** (server/src/http/timing.ts): `app;dur=<ms>, db;dur=<ms>;desc="<n> queries"`, set when the
  headers are written (`res.writeHead`), so pages, the compression wrapper, downloads and the SSE stream all carry
  it; a stream's value covers only the time before its first byte. `app` runs from the context middleware in
  app.ts (it includes loading the signed-in user, not the session load, body parsing or CSRF). `db` is the sum of
  every query's time, so concurrent queries can make it larger than `app`.
- **Only signed-in staff, only while `SERVER_TIMING` is on** (config.serverTiming; default on, off in
  production). Why: staff sign-in and the portal's code form run more queries when the mobile is known
  (domain/identity/otp.ts), so a query count sent to a guest would tell a stranger whether a number belongs to a
  patient or staff member, which those forms promise not to reveal (review of 2026-11-06). Guests and portal
  patients never get the header; the operator turns it on in production only to look at a problem.
- **Slow-request log**: one pino line at info, message `slow request`, with `route`, `status`, `ms`, `dbMs`,
  `queries`, when a request took over 500 ms (a delay a person notices on a page change) or ran over 50 queries
  (no screen needs that many; it is almost always N+1). Always on: it stays on the server. `route` is the
  registered route name, else its pattern, else `<METHOD> (no route)`; never the concrete URL or query string,
  which can hold ids or tokens. Streams (`text/event-stream`) are not logged: they stay open by design.
- Requests answered before the context middleware (/health, /up, assets, the signed APIs) are not timed.

## Decided by the development team under the owner's go 2026-11-06; to review
- The thresholds (500 ms, 50 queries), to set again from real traffic.
- `SERVER_TIMING` off by default in production.
