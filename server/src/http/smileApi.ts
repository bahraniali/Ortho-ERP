/**
 * Ortho Smile's signed calls to the clinic, at POST /api/smile/v1/:action (decisions/0037).
 * Mounted before sessions, CSRF and the JSON parser: the signature covers the exact bytes.
 * Rules live in domain/smile/smile.ts. Answers JSON only; 401 for an unsigned, stale or replayed
 * request (the signature covers method, path, timestamp, nonce and body; decisions/0038), 404 for
 * an unknown action or a clinic that is not listed in Smile.
 */
import express, { type Request, type Response } from 'express';
import { handleSmileAction, smileRequestValid, takeSmileNonce } from '../domain/smile/smile.js';
import { runWithContext } from '../lib/context.js';
import { HttpError, ValidationError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

async function action(req: Request, res: Response) {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const parts = { timestamp: req.get('x-smile-timestamp') ?? '', nonce: req.get('x-smile-nonce') ?? '', method: req.method, path: req.originalUrl, body: raw };
    if (!smileRequestValid(parts, req.get('x-smile-signature'))) return void res.status(401).json({ message: 'bad_signature' });
    try {
        if (!(await takeSmileNonce(parts.nonce))) return void res.status(401).json({ message: 'replayed' });
        const body: unknown = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        res.json(await runWithContext({ userId: null, ip: req.ip ?? null }, () => handleSmileAction(String(req.params.action), body)));
    } catch (e) {
        if (e instanceof SyntaxError) return void res.status(400).json({ message: 'bad_json' });
        if (e instanceof ValidationError) return void res.status(422).json({ message: e.message, errors: e.errors });
        if (e instanceof HttpError) return void res.status(e.status).json({ message: 'not_found' });
        logger.error({ err: e }, 'smile api error');
        res.status(500).json({ message: 'Server Error' });
    }
}

/** The /api/smile/v1 router. */
export function smileApi(): express.Router {
    const r = express.Router();
    r.post('/:action', express.raw({ type: '*/*', limit: '64kb' }), action);
    r.use((_req, res) => void res.status(404).json({ message: 'not_found' }));
    return r;
}
