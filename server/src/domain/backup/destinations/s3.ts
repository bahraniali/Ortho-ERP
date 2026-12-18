/**
 * The S3-compatible backup destination: Arvan Cloud Object Storage, MinIO, AWS S3 or any store that speaks the S3
 * API, over Node's fetch with AWS Signature Version 4 written here (decisions/0344: no AWS SDK, a few hundred lines
 * instead of a large dependency tree).
 *
 * Rules: every object lives under the optional `prefix`; path-style (`endpoint/bucket/key`) or virtual-host style
 * (`bucket.endpoint/key`) as configured; every request is signed over its payload's SHA-256; a request that fails
 * on the network or with a 5xx answer is tried again twice; every error is in Persian.
 * Never: put the secret key, a signature or an Authorization header in an error or a log.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { assertSafeKey, assertSafePrefix } from '../../../lib/objectKeys.js';
import { publicAddressOf } from '../../../lib/publicAddress.js';
import { type BackupDestination, type DestinationConfig, type NetworkPolicy, PUBLIC_ONLY } from './types.js';

type S3Config = Extract<DestinationConfig, { kind: 's3' }>;

/** Generous enough for a large object over a slow line from Iran; a hung connection still ends. */
const REQUEST_TIMEOUT_MS = 120_000;
/** Pauses before the second and third attempt of a request that failed on the network or with a 5xx. */
const RETRY_DELAYS_MS = [400, 1500];
const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

/** What `signV4` signs: one request, its headers already including `host` and `x-amz-date`. */
export interface SigV4Request {
    method: string;
    /** The canonical URI: each path segment already URI-encoded once (S3 does not encode twice). */
    path: string;
    query: Array<[string, string]>;
    /** Header names in any case; all are signed. */
    headers: Record<string, string>;
    /** Hex SHA-256 of the body (`x-amz-content-sha256` for S3). */
    payloadHash: string;
    region: string;
    service: string;
    accessKey: string;
    secretKey: string;
    /** `YYYYMMDDTHHMMSSZ`, the same value as the `x-amz-date` header. */
    amzDate: string;
}

/**
 * The `Authorization` header value of AWS Signature Version 4 for `request`
 * (docs.aws.amazon.com «Create a signed AWS API request»). Pure: checked against AWS's published test vectors.
 */
