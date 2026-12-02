# 0352 The lab's work status reaches the clinic at once

- Date: 2026-11-15 (owner's decision 2026-11-15: the lab's work status reaches the clinic right away; each change shows at
  once in the patient's file and in notifications). Details decided by the development team under the owner's go
  2026-11-15; to review. ORTHO Lab's side: its docs/decisions/0015.
- Status: accepted. Extends 0034 (lab desk), 0111 (lab readiness sync) and 0036 (recorded contracts).

## Context
`lab_orders` kept only an order's current state, refreshed by the worker every 30 minutes (0111), so the patient
summary's step line could show only the last sync. The real lab also answered its own states (`active`, `completed`),
which the step line, the board and the readiness rule do not know: with the real lab an order showed no step at all.

## Decision
- **The lab pushes.** ORTHO Lab calls `POST /api/lab/v1/case-status` (http/labEventsApi.ts) after each change of a case
  this clinic ordered, from its queue (never inside the lab user's save), with `{ event_id, case_id, code, status, step,
  reached_at }`. The token is the bridge's HS256 with the same shared secret (LAB_SECRET) but its own audience
  `ortho-clinic-lab` and the SHA-256 of the exact body, so it is never good on `/api/app/v1` and cannot carry another body.
- **Applied once, never backwards** (domain/lab/statusPush.ts, statusHistory.ts): the case is looked up only among the
  token's clinic's orders (else 404); the event id is unique per clinic (a repeat answers `duplicate`); every state is a
  `lab_order_steps` row (migration 0307) with when it was reached and its source (`push`, `sync`, `clinic`); an event
  older than a known state stays history only.
- **Told through the existing notifications**: a new `lab.step` event (the doctor who ordered and reception by default;
  each clinic can change it in «اعلان‌ها»); shipped or delivered also sends `lab.shipped` once per order, as the sync did.
  A change a clinic user caused with their own call (submit, documents, refresh) tells nobody.
- **The sync stays the fallback** and writes the history the same way. It now reads the lab's `order_status` (the case in
  the clinic's words, `GET /cases/:id` since lab 0015); for an older lab `completed` is delivered and an open case keeps
  the sent state the clinic knows (a draft becomes «ارسال‌شده»).
- **The step line** dates each done and current step («از …» on the current one); an order older than the history shows
  the last sync as before. Dates come only from recorded rows, never guessed.
- **Contract**: the clinic records its answers in server/test/fixtures/lab-status-contract.json (labStatusContract.test.ts);
  the lab keeps the identical docs/clinic-status-contract.json. The lab appended `case.detail.production` (with `since`)
  to lab-desk-contract.json.

## Release order
Either order works: a lab without the push leaves the sync working (now with the lab-state mapping); a lab that pushes to
a clinic without the route gets 404, ends the event and the sync carries the state. Ship the clinic first so the first
pushes land.
