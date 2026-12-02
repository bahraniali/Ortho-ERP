/**
 * The sync loop (decisions/0362, contract §7): every SYNC_INTERVAL_SECONDS, separate from the minute worker so a
 * mirror stays seconds behind the clinic server.
 *
 * Responsible for: running the sync streams' steps in order (snapshot, push, commands, files: one call per stream
 * in `syncRound`) and the `sync` heartbeat.
 * Guarantees: never two rounds at once; one step's failure is logged and does not stop the steps after it; a
 * round does nothing on a server that does not sync, so the loop can run from start and still pick up a mode
 * changed later (activation) without a restart.
 * Never: run domain work of its own; each step decides itself whether it applies (primary, link state).
 */
import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';
import { syncsData } from '../edition/edition.js';
import { beat } from '../system/health.js';
import { pullCommands } from './commands.js';
import { pushFiles } from './files.js';
import { pushChanges } from './push.js';
import { runSnapshotStep } from './snapshot.js';

/** Runs one step, logging instead of throwing, so the next step still runs. */
async function step(name: string, fn: () => Promise<number>): Promise<number> {
    try {
        return await fn();
    } catch (err) {
        logger.error({ err, step: name }, 'sync step failed');
        return 0;
    }
}

/** One round of every sync step, then the `sync` heartbeat. Returns what each step did. No-op when not syncing. */
export async function syncRound(now = new Date()): Promise<Record<string, number>> {
    if (!syncsData()) return {};
    const snapshot = await step('snapshot', () => runSnapshotStep()); // ---- desktop: activate-cloud ----
    const pushed = await step('push', () => pushChanges(now));
    const commands = await step('commands', () => pullCommands()); // ---- desktop: commands ----
    const files = await step('files', () => pushFiles(20_000)); // ---- desktop: sync-files ----
    await beat('sync', now);
    return { snapshot, pushed, commands, files };
}

/** Starts the loop every SYNC_INTERVAL_SECONDS; returns a function that stops it. */
export function startSyncLoop(): () => void {
    let running = false;
    const t = setInterval(async () => {
        if (running) return;
        running = true;
        try {
            const r = await syncRound();
            if (Object.values(r).some(Boolean)) logger.info(r, 'sync round');
        } catch (err) {
            logger.error({ err }, 'sync round failed');
        } finally {
            running = false;
        }
    }, config.sync.intervalSeconds * 1000);
    t.unref();
    return () => clearInterval(t);
}
