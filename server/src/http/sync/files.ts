/**
 * The mirror's file endpoints under /api/sync/v1/files (desktop edition, decisions/0363; contract §8): the clinic
 * server asks how much of a file is here and sends the rest in signed chunks of sealed bytes. Rules live in
 * domain/sync/fileReceive.ts; this layer only parses and answers JSON.
 *
 * Rules: answered only on a mirror (404 `not_mirror` elsewhere) and only for a call the sync router has verified
 * (it sets `res.locals.syncLinkId`; without it the route answers 401, so a router change can never open it).
 * Never: decrypt, or log the path's bytes.
 */
import type express from 'express';
import type { Request, Response } from 'express';
import { isMirror } from '../../domain/edition/edition.js';
import { FileChunkRefused, fileProgress, receiveFileChunk } from '../../domain/sync/fileReceive.js';
import { logger } from '../../lib/logger.js';

/**
 * Register the two file routes on the sync router.
 * GET `/files/offset?path=` → `{received, complete}`; POST `/files/chunk?path=&offset=&size=&sha256=` with the
 * sealed bytes → `{received, complete}`; 409 `{error:"offset",received}`, 422 `{error:"bad_path"|"checksum"|"bad_size"}`.
 * Side effect: writes under STORAGE_DIR (`.incoming/` parts, then the file in place).
 */
export function registerFilesSyncRoutes(r: express.Router): void {
    r.get(
        '/files/offset',
        guarded(async (req) => fileProgress(String(req.query.path ?? ''))),
    );
    r.post(
        '/files/chunk',
        guarded(async (req) => {
            const offset = Number(req.query.offset);
            const size = Number(req.query.size);
            const sha256 = String(req.query.sha256 ?? '');
            if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size <= 0 || !/^[0-9a-fA-F]{64}$/.test(sha256)) {
                throw new FileChunkRefused('bad_size');
            }
            const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
            return receiveFileChunk({
                path: String(req.query.path ?? ''),
                offset,
                size,
                sha256,
                bytes,
            });
        }),
    );
}

/** Mirror only, signed only; turns a refused chunk into its JSON answer. */
function guarded(work: (req: Request) => Promise<object>) {
    return async (req: Request, res: Response) => {
        if (!res.locals.syncLinkId) return void res.status(401).json({ error: 'bad_signature' });
        if (!isMirror()) return void res.status(404).json({ error: 'not_mirror' });
        try {
            res.json(await work(req));
        } catch (e) {
            if (e instanceof FileChunkRefused) {
                if (e.code === 'offset') return void res.status(409).json({ error: 'offset', received: e.received });
                return void res.status(422).json({ error: e.code });
            }
            logger.error({ err: e }, 'sync files endpoint failed');
            res.status(500).json({ error: 'server_error' });
        }
    };
}
