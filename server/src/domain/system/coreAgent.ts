/**
 * The clinic server's agent for Ortho Core (decisions/0030): one per server, started by the process
 * that runs the worker (the web process with RUN_WORKER=true, else `cli worker`).
 *
 * It wires the kit's agent (server/src/kit, a byte-for-byte copy of Core's kit) to the clinic:
 * heartbeats carry agentReport's checks and metrics, Core's settings go to coreSettings, update
 * orders to coreUpdates, and the root updater's progress is reported back every few seconds.
 *
 * Rules it guarantees: off (nothing started, nothing called) while ORTHO_CORE_AGENT_KEY is empty,
 * so the clinic then works exactly as before; never throws into the app (the kit's rule);
 * pull only, Core never calls the clinic (the servers are in Iran, owner's rule 2026-10-25).
 *
 * Never: log the key or a settings answer; install anything (coreUpdates hands packages to the
 * root updater).
 */
import { config } from '../../config.js';
import { startAgent, type Agent, type UpdateClient } from '../../connector/index.js';
import { logger } from '../../lib/logger.js';
import { agentChecks, agentMetrics } from './agentReport.js';
import { applyCoreSettings } from './coreSettings.js';
import { receiveUpdate, syncUpdateResult } from './coreUpdates.js';

/** How often the root updater's status file is read while the agent runs. */
const RESULT_SYNC_MS = 15_000;

/** What `startCoreAgent` takes; the defaults are production's. */
export interface CoreAgentOptions {
    /** The settings version `loadCachedCoreSettings` laid over `.env` at start, if any. */
    appliedSettingsVersion: number | null;
    intervalMs?: number;
    resultSyncMs?: number;
    /** Tests only. */
    fetchImpl?: typeof fetch;
}

/** A running agent; `stop()` ends the loop and the status reads. */
export interface CoreAgent {
    agent: Agent;
    stop(): Promise<void>;
}

/** Starts the agent when ORTHO_CORE_AGENT_KEY is set; returns null (and does nothing) when it is not. */
export function startCoreAgent(opts: CoreAgentOptions): CoreAgent | null {
    const { url, agentKey: key } = config.core;
    if (!key) return null;
    const client: UpdateClient = { coreUrl: url, appKey: key, logger, fetchImpl: opts.fetchImpl };
    const agent = startAgent({
        coreUrl: url,
        appKey: key,
        version: config.version,
        checks: agentChecks,
        metrics: () => agentMetrics(),
        onSettings: (values, version) => applyCoreSettings(values, version),
        onUpdate: (order) => receiveUpdate(order, client).then(() => undefined),
        appliedSettingsVersion: opts.appliedSettingsVersion ?? undefined,
        intervalMs: opts.intervalMs,
        logger,
        fetchImpl: opts.fetchImpl,
    });
    void syncUpdateResult(client);
    const timer = setInterval(() => void syncUpdateResult(client), opts.resultSyncMs ?? RESULT_SYNC_MS);
    timer.unref();
    logger.info({ core: url }, 'Ortho Core agent started');
    return {
        agent,
        async stop() {
            clearInterval(timer);
            await agent.stop();
        },
    };
}
