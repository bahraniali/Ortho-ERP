/**
 * The HTTP half of mirror mode (decisions/0364, contract §10.5): on a cloud mirror, a request that would change
 * something is stopped before it reaches a controller, unless it is on the allow-list (sign-in, sign-out and the
 * entry points the commands stream turns into commands for the clinic server).
 *
 * Rules it guarantees: GET, HEAD and OPTIONS always pass (pages are readable on the mirror); a refused request
 * gets 423 with MIRROR_BANNER as JSON, or the banner as a flash error and a redirect back for a form or an
 * Inertia visit, so the person sees why nothing changed. On a writer the guard only checks one in-memory flag.
 * Never: decide anything from the request body, or let a write through because it "looks harmless": the
 * database plugin (db/mirrorWrites.ts) is the second line, this is the first and the one with a clear message.
 */
import type { Request, RequestHandler, Response } from 'express';
import { isMirror } from '../domain/edition/edition.js';
import { COMMAND_WRITE_ENTRY_POINTS } from '../domain/sync/commandIntake.js';
import { MIRROR_BANNER, MIRROR_WRITE_ALLOW } from '../domain/sync/mirror.js';
import { back, expectsJson, flash } from './inertia.js';
import { routeTable } from './routeTable.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Express path pattern (`/portal/appointments/:appointment/cancel`) as an exact-match regular expression. */
function patternRegex(pattern: string): RegExp {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:\w+/g, '[^/]+');
    return new RegExp(`^${escaped}/?$`);
}

const compiled = new Map<string, RegExp>();

/**
 * Whether a write to `path` is on the mirror's allow-list (by route name or path prefix): mirror-mode's own
 * entries plus the commands stream's entry points. The two are joined here, not in mirror.ts, because
 * commandIntake.ts reaches audit.ts (which imports mirror.ts): a top-level spread there would read the list
 * before it exists when commandIntake loads first.
 */
export function mirrorWriteAllowed(path: string): boolean {
    const prefixes = [...MIRROR_WRITE_ALLOW.pathPrefixes, ...COMMAND_WRITE_ENTRY_POINTS.pathPrefixes];
    if (prefixes.some((p) => path.startsWith(p))) return true;
    const table = routeTable();
    for (const name of [...MIRROR_WRITE_ALLOW.routeNames, ...COMMAND_WRITE_ENTRY_POINTS.routeNames]) {
        const pattern = table[name];
        if (pattern === undefined) continue;
        let re = compiled.get(pattern);
        if (!re) compiled.set(pattern, (re = patternRegex(pattern)));
        if (re.test(path)) return true;
    }
    return false;
}

/**
 * Answers a refused write: 423 JSON for API callers and for requests without a session (the hooks and signed
 * APIs mounted before sessions reach here through the error handler; a flash needs a session), else the
 * banner as a flash error and back.
 */
export function refuseOnMirror(req: Request, res: Response): void {
    if (!req.session || expectsJson(req)) return void res.status(423).json({ message: MIRROR_BANNER, error: 'mirror_read_only' });
    flash(req, { error: MIRROR_BANNER });
    back(req, res);
}

/**
 * Mounted after sessions and before the routes (contract §2). Passes everything on a writer; on a mirror stops
 * every non-read request that is not allowed. Side effects: a flash message on refusal.
 */
export const mirrorWriteGuard: RequestHandler = (req, res, next) => {
    if (!isMirror() || READ_METHODS.has(req.method) || mirrorWriteAllowed(req.path)) return next();
    refuseOnMirror(req, res);
};
