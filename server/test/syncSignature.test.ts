import type { Request } from 'express';
import { beforeAll, describe, expect, it } from 'vitest';
import { syncCanonical, signedHeaders, syncSignature, verifySyncRequest, SYNC_SIGNATURE_TAG } from '../src/domain/sync/signature.js';
import { freshDatabase } from './world.js';

/** The signature of the clinic server's calls to its mirror (decisions/0362, contract §6.1). */
describe('sync signature', () => {
    const SECRET = 'a'.repeat(43);
    const LINK = 'f'.repeat(32);
    const secretOf = async (id: string) => (id === LINK ? SECRET : null);
    /** A request as Express hands it to the router: headers, method and the path with its query. */
    const fakeRequest = (headers: Record<string, string>, method = 'POST', url = '/api/sync/v1/changes') =>
        ({ method, originalUrl: url, get: (h: string) => headers[Object.keys(headers).find((k) => k.toLowerCase() === h.toLowerCase()) ?? ''] }) as unknown as Request;

    beforeAll(async () => {
        await freshDatabase();
    });

    it('signs tag, link, timestamp, nonce, method, path with query and the body hash: a fixed vector', () => {
        const parts = { linkId: LINK, timestamp: '1762495200', nonce: 'AbCdEfGhIjKlMnOp0123', method: 'post', path: '/api/sync/v1/files/offset?path=a', body: Buffer.from('{"x":1}') };
        expect(syncCanonical(parts).split('\n')).toEqual([
            SYNC_SIGNATURE_TAG,
            LINK,
            '1762495200',
            'AbCdEfGhIjKlMnOp0123',
            'POST',
            '/api/sync/v1/files/offset?path=a',
            '5041bf1f713df204784353e82f6a4a535931cb64f1f4b4a5aeaffcb720918b22',
        ]);
        // A change here breaks every paired server until both sides are updated: never change the vector.
        // Computed independently (node:crypto by hand over the lines above).
        expect(syncSignature('ortho-clinic-sync-test-vector-secret-0123456', parts)).toBe('32c376ec5f3a980c2ca26aa81ad33e6bbc5fcf9d5c0609c42c8b4277273da8ff');
    });

    it('accepts a signed call once, then refuses its replay', async () => {
        const body = Buffer.from('{"a":1}');
        const headers = signedHeaders(SECRET, LINK, 'POST', '/api/sync/v1/changes', body);
        expect(Object.keys(headers).sort()).toEqual(['X-Ortho-Link', 'X-Ortho-Nonce', 'X-Ortho-Signature', 'X-Ortho-Timestamp']);
        expect(await verifySyncRequest(fakeRequest(headers), body, secretOf)).toEqual({ linkId: LINK });
        expect(await verifySyncRequest(fakeRequest(headers), body, secretOf)).toBeNull();
    });

    it('refuses another body, path, secret, link, a stale timestamp and a bad nonce', async () => {
        const body = Buffer.from('{"a":1}');
        const sign = () => signedHeaders(SECRET, LINK, 'POST', '/api/sync/v1/changes', body);
        expect(await verifySyncRequest(fakeRequest(sign()), Buffer.from('{"a":2}'), secretOf)).toBeNull();
        expect(await verifySyncRequest(fakeRequest(sign(), 'POST', '/api/sync/v1/state'), body, secretOf)).toBeNull();
        expect(await verifySyncRequest(fakeRequest(signedHeaders('b'.repeat(43), LINK, 'POST', '/api/sync/v1/changes', body)), body, secretOf)).toBeNull();
        expect(await verifySyncRequest(fakeRequest(signedHeaders(SECRET, '0'.repeat(32), 'POST', '/api/sync/v1/changes', body)), body, secretOf)).toBeNull();
        expect(await verifySyncRequest(fakeRequest({}), body, secretOf)).toBeNull();

        const stale = sign();
        stale['X-Ortho-Timestamp'] = String(Math.floor(Date.now() / 1000) - 301);
        stale['X-Ortho-Signature'] = syncSignature(SECRET, { linkId: LINK, timestamp: stale['X-Ortho-Timestamp'], nonce: stale['X-Ortho-Nonce'], method: 'POST', path: '/api/sync/v1/changes', body });
        expect(await verifySyncRequest(fakeRequest(stale), body, secretOf)).toBeNull();

        const shortNonce = sign();
        shortNonce['X-Ortho-Nonce'] = 'short';
        shortNonce['X-Ortho-Signature'] = syncSignature(SECRET, { linkId: LINK, timestamp: shortNonce['X-Ortho-Timestamp'], nonce: 'short', method: 'POST', path: '/api/sync/v1/changes', body });
        expect(await verifySyncRequest(fakeRequest(shortNonce), body, secretOf)).toBeNull();
    });
});
