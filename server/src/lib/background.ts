/**
 * Work a request starts and does not wait for: calls to Ortho Core or the lab made after a commit, whose rows the
 * worker sends anyway if this attempt does not finish (review 2026-11-15: signing a session waited up to 15 s on the
 * lab and 10 s per SMS on Core). Guarantees: a failure is logged, never thrown into the request or left unhandled;
 * `backgroundSettled` waits for everything started, for a graceful shutdown and for tests.
 * Must never hold the only copy of work that matters: what it does has to be queued in the database first.
 */
import { logger } from './logger.js';

const running = new Set<Promise<void>>();

/**
 * Start `work` now without awaiting it. `what` names it in the log line when it fails (no patient data, no secrets).
 * Side effects: whatever `work` does; an error is logged at `error` level.
 */
export function inBackground(what: string, work: () => Promise<unknown>): void {
    const done = Promise.resolve()
        .then(work)
        .then(
            () => undefined,
            (err: unknown) => logger.error({ err, what }, 'background work failed'),
        )
        .finally(() => running.delete(done));
    running.add(done);
}

/** Resolves once every background work started so far (and any it started in turn) has finished. Never rejects. */
export async function backgroundSettled(): Promise<void> {
    while (running.size) await Promise.all([...running]);
}
