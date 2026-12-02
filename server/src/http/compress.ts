/**
 * Response compression without a dependency (decisions/0029, ported from ORTHO Lab).
 *
 * Responsible for: sending the built JS, CSS, SVG and JSON as the brotli or gzip copies made at
 * build time (scripts/precompress.mjs), and compressing pages and Inertia JSON as they are sent.
 *
 * Rules it guarantees: a client that does not ask for br or gzip gets the plain bytes; a response
 * that already has a Content-Encoding (a download, a proxy) is left alone; only files under the
 * client's /assets/ folder are served precompressed, never anything outside it.
 * Never: compress patient files or other downloads (they are sent with their own type and are
 * often already compressed: images, PDFs, ZIPs), or compress on every request what the build can
 * compress once.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Types of the precompressed files, by extension (express.static would not know the .br copy's type). */
const ASSET_TYPES: Record<string, string> = {
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
};

/**
 * Below about one TCP packet, compressing saves nothing the round trip would notice and costs CPU
 * on every request (same threshold as ORTHO Lab).
 */
export const COMPRESS_MIN_BYTES = 1400;

/** Only pages and Inertia/JSON answers are compressed on the fly. */
const COMPRESSIBLE = /^(text\/html|application\/json)/;

/** The encoding the client accepts, brotli first (smaller), or null for none. */
export function acceptedEncoding(req: Request): 'br' | 'gzip' | null {
    const accept = String(req.headers['accept-encoding'] ?? '');
    if (/\bbr\b/.test(accept)) return 'br';
    if (/\bgzip\b/.test(accept)) return 'gzip';
    return null;
}

/**
 * Serves `/assets/*` from the .br or .gz copy next to the built file when the client accepts it
 * and the copy exists; otherwise falls through to express.static. Built names carry a content
 * hash, so they are cached for a year. Inputs: the client's dist folder. Side effects: none
 * (whether a copy exists is remembered per path, the folder only changes with a new release).
 */
export function precompressedAssets(root: string): RequestHandler {
    const exists = new Map<string, boolean>();
    const has = (file: string) => {
        let known = exists.get(file);
        if (known === undefined) exists.set(file, (known = existsSync(file)));
        return known;
    };
    return (req: Request, res: Response, next: NextFunction) => {
        if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.path.startsWith('/assets/')) return next();
        const type = ASSET_TYPES[path.extname(req.path)];
        const encoding = type ? acceptedEncoding(req) : null;
        if (!encoding) return next();
        const file = path.join(root, path.normalize(req.path).replace(/^([/\\])+/, ''));
        // A crafted path must never reach a file outside the build folder.
        if (!file.startsWith(root + path.sep)) return next();
        const stored = `${file}.${encoding === 'br' ? 'br' : 'gz'}`;
        if (!has(stored)) return next();
        res.set({ 'Content-Encoding': encoding, 'Content-Type': type, Vary: 'Accept-Encoding', 'Cache-Control': 'public, max-age=31536000, immutable' });
        res.sendFile(stored, (err) => err && !res.headersSent && next());
    };
}

/**
 * Compresses HTML pages and JSON answers larger than COMPRESS_MIN_BYTES with the encoding the
 * client accepts (brotli at quality 5: close to gzip's speed, clearly smaller). Wraps `res.send`,
 * which `res.json` and Inertia's render both use. Side effects: sets Content-Encoding and
 * Vary: Accept-Encoding on the responses it compresses.
 */
export function compressResponses(req: Request, res: Response, next: NextFunction): void {
    const encoding = acceptedEncoding(req);
    if (!encoding) return next();
    const send = res.send.bind(res);
    res.send = (body?: unknown) => {
        const compressible = (typeof body === 'string' || Buffer.isBuffer(body)) && req.method !== 'HEAD' && COMPRESSIBLE.test(String(res.get('Content-Type') ?? '')) && !res.get('Content-Encoding');
        if (!compressible) return send(body as never);
        const raw = typeof body === 'string' ? Buffer.from(body) : (body as Buffer);
        if (raw.length <= COMPRESS_MIN_BYTES) return send(body as never);
        const packed = encoding === 'br' ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : gzipSync(raw, { level: 6 });
        res.set('Content-Encoding', encoding);
        res.vary('Accept-Encoding');
        return send(packed);
    };
    next();
}
