/**
 * Whether Ortho Core can be reached from this server (desktop edition, decisions/0360).
 *
 * Responsible for: one cheap probe of Core's `/up`, remembered for a minute, and the answers every
 * call to Core gives on the way (messaging/core.ts reports them through `noteCoreAnswer`), so a
 * clinic server that lost the internet learns it once instead of waiting ten seconds on each call.
 *
 * Rules it guarantees:
 * - any HTTP answer counts as reachable (Core's own refusal is not a network problem); only no
 *   answer within PROBE_TIMEOUT_MS counts as unreachable;
 * - at most one probe at a time, and none while the last answer is younger than REMEMBER_MS.
 * Never: send credentials or clinic data in the probe, or throw.
 */
import { config } from '../../config.js';

/** How long one answer stands (contract §9: cached 60 s). */
const REMEMBER_MS = 60_000;
const PROBE_TIMEOUT_MS = 5_000;

let last: { reachable: boolean; at: number } | null = null;
let probing: Promise<boolean> | null = null;

/**
 * Whether Core answers now. Uses the last answer while it is younger than a minute, otherwise asks
 * Core's `/up` (no credentials). Never throws.
 */
export async function coreReachable(): Promise<boolean> {
    if (last && Date.now() - last.at < REMEMBER_MS) return last.reachable;
    probing ??= probe().finally(() => {
        probing = null;
    });
    return probing;
}

async function probe(): Promise<boolean> {
    let reachable: boolean;
    try {
        await fetch(`${config.core.url}/up`, { method: 'GET', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
        reachable = true;
    } catch {
        reachable = false;
    }
    noteCoreAnswer(reachable);
    return reachable;
}

/** The last answer without asking (null before the first): the status JSON for the shell reads it. */
export function lastCoreReachable(): boolean | null {
    return last?.reachable ?? null;
}

/**
 * Whether Core is known not to answer: the last answer, younger than a minute, was "unreachable".
 * Callers use it to fail at once instead of waiting for a timeout.
 */
export function coreKnownUnreachable(): boolean {
    return !!last && !last.reachable && Date.now() - last.at < REMEMBER_MS;
}

/** Record what a call to Core just showed: it answered (true) or not (false). */
export function noteCoreAnswer(reachable: boolean): void {
    last = { reachable, at: Date.now() };
}

/** Forget the last answer (tests, and a changed Core address). */
export function resetConnectivity(): void {
    last = null;
}
