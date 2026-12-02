/**
 * The request's context (AsyncLocalStorage): who acts, in which clinic, from which address, and the request's
 * query count, so the domain layer and the audit log read them without passing them through every call.
 * Never: read it outside a request or the worker's own context; it is empty there.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** Per-request facts the domain layer needs without threading them through every call (audit log, clinic scope). */
export interface RequestContext {
    userId: number | null;
    clinicId?: number | null;
    ip: string | null;
    /** A patient or guardian signed in to the portal (audit lines record the mobile). */
    portalMobile?: string | null;
    /**
     * Database time and query count of this request, emitted by http/timing.ts (Server-Timing and
     * the slow-request log). dbMs sums every query's duration, so concurrent queries can make it
     * larger than the request's wall time. Undefined outside a request: recordQuery then skips.
     */
    dbMs?: number;
    dbQueries?: number;
}

const store = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
    return store.run(ctx, fn);
}

export function currentContext(): RequestContext {
    return store.getStore() ?? { userId: null, ip: null };
}

export function setContextUser(userId: number | null): void {
    const s = store.getStore();
    if (s) s.userId = userId;
}

/** Adds one query's duration to the current request, when there is one. */
export function recordQuery(ms: number): void {
    const s = store.getStore();
    if (!s || s.dbMs === undefined) return;
    s.dbMs += ms;
    s.dbQueries = (s.dbQueries ?? 0) + 1;
}
