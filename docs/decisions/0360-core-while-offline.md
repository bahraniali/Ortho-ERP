# 0360 Ortho Core while the clinic server is offline

- Date: 2026-11-07
- Status: accepted. Owner's decisions 2026-11-07 (packages and modules valid 14 days offline, then a warning
  but never a block; messages queue and send later); the rest decided by the development team under the owner's go
  2026-11-07; to review. Part of the desktop edition (decisions/0357, contract docs/desktop/contract.md §9).

## Context
A desktop clinic server must keep working with no internet. Only SMS, the wallet, packages/modules and updates
talk to Ortho Core. Before this change a clinic server that restarted offline forgot Core's modules (they lived
in memory), every call to Core waited its 10 s timeout, a reminder or notice failed and was retried by each
caller until it went stale, and live-only pages (the lab, Ortho.ir's panel, AI, top-up) failed after a timeout.

## Decision
- **Reachability** (`domain/system/connectivity.ts`): `coreReachable()` asks Core's `/up` (no credentials) and
  remembers the answer a minute; every `callCore` reports what it saw. Any HTTP answer is "reachable". On the
  desktop edition `callCore` fails at once while Core is known unreachable, so pages and worker ticks never wait
  for the timeout (the cloud keeps today's behaviour). A call that ran out of its own shorter or longer
  timeout (AI's draft and status check) does not count as "unreachable": Core was slow, not gone.
- **Kept answers** (`domain/system/coreCache.ts`, table `core_cache`, migration 0310): `cachedCore(key, clinicId,
  fetch)` asks Core and keeps the answer, or returns the last kept one when Core does not answer or this server
  is a mirror. Keys: `modules:<account>` (filed under the clinic whose wallet it is) and `plans` (the packages on
  sale, the same for every clinic, `clinic_id` NULL). Past `CORE_CACHE_VALID_DAYS` (14) the answer is still used,
  marked `stale`; «ماژول‌ها» and «بسته‌ها» say how old it is and warn once it is stale. Subscriptions were
  already copied locally (`clinic_subscriptions`). The wallet balance is never cached (money is shown live or not
  at all). The worker step `refreshCoreCache()` refreshes rows older than an hour, 50 accounts a tick.
- **Messages** (`messaging/core.ts`, `messaging/coreOutbox.ts`, table `core_outbox`): on the desktop edition,
  when Core cannot be reached, `sendClinicMessage` seals the message into `core_outbox` under the idempotency key
  it would have used (`clinic-<id>-<key>`) and answers `status: 'queued'` (id `outbox-<n>`, balance null), so
  reminders, notices, notifications and letter links count as handed over. The worker step
  `sendQueuedCoreMessages()` sends due rows with that same key (Core charges once), backs off on Core's own
  errors and gives up a row 24 hours old (`failed`, "stale"), the rule notices already had: a visit message that
  late would mislead. Codes (signature and letter-access codes) are `urgent` and never queued: the caller still
  learns at once that the code was not sent. Only Core's "no answer" queues; a refusal (no balance, 4xx) fails
  as before. The cloud edition never queues.
- **Live-only pages** (`http/needsInternet.ts`): `needsInternet` on the lab's routes, the patient-app routes
  that call the lab (including the app desk: «کارهای مانده», messages, emergencies, photo review), Ortho.ir's panel and its settings, the AI rule draft, wallet connect and top-up, and buying
  modules or packages. On a desktop where Core does not answer a page shows the Error page with «این بخش به
  اینترنت نیاز دارد» (503), a form goes back with it as its error, JSON gets 503 `{message}`. Core's reachability
  stands for "the internet": every live service is reached the same way and Core is the one the server always
  knows. The cloud edition is never stopped.
- The edition module is the contract's stub (Appendix A) until the edition stream merges.

## Consequences
- A desktop clinic restarted without internet keeps its modules and the packages on sale; clinic work never
  waits on Core.
- A message queued offline arrives when the internet returns, within 24 hours, charged once. Its caller
  (reminder, notice, notification) already recorded it as handed over (`core_message_id` `outbox-<n>`); if
  Core later refuses it (no balance) or it goes stale, only the `core_outbox` row says so (`failed`).
- The lab's or Ortho.ir's own outage while Core answers still shows those pages' own errors (unchanged).
- `core_outbox` is excluded from sync (writer-only); `core_cache` is captured, so a mirror reads the same answers.
