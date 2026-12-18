/**
 * The S3-compatible backup destination (decisions/0344): the SigV4 signer against AWS's published examples, and the
 * adapter against a small fake S3 on port 0 that checks every signature, pages its listings two keys at a time and
 * can fail with a 5xx to exercise the retries.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { s3Destination, s3RequestTarget, signV4 } from '../src/domain/backup/destinations/s3.js';

/** The fake S3 listens on 127.0.0.1: allowed only as the desktop edition allows its LAN (security review 2026-12-18). */
const LAN = { privateAllowed: true };

const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('signV4', () => {
    it('matches the AWS SigV4 test suite «get-vanilla»', () => {
        expect(signV4({
            method: 'GET', path: '/', query: [],
            headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' },
            payloadHash: EMPTY, region: 'us-east-1', service: 'service',
            accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', amzDate: '20150830T123600Z',
        })).toBe('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, '
            + 'SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
    });

    const s3Example = { region: 'us-east-1', service: 's3', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', amzDate: '20130524T000000Z' };

    it('matches the S3 documentation\'s GET Object example', () => {
        const auth = signV4({
            ...s3Example, method: 'GET', path: '/test.txt', query: [], payloadHash: EMPTY,
            headers: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY, 'x-amz-date': '20130524T000000Z' },
        });
        expect(auth).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date');
        expect(auth).toContain('Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    });

    it('matches the S3 documentation\'s ListObjects example (query parameters)', () => {
        const auth = signV4({
            ...s3Example, method: 'GET', path: '/', query: [['prefix', 'J'], ['max-keys', '2']], payloadHash: EMPTY,
            headers: { host: 'examplebucket.s3.amazonaws.com', 'x-amz-content-sha256': EMPTY, 'x-amz-date': '20130524T000000Z' },
        });
        expect(auth).toContain('Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
    });
});

describe('s3RequestTarget', () => {
    const base = { kind: 's3' as const, endpoint: 's3.ir-thr-at1.arvanstorage.ir', region: 'ir-thr-at1', bucket: 'clinic-backups', accessKey: 'a', secretKey: 's' };

    it('puts the bucket in the host name by default and in the path with pathStyle', () => {
        expect(s3RequestTarget(base, 'a b/c').url.href).toBe('https://clinic-backups.s3.ir-thr-at1.arvanstorage.ir/a%20b/c');
        const pathStyle = s3RequestTarget({ ...base, endpoint: 'http://127.0.0.1:9000', pathStyle: true }, 'x/y');
        expect(pathStyle.url.href).toBe('http://127.0.0.1:9000/clinic-backups/x/y');
        expect(pathStyle.path).toBe('/clinic-backups/x/y');
    });
});

describe('s3Destination against a fake S3', () => {
    const ACCESS = 'AKIDTEST';
    const SECRET = 'test-secret-do-not-leak';
    const objects = new Map<string, Buffer>();
    const state = { failNext: 0, requests: 0 };
    let server: http.Server;
    let endpoint = '';

    beforeAll(async () => {
        server = http.createServer((req, res) => void handle(req, res));
        server.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = Buffer.concat(chunks);
        state.requests++;
        if (state.failNext > 0) {
            state.failNext--;
            res.writeHead(503).end();
            return;
        }
        const url = new URL(req.url!, 'http://x');
        const rawPath = req.url!.split('?')[0];
        const payloadHash = String(req.headers['x-amz-content-sha256']);
        const expected = signV4({
            method: req.method!, path: rawPath, query: [...url.searchParams.entries()],
            headers: { host: String(req.headers.host), 'x-amz-date': String(req.headers['x-amz-date']), 'x-amz-content-sha256': payloadHash },
            payloadHash, region: 'ir-thr-at1', service: 's3', accessKey: ACCESS, secretKey: SECRET,
            amzDate: String(req.headers['x-amz-date']),
        });
        if (req.headers.authorization !== expected || createHash('sha256').update(body).digest('hex') !== payloadHash) {
            res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
            return;
        }
        const [, bucket, ...rest] = rawPath.split('/');
        if (bucket !== 'backups') {
            res.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>');
            return;
        }
        const key = rest.map(decodeURIComponent).join('/');
        if (req.method === 'GET' && !key) return listPage(url, res);
        if (req.method === 'PUT') {
            objects.set(key, body);
            res.writeHead(200).end();
        } else if (req.method === 'GET' || req.method === 'HEAD') {
            const found = objects.get(key);
            res.writeHead(found ? 200 : 404).end(req.method === 'GET' ? found : undefined);
        } else if (req.method === 'DELETE') {
            objects.delete(key);
            res.writeHead(204).end();
        }
    }

    function listPage(url: URL, res: http.ServerResponse) {
        const prefix = url.searchParams.get('prefix') ?? '';
        const all = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        const start = Number(url.searchParams.get('continuation-token') ?? 0);
        const page = all.slice(start, start + 2);
        const more = start + 2 < all.length;
        const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        res.writeHead(200, { 'content-type': 'application/xml' }).end(
            `<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>`
            + page.map((k) => `<Contents><Key>${escape(k)}</Key><Size>1</Size></Contents>`).join('')
            + (more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : '')
            + '</ListBucketResult>');
    }

    const destination = (overrides: Record<string, unknown> = {}) => s3Destination({
        kind: 's3', endpoint, region: 'ir-thr-at1', bucket: 'backups', accessKey: ACCESS, secretKey: SECRET,
        prefix: '/ortho/', pathStyle: true, ...overrides,
    }, LAN);

    it('puts, reads, finds, lists page by page and removes objects under the prefix', async () => {
        const store = destination();
        const keys = ['clinic-12/objects/ab/ab01', 'clinic-12/objects/ab/ab02', 'clinic-12/objects/cd/cd01', 'clinic-12/runs/r 1&2.json', 'clinic-13/x'];
        for (const key of keys) await store.put(key, new TextEncoder().encode(`body of ${key}`));
        expect(objects.has('ortho/clinic-12/objects/ab/ab01')).toBe(true);
        expect(new TextDecoder().decode(await store.get('clinic-12/runs/r 1&2.json'))).toBe('body of clinic-12/runs/r 1&2.json');
        expect(await store.has('clinic-12/objects/ab/ab01')).toBe(true);
        expect(await store.has('clinic-12/objects/ab/zz')).toBe(false);
        expect(await store.list('clinic-12/')).toEqual(keys.slice(0, 4));
        expect(await store.list('clinic-12/objects/ab')).toEqual(keys.slice(0, 2));
        await store.remove('clinic-12/objects/ab/ab01');
        await store.remove('clinic-12/objects/ab/ab01');
        expect(await store.has('clinic-12/objects/ab/ab01')).toBe(false);
        await expect(store.get('clinic-12/objects/ab/ab01')).rejects.toThrow('پیدا نشد');
    });

    it('tries again after a 5xx answer', async () => {
        const store = destination();
        state.failNext = 2;
        const before = state.requests;
        await store.put('retry/one', new Uint8Array([1, 2, 3]));
        expect(state.requests - before).toBe(3);
        expect(objects.get('ortho/retry/one')).toEqual(Buffer.from([1, 2, 3]));
    });

    it('check() writes and removes a probe, and explains a refusal in Persian without the secret', async () => {
        const before = objects.size;
        await destination().check();
        expect(objects.size).toBe(before);

        const wrong = destination({ secretKey: 'another-secret-value' });
        const error = await wrong.check().catch((e: Error) => e);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain('دسترسی را رد کرد');
        expect((error as Error).message).not.toContain('another-secret-value');

        await expect(destination({ bucket: 'other-bucket' }).check()).rejects.toThrow('سطل');
    });

    it('refuses keys that would escape the prefix and bad settings', async () => {
        const store = destination();
        for (const key of ['../x', '/abs', 'a//b', 'a/./b', 'a\\b', '']) await expect(store.put(key, new Uint8Array())).rejects.toThrow('مجاز نیست');
        await expect(store.list('../')).rejects.toThrow('مجاز نیست');
        expect(() => destination({ bucket: 'Bad_Bucket' })).toThrow('سطل');
    });

    it('reports an unreachable endpoint in Persian', async () => {
        const store = destination({ endpoint: 'http://127.0.0.1:1' });
        await expect(store.has('a')).rejects.toThrow('اتصال به فضای ابری');
    });
});

describe('s3Destination off the desktop edition (security review 2026-12-18)', () => {
    const config = { kind: 's3' as const, region: 'ir', bucket: 'backups', accessKey: 'AK', secretKey: 'SK' };
    it('refuses http', () => {
        expect(() => s3Destination({ ...config, endpoint: 'http://s3.example.com' })).toThrow('https://');
    });

    it('refuses a name that resolves to the server itself, a private network or the metadata service, before any request', async () => {
        for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:192.168.1.5']) {
            const store = s3Destination({ ...config, endpoint: 'https://s3.example.com' }, { privateAllowed: false, resolve: async () => ['8.8.8.8', address] });
            await expect(store.has('x')).rejects.toThrow('شبکهٔ داخلی');
        }
        await expect(s3Destination({ ...config, endpoint: 'https://127.0.0.1:9000', pathStyle: true }).has('x')).rejects.toThrow('شبکهٔ داخلی');
    });
});
