# 0377 One worker at a time: a MariaDB leader lock

- Date: 2026-11-30 (owner's ask 2026-11-30 to set up our own servers; server design ops/server-design-2026-11-17.md
  §7.1 step 6 and §10 item 4).
- Status: accepted; built by the development team under the owner's go 2026-11-30.

## Decision
The worker's tick runs only in the process that holds the named lock `ortho_clinic_worker:<database>`
(domain/system/leaderLock.ts, used by `startWorker`). The lock is taken with `GET_LOCK(name, 0)` on a connection of
its own, outside the pool; each tick first asks the database whether this connection still holds it
(`IS_USED_LOCK(name) = CONNECTION_ID()`), and a follower tries again at its next tick. Stopping the worker waits for
the tick in flight, then releases the lock, so the next process leads within one interval.

Why: a blue-green update (decisions/0379) runs the old and the new version together for a few minutes, and `cli
worker` can run beside a web process whose RUN_WORKER was left on. Two ticking workers would send every reminder,
notice and instalment message twice.

## Not covered
The Core agent and the desktop sync loop still run in each process that starts them: two agents for a few minutes
send two heartbeats (harmless); the sync loop belongs to the desktop edition, which has no blue-green.