export function signV4(request: SigV4Request): string {
    const headers = Object.entries(request.headers)
        .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, ' ')] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const signedHeaders = headers.map(([name]) => name).join(';');
    const canonicalRequest = [
        request.method,
        request.path,
        canonicalQuery(request.query),
        headers.map(([name, value]) => `${name}:${value}\n`).join(''),
        signedHeaders,
        request.payloadHash,
    ].join('\n');
    const day = request.amzDate.slice(0, 8);
    const scope = `${day}/${request.region}/${request.service}/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', request.amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
    let key: Buffer = hmac(`AWS4${request.secretKey}`, day);
    for (const part of [request.region, request.service, 'aws4_request']) key = hmac(key, part);
    const signature = createHmac('sha256', key).update(stringToSign).digest('hex');
    return `AWS4-HMAC-SHA256 Credential=${request.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

/** URI-encodes one component the way SigV4 wants: RFC 3986 unreserved characters kept, everything else `%XX`. */
export function uriEncode(value: string): string {
    return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Where a request for `objectPath` (a full object key, or '' for the bucket) goes: the URL to fetch and the
 * canonical path to sign. Path-style puts the bucket in the path, virtual-host style in the host name.
 */
export function s3RequestTarget(config: S3Config, objectPath: string): { url: URL; path: string } {
    const base = new URL(/^https?:\/\//i.test(config.endpoint) ? config.endpoint : `https://${config.endpoint}`);
    const encodedKey = objectPath.split('/').map(uriEncode).join('/');
    const path = config.pathStyle
        ? `/${uriEncode(config.bucket)}${objectPath ? `/${encodedKey}` : ''}`
        : `/${encodedKey}`;
    const url = new URL(`${base.protocol}//${config.pathStyle ? '' : `${config.bucket}.`}${base.host}${path}`);
    return { url, path };
}

/**
 * The S3-compatible destination for `config`.
 * @throws Error (Persian) at once when the endpoint, bucket or prefix cannot be used.
 */
export function s3Destination(config: S3Config, network: NetworkPolicy = PUBLIC_ONLY): BackupDestination {
    const prefix = normalisedPrefix(config.prefix);
    validate(config, prefix);
    if (!network.privateAllowed && !/^https:\/\//i.test(config.endpoint.trim())) throw new Error('نشانی فضای ابری باید با https:// شروع شود.');
    const fullKey = (key: string) => {
        assertSafeKey(key);
        return prefix ? `${prefix}/${key}` : key;
    };
    const send = async (method: string, objectPath: string, options: SendOptions = {}) => {
        // fetch cannot be told which address to connect to, so the name is checked right before each request.
        if (!network.privateAllowed) await publicAddressOf(s3RequestTarget(config, objectPath).url.hostname, network.resolve);
        return sendSigned(config, method, objectPath, options);
    };

    return {
        kind: 's3',

        async put(key, body) {
            const response = await send('PUT', fullKey(key), { body });
            if (!response.ok) throw await answerError(response, key);
        },

        async get(key) {
            const response = await send('GET', fullKey(key));
            if (response.status === 404) throw new Error(`فایل پشتیبان «${key}» در فضای ابری پیدا نشد.`);
            if (!response.ok) throw await answerError(response, key);
            return new Uint8Array(await response.arrayBuffer());
        },

        async has(key) {
            const response = await send('HEAD', fullKey(key));
            if (response.status === 404) return false;
            if (!response.ok) throw await answerError(response, key);
            return true;
        },

        async list(listPrefix) {
            assertSafePrefix(listPrefix);
            const searched = prefix ? `${prefix}/${listPrefix}` : listPrefix;
            const keys: string[] = [];
            let token = '';
            do {
                const query: Array<[string, string]> = [['list-type', '2'], ['prefix', searched]];
                if (token) query.push(['continuation-token', token]);
                const response = await send('GET', '', { query });
                if (!response.ok) throw await answerError(response, listPrefix);
                const page = parseListPage(await response.text());
                keys.push(...page.keys.map((k) => (prefix ? k.slice(prefix.length + 1) : k)));
                token = page.nextToken;
            } while (token);
            return keys;
        },

        async remove(key) {
            const response = await send('DELETE', fullKey(key));
            if (!response.ok && response.status !== 404) throw await answerError(response, key);
        },

        async check() {
            const probe = `.ortho-probe-${randomBytes(6).toString('hex')}`;
            try {
                await this.put(probe, new TextEncoder().encode('ortho-clinic backup probe'));
                if (!(await this.has(probe))) throw new Error('فایل آزمایشی پس از نوشتن پیدا نشد.');
                await this.remove(probe);
            } catch (error) {
                throw new Error(`نوشتن در فضای ابری ممکن نشد: ${(error as Error).message}`);
            }
        },
    };
}

interface SendOptions {
    query?: Array<[string, string]>;
    body?: Uint8Array;
}

/** Signs and sends one request, trying again after a network error or a 5xx answer. */
async function sendSigned(config: S3Config, method: string, objectPath: string, options: SendOptions): Promise<Response> {
    const { url, path } = s3RequestTarget(config, objectPath);
    const query = options.query ?? [];
    // Written exactly as signed: URLSearchParams would encode spaces as '+', which the signature does not.
    url.search = canonicalQuery(query);
    const payloadHash = options.body ? sha256Hex(options.body) : EMPTY_SHA256;

    for (let attempt = 0; ; attempt++) {
        // A fresh date per attempt: a retried request must not carry a signature that is getting old.
        const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        const headers: Record<string, string> = {
            host: url.host,
            'x-amz-date': amzDate,
            'x-amz-content-sha256': payloadHash,
        };
        const authorization = signV4({
            method, path, query, headers, payloadHash, amzDate,
            region: config.region, service: 's3', accessKey: config.accessKey, secretKey: config.secretKey,
        });
        const { host: _host, ...sent } = headers; // fetch sets Host from the URL itself
        try {
            const response = await fetch(url, {
                method,
                headers: { ...sent, authorization },
                // Node accepts any Uint8Array; the DOM typing asks for one over a plain ArrayBuffer.
                body: options.body as Uint8Array<ArrayBuffer> | undefined,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            if (response.status < 500 || attempt >= RETRY_DELAYS_MS.length) return response;
            await response.body?.cancel();
        } catch (error) {
            if (attempt >= RETRY_DELAYS_MS.length) throw networkError(config, error);
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
}

/** A Persian error for an answer that was not a success, from the store's own error code when it gives one. */
async function answerError(response: Response, key: string): Promise<Error> {
    const code = /<Code>([^<]*)<\/Code>/.exec(await response.text().catch(() => ''))?.[1] ?? '';
    if (code === 'NoSuchBucket') return new Error('سطل (bucket) تعریف‌شده در فضای ابری پیدا نشد.');
    if (response.status === 403 || code === 'SignatureDoesNotMatch' || code === 'InvalidAccessKeyId') {
        return new Error('فضای ابری دسترسی را رد کرد؛ کلید دسترسی، کلید محرمانه، منطقه و نام سطل را بررسی کنید.');
    }
    if (response.status >= 500) return new Error(`فضای ابری پاسخ نداد (خطای ${response.status})؛ کمی بعد دوباره امتحان کنید.`);
    return new Error(`فضای ابری درخواست «${key}» را نپذیرفت (خطای ${response.status}${code ? `، ${code}` : ''}).`);
}

function networkError(config: S3Config, error: unknown): Error {
    const timedOut = (error as Error)?.name === 'TimeoutError';
    let host = config.endpoint;
    try {
        host = s3RequestTarget(config, '').url.host;
    } catch {
        // the endpoint was checked in validate(); keep the raw text if it still cannot be parsed
    }
    return new Error(timedOut
        ? `فضای ابری (${host}) در زمان مقرر پاسخ نداد.`
        : `اتصال به فضای ابری (${host}) برقرار نشد؛ نشانی و اتصال اینترنت سرور را بررسی کنید.`);
}

/** Keys and the continuation token of one ListObjectsV2 page. */
function parseListPage(xml: string): { keys: string[]; nextToken: string } {
    const keys = [...xml.matchAll(/<Contents>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<\/Contents>/g)].map((m) => xmlText(m[1]));
    const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/.test(xml);
    const token = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1];
    return { keys, nextToken: truncated && token ? xmlText(token) : '' };
}

function xmlText(value: string): string {
    return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
        const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
        if (entity[0] !== '#') return named[entity.toLowerCase()];
        return String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10));
    });
}

function canonicalQuery(query: Array<[string, string]>): string {
    return query
        .map(([name, value]) => [uriEncode(name), uriEncode(value)])
        .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
        .map(([name, value]) => `${name}=${value}`)
        .join('&');
}

function normalisedPrefix(prefix: string | undefined): string {
    return (prefix ?? '').replace(/^\/+|\/+$/g, '');
}

function validate(config: S3Config, prefix: string): void {
    // Bucket names are DNS labels on every S3 store; anything else would be put into a host name or a path.
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket)) throw new Error('نام سطل (bucket) فضای ابری معتبر نیست.');
    if (!config.region.trim()) throw new Error('منطقهٔ (region) فضای ابری خالی است.');
    if (!config.accessKey || !config.secretKey) throw new Error('کلید دسترسی و کلید محرمانهٔ فضای ابری را وارد کنید.');
    try {
        s3RequestTarget(config, '');
    } catch {
        throw new Error('نشانی (endpoint) فضای ابری معتبر نیست.');
    }
    if (prefix) assertSafeKey(prefix);
}

function sha256Hex(data: string | Uint8Array): string {
    return createHash('sha256').update(data).digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
    return createHmac('sha256', key).update(data).digest();
}
