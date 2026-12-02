/**
 * The signature of every call between a clinic server and its cloud mirror (decisions/0362, contract §6.1).
 *
 * Responsible for: signing a call (HMAC-SHA256 over a tag, the link id, timestamp, nonce, method, the path with
 * its query and the SHA-256 of the exact body bytes, the style of Smile's calls, decisions/0038), checking one,
 * and the signed `fetch` the sync streams use.
 * Guarantees: a call is accepted only within 300 seconds of its timestamp either way, with a matching signature
 * (compared in constant time) and a nonce never seen before (insert-first into `sync_nonces`), so a captured call
 * can be neither replayed nor sent to another path or link. The nonce is taken only after the signature
 * matched, so unsigned calls never write a row.
 * Never: log the secret or a signature; read the body as anything but the bytes the signature covers.
 */
import crypto from 'node:crypto';
import type { Request } from 'express';
import { db } from '../../db/index.js';

/** Names the protocol inside the signed text, so a signature made for another Ortho API never passes here. */
export const SYNC_SIGNATURE_TAG = 'ortho-clinic-sync-v1';

/** Accepted clock difference between the two servers, either way. */
const MAX_SKEW_SECONDS = 300;
/** A nonce is kept for the window both ways plus a minute; an older call fails the timestamp check anyway. */
const NONCE_KEEP_SECONDS = 2 * MAX_SKEW_SECONDS + 60;
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;
const LINK_ID = /^[0-9a-f]{32}$/;
/** A whole slow batch must arrive well inside the 300-second window. */
const DEFAULT_TIMEOUT_MS = 60_000;

/** Everything one signature covers. `path` is the request's path with its query, as sent. */
export interface SyncSignedParts {
    linkId: string;
    timestamp: string;
    nonce: string;
    method: string;
    path: string;
    body: Buffer;
}

/** The text that is signed: the tag, link, timestamp, nonce, upper-case method, path and the body's hex SHA-256, one per line. */
export function syncCanonical(p: SyncSignedParts): string {
    const bodyHash = crypto.createHash('sha256').update(p.body).digest('hex');
    return [SYNC_SIGNATURE_TAG, p.linkId, p.timestamp, p.nonce, p.method.toUpperCase(), p.path, bodyHash].join('\n');
}

/** Hex HMAC-SHA256 of `syncCanonical(p)`, keyed with the link's secret string as UTF-8. */
export function syncSignature(secret: string, p: SyncSignedParts): string {
    return crypto.createHmac('sha256', secret).update(syncCanonical(p)).digest('hex');
}

/** The four headers of a signed call, with a fresh timestamp and a random 16-byte nonce. */
export function signedHeaders(secret: string, linkId: string, method: string, path: string, body: Buffer): Record<string, string> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(16).toString('base64url');
    return {
        'X-Ortho-Link': linkId,
        'X-Ortho-Timestamp': timestamp,
        'X-Ortho-Nonce': nonce,
        'X-Ortho-Signature': syncSignature(secret, { linkId, timestamp, nonce, method, path, body }),
    };
}

/** The signed parts and the signature as a request carries them. */
export function signedPartsOf(req: Request, body: Buffer): { parts: SyncSignedParts; signature: string } {
    return {
        parts: { linkId: req.get('x-ortho-link') ?? '', timestamp: req.get('x-ortho-timestamp') ?? '', nonce: req.get('x-ortho-nonce') ?? '', method: req.method, path: req.originalUrl, body },
        signature: req.get('x-ortho-signature') ?? '',
    };
}

/**
 * Whether the parts are well formed, fresh and signed with `secret`. No database work: the nonce's single use is
 * checked apart (`takeSyncNonce`), after this.
 */
export function syncSignatureValid(p: SyncSignedParts, signature: string, secret: string, now = Math.floor(Date.now() / 1000)): boolean {
    if (!LINK_ID.test(p.linkId) || !/^\d{9,12}$/.test(p.timestamp) || Math.abs(now - Number(p.timestamp)) > MAX_SKEW_SECONDS) return false;
    if (!NONCE.test(p.nonce) || !/^[0-9a-f]{64}$/.test(signature)) return false;
    return crypto.timingSafeEqual(Buffer.from(syncSignature(secret, p), 'hex'), Buffer.from(signature, 'hex'));
}

/**
 * Takes a nonce for good: true the first time, false for a replay. Insert-first on the primary key, so two
 * copies sent at the same instant cannot both pass. Side effect: deletes nonces older than the window.
 */
export async function takeSyncNonce(nonce: string, now = new Date()): Promise<boolean> {
    await db().deleteFrom('sync_nonces').where('seen_at', '<', new Date(now.getTime() - NONCE_KEEP_SECONDS * 1000)).execute();
    const res = await db().insertInto('sync_nonces').ignore().values({ nonce, seen_at: now }).executeTakeFirst();
    return Number(res.numInsertedOrUpdatedRows ?? 0) === 1;
}

/**
 * Checks a signed call in one go: the link's secret from `secretOf`, the signature, then the nonce.
 * Returns the link id, or null for an unknown link, a bad or stale signature and a replay alike (the router
 * that must tell a replay apart uses the parts above). Side effect: the nonce is taken.
 */
export async function verifySyncRequest(req: Request, body: Buffer, secretOf: (linkId: string) => Promise<string | null>): Promise<{ linkId: string } | null> {
    const { parts, signature } = signedPartsOf(req, body);
    if (!LINK_ID.test(parts.linkId)) return null;
    const secret = await secretOf(parts.linkId);
    if (!secret || !syncSignatureValid(parts, signature, secret)) return null;
    return (await takeSyncNonce(parts.nonce)) ? { linkId: parts.linkId } : null;
}

/**
 * One signed call to the peer at `target.baseUrl`. `path` starts with `/api/sync/v1`; an object body is sent as
 * JSON, a Buffer as `application/octet-stream` unless `opts.contentType` says otherwise. Answers whatever status
 * the peer gave (the caller decides); throws only when the peer cannot be reached or does not answer within
 * `opts.timeoutMs` (60 s by default).
 */
export async function syncFetch(
    target: { baseUrl: string; linkId: string; secret: string },
    method: 'GET' | 'POST',
    path: string,
    body?: object | Buffer,
    opts: { timeoutMs?: number; contentType?: string } = {},
): Promise<{ status: number; json<T>(): T; bytes(): Buffer }> {
    const raw = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const contentType = opts.contentType ?? (Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json');
    const res = await fetch(target.baseUrl.replace(/\/$/, '') + path, {
        method,
        headers: { ...signedHeaders(target.secret, target.linkId, method, path, raw), ...(method === 'POST' ? { 'Content-Type': contentType } : {}) },
        body: method === 'POST' ? new Uint8Array(raw) : undefined,
        signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    return {
        status: res.status,
        json<T>() {
            return JSON.parse(bytes.toString('utf8')) as T;
        },
        bytes: () => bytes,
    };
}
