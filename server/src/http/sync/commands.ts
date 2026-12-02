/**
 * The mirror's command endpoints the clinic server calls (decisions/0365, contract §10.3), under /api/sync/v1:
 * - `POST /commands/pull` `{after, limit}` → `{commands: [...]}`: the pending commands not answered yet, in id order;
 * - `GET /commands/:id/file` → a command's attachment, sealed as it came (404 when none).
 * Every call is signed with the link's secret (contract §6.1) and checked before any other work: 401
 * `bad_signature` otherwise. A server that is not a mirror answers 404 `not_mirror`.
 * Never: answer a command's payload to an unsigned caller, or decrypt an attachment.
 */
import type express from 'express';
import type { Request, Response } from 'express';
import { isMirror, syncSecret } from '../../domain/edition/edition.js';
import { commandFile, commandsToPull } from '../../domain/sync/commands.js';
import { verifySyncRequest } from '../../domain/sync/signature.js';
import { logger } from '../../lib/logger.js';

type Handler = (req: Request, res: Response, body: Buffer) => Promise<void>;

/** Mirror only, signed, JSON errors: the checks every command endpoint shares. */
const signed = (handler: Handler) => async (req: Request, res: Response) => {
    try {
        if (!isMirror()) return void res.status(404).json({ error: 'not_mirror' });
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!(await verifySyncRequest(req, body, syncSecret))) return void res.status(401).json({ error: 'bad_signature' });
        await handler(req, res, body);
    } catch (e) {
        logger.error({ err: e }, 'sync commands endpoint failed');
        res.status(500).json({ error: 'server_error' });
    }
};

/** POST /commands/pull — `{after: id|"", limit: 1..100}`; 422 `bad_json` for a body that is not JSON. */
async function pull(_req: Request, res: Response, body: Buffer): Promise<void> {
    let input: { after?: unknown; limit?: unknown };
    try {
        input = body.length ? (JSON.parse(body.toString('utf8')) as typeof input) : {};
    } catch {
        return void res.status(422).json({ error: 'bad_json' });
    }
    const after = typeof input.after === 'string' ? input.after : '';
    res.json({ commands: await commandsToPull(after, Number(input.limit) || 50) });
}

/** GET /commands/:id/file — the sealed bytes, never cached. */
async function file(req: Request, res: Response): Promise<void> {
    const bytes = await commandFile(String(req.params.id));
    if (!bytes) return void res.status(404).json({ error: 'not_found' });
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }).send(bytes);
}

/** Adds the command endpoints to the /api/sync/v1 router (called by http/syncApi.ts). */
export function registerCommandSyncRoutes(r: express.Router): void {
    r.post('/commands/pull', signed(pull));
    r.get('/commands/:id/file', signed(file));
}
