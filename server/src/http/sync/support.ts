/**
 * What every area of the sync API (`/api/sync/v1`, decisions/0362) shares: the signature check, the mirror-only
 * gate, the JSON body and the error answers.
 *
 * Guarantees: an unsigned, stale, wrongly signed or replayed call is answered 401 before any other work,
 * including the mirror check (contract §6.1); every answer is JSON `{"error": "<code>", ...}` on failure.
 * Never: log a secret, a signature or a body.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { syncSecret, isMirror } from '../../domain/edition/edition.js';
import { SyncRefusal } from '../../domain/sync/apply.js';
import { signedPartsOf, syncSignatureValid, takeSyncNonce } from '../../domain/sync/signature.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';

/** The raw body bytes (the API is mounted with `express.raw`), empty for a GET. */
export function rawBody(req: Request): Buffer {
    return Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
}

/** The body parsed as JSON; `{}` when empty. Throws SyntaxError for bad JSON (answered 400 by `syncRoute`). */
export function jsonBody(req: Request): unknown {
    const raw = rawBody(req);
    return raw.length ? JSON.parse(raw.toString('utf8')) : {};
}

/**
 * Middleware: lets through only a call signed with the secret `secretOf` gives for its link (the paired link's
 * secret by default), and takes its nonce. Puts the link id in `res.locals.syncLinkId`. Answers 401
 * `{"error":"bad_signature"}` or `{"error":"replayed"}`.
 */
export function signedBy(secretOf: (linkId: string) => Promise<string | null> = syncSecret): RequestHandler {
    return async (req, res, next) => {
        try {
            const { parts, signature } = signedPartsOf(req, rawBody(req));
            const secret = /^[0-9a-f]{32}$/.test(parts.linkId) ? await secretOf(parts.linkId) : null;
            if (!secret || !syncSignatureValid(parts, signature, secret)) return void res.status(401).json({ error: 'bad_signature' });
            if (!(await takeSyncNonce(parts.nonce))) return void res.status(401).json({ error: 'replayed' });
            res.locals.syncLinkId = parts.linkId;
            next();
        } catch (e) {
            next(e);
        }
    };
}

/** Middleware: 404 `{"error":"not_mirror"}` unless this server is a mirror (contract §6.2). */
export const mirrorOnly: RequestHandler = (_req, res, next) => {
    if (!isMirror()) return void res.status(404).json({ error: 'not_mirror' });
    next();
};

/**
 * Wraps a handler that returns the JSON to answer: `SyncRefusal` → its status and body, `ValidationError` → 422
 * `bad_batch` with the field errors, bad JSON → 400 `bad_json`, anything else → 500 `server_error` (logged).
 */
export function syncRoute(handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
    return async (req: Request, res: Response, _next: NextFunction) => {
        try {
            const body = await handler(req, res);
            if (!res.headersSent) res.set('Cache-Control', 'no-store').json(body);
        } catch (e) {
            if (e instanceof SyncRefusal) return void res.status(e.status).json(e.body);
            if (e instanceof SyntaxError) return void res.status(400).json({ error: 'bad_json' });
            if (e instanceof ValidationError) return void res.status(422).json({ error: 'bad_batch', errors: e.errors });
            logger.error({ err: e, path: req.path }, 'sync api error');
            res.status(500).json({ error: 'server_error' });
        }
    };
}
