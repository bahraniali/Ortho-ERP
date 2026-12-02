/**
 * Ortho Space's signed calls to the clinic, at POST /api/space/v1/:action (decisions/0027).
 * Mounted before sessions, CSRF and the JSON parser: the signature covers the exact bytes.
 * Rules live in domain/space/link.ts. Answers JSON only; 401 for an unsigned, stale or replayed
 * request (each signature is used once).
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import { handleSpaceAction, spaceRequestValid, takeSpaceSignature } from '../domain/space/link.js';
import { runWithContext } from '../lib/context.js';
import { HttpError, ValidationError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

async function action(req: Request, res: Response, _next: NextFunction) {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!spaceRequestValid(raw, req.get('x-space-timestamp'), req.get('x-space-signature'))) return void res.status(401).json({ message: 'bad_signature' });
    try {
        if (!(await takeSpaceSignature(req.get('x-space-signature')!))) return void res.status(401).json({ message: 'replayed' });
        const body: unknown = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        res.json(await runWithContext({ userId: null, ip: req.ip ?? null }, () => handleSpaceAction(String(req.params.action), body)));
    } catch (e) {
        if (e instanceof SyntaxError) return void res.status(400).json({ message: 'bad_json' });
        if (e instanceof ValidationError) return void res.status(422).json({ message: e.message, errors: e.errors });
        if (e instanceof HttpError) return void res.status(e.status).json({ message: e.status === 409 ? 'linked_elsewhere' : 'not_found' });
        logger.error({ err: e }, 'space api error');
        res.status(500).json({ message: 'Server Error' });
    }
}

/** The /api/space/v1 router. */
export function spaceApi(): express.Router {
    const r = express.Router();
    r.post('/:action', express.raw({ type: '*/*', limit: '16kb' }), action);
    r.use((_req, res) => void res.status(404).json({ message: 'not_found' }));
    return r;
}
