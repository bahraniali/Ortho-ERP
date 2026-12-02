/**
 * Request timing: the Server-Timing header and the slow-request log.
 *
 * Responsible for: telling the browser's dev tools how long a request took and how much of it was
 * the database (`Server-Timing: app;dur=…, db;dur=…;desc="n queries"`), and logging one line for a
 * request that was slow or ran many queries, so a missing index or an N+1 shows up in the logs.
 *
 * Rules it guarantees: `app` is measured from the context middleware in app.ts on (loading the
 * signed-in user is in it; session load, body parsing and CSRF before it are not). The header is
 * added the moment the headers go out (res.writeHead), so it works for res.send, the compression
 * wrapper, downloads and streams (SSE) alike; a stream's header holds only what had happened
 * before its first byte. The header goes only to signed-in staff and only while
 * config.serverTiming is on (decisions/0237). The log line names the route by its name or its
 * pattern, never the concrete URL.
 * Never: send the header to a guest or a portal patient (the query count differs when a mobile
 * belongs to a patient or a staff member, so it would tell a stranger which numbers are known);
 * log query strings, bodies or concrete ids (a path such as /patients/42 names a patient; the
 * pattern /patients/:id does not); delay or alter the response body.
 */
import { performance } from 'node:perf_hooks';
import type { Request, Response } from 'express';
import type { RequestContext } from '../lib/context.js';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { routeGuards } from './router.js';

/**
 * A request over half a second is one a person notices on a page change; below that the log would
 * fill with normal work. Chosen by the development team (2026-11-06), to review with real traffic.
 */
export const SLOW_REQUEST_MS = 500;

/**
 * No screen needs more than a few dozen queries; above 50 it is almost always a query per row of a
 * list (N+1), even when the database is fast enough to hide it. Chosen by the development team
 * (2026-11-06), to review with real traffic.
 */
export const MANY_QUERIES = 50;

/** One decimal: Server-Timing durations are milliseconds and finer digits are noise. */
const ms = (n: number) => Math.round(n * 10) / 10;

/**
 * The Server-Timing value for a request. `db` is the sum of every query's duration, so with
 * queries running concurrently (Promise.all) it can exceed `app`, the wall time; that is expected.
 */
export function serverTimingValue(totalMs: number, dbMs: number, queries: number): string {
    return `app;dur=${ms(totalMs)}, db;dur=${ms(dbMs)};desc="${queries} queries"`;
}

/**
 * The route a request matched, for the log: its registered name (routes.ts), else its pattern,
 * else `<METHOD> (no route)` for a request stopped before the router (a CSRF 419, the Inertia
 * 409, a 404): its concrete path may hold a token or an id, so it is never logged.
 */
export function routeLabel(req: Request): string {
    const pattern = (req.route as { path?: unknown } | undefined)?.path;
    if (typeof pattern === 'string') {
        const full = req.baseUrl + pattern;
        const method = req.method.toLowerCase();
        // Only reached for slow requests, so a scan of the registered routes costs nothing that matters.
        const name = routeGuards().find((g) => g.method === method && g.path === full)?.name;
        return name ?? `${req.method} ${full}`;
    }
    return `${req.method} (no route)`;
}

/**
 * Whether this response may carry Server-Timing: only for signed-in staff, and only while the
 * operator allows it. Decided at write time, because sign-in and sign-out change req.authUser
 * during the request. Why not guests: sign-in and the portal's code form run a different number of
 * queries when the mobile is known, so the count would answer "is this number a patient?" that
 * their "same answer either way" promise keeps closed (review 2026-11-06, decisions/0237).
 */
function mayShowTiming(req: Request): boolean {
    return config.serverTiming && !!req.authUser;
}

/**
 * Times one request against its context: sets Server-Timing (staff only, see mayShowTiming) when the headers are written and logs
 * 'slow request' at info level on 'finish' when it took over SLOW_REQUEST_MS or ran over
 * MANY_QUERIES queries. Inputs: the request, its response, the context whose dbMs/dbQueries
 * recordQuery fills, and when the request's timing started (performance.now(); the caller takes it
 * before loading the signed-in user, so that lookup counts in `app`, though its queries ran before
 * the context existed and are not in `db`). Side effects: wraps res.writeHead on this response
 * only; one log line.
 */
export function timeRequest(req: Request, res: Response, ctx: RequestContext, start = performance.now()): void {
    const writeHead = res.writeHead;
    res.writeHead = function (this: Response, ...args: unknown[]) {
        if (!this.headersSent && mayShowTiming(req)) this.setHeader('Server-Timing', serverTimingValue(performance.now() - start, ctx.dbMs ?? 0, ctx.dbQueries ?? 0));
        return (writeHead as (...a: unknown[]) => Response).apply(this, args);
    } as Response['writeHead'];
    res.on('finish', () => {
        const total = performance.now() - start;
        const queries = ctx.dbQueries ?? 0;
        if (total <= SLOW_REQUEST_MS && queries <= MANY_QUERIES) return;
        // A live stream (/app/events) stays open for minutes by design; its length is not slowness.
        if (String(res.getHeader('Content-Type') ?? '').startsWith('text/event-stream')) return;
        logger.info({ route: routeLabel(req), status: res.statusCode, ms: Math.round(total), dbMs: Math.round(ctx.dbMs ?? 0), queries }, 'slow request');
    });
}
