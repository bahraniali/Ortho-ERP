/**
 * The client for ORTHO Lab's clinic API (`/api/clinic/v1`, contract in docs/lab-api.md), with request signing and
 * the http, fake and off drivers (`LAB_DRIVER`).
 * Rules it guarantees: every call names one doctor of this clinic and the acting person; with the driver off every
 * call fails with LabUnavailable and the lab's screens are hidden.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { fakeLab } from './fake/index.js';

/**
 * The client for ORTHO Lab's clinic API (`/api/clinic/v1`, contract in docs/lab-api.md). Every call
 * is made for one doctor of this clinic (the lab keys doctors by mobile) by one acting person.
 * `LAB_DRIVER=http` talks to the lab; `fake` answers in-process (tests, development); `off` means the
 * modules are hidden and any call fails with LabUnavailable.
 */
export interface LabActor {
    clinic: { id: number; name: string };
    /** The doctor whose patients the call is about. */
    doctor: { mobile: string; name: string };
    /** Who is acting: 'doctor' | 'secretary' | 'owner' and their name. */
    role: 'doctor' | 'secretary' | 'owner';
    actorName: string;
}

export class LabError extends Error {
    constructor(
        public readonly status: number,
        public readonly code: string,
        public readonly fields: Record<string, string> = {},
    ) {
        super(code);
    }
}

export class LabUnavailable extends Error {
    constructor() {
        super('lab_unavailable');
    }
}

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

const b64 = (s: string) => Buffer.from(s).toString('base64url');

/** Same bytes as the lab's `signClinicToken`: HS256 over header.payload. */
export function signLabToken(a: LabActor, secret: string, ttlSeconds = 300, now = Math.floor(Date.now() / 1000)): string {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(
        JSON.stringify({
            iss: 'ortho-clinic',
            clinic_id: a.clinic.id,
            clinic_name: a.clinic.name,
            mobile: a.doctor.mobile,
            name: a.doctor.name,
            role: a.role,
            actor_name: a.actorName,
            iat: now,
            exp: now + ttlSeconds,
        }),
    );
    return `${head}.${body}.${crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
}

export const labEnabled = () => config.lab.driver === 'http' || config.lab.driver === 'fake';

export async function labRequest<T = unknown>(a: LabActor, method: Method, path: string, body?: unknown): Promise<T> {
    if (config.lab.driver === 'fake') return fakeLab.handle(a, method, path, body) as Promise<T>;
    if (config.lab.driver !== 'http') throw new LabUnavailable();
    let res: Response;
    try {
        res = await fetch(`${config.lab.url}/api/clinic/v1${path}`, {
            method,
            headers: { authorization: `Bearer ${signLabToken(a, config.lab.secret)}`, 'content-type': 'application/json', accept: 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(15_000),
        });
    } catch {
        throw new LabUnavailable();
    }
    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) throw new LabError(res.status, String(json.error ?? 'error'), (json.fields as Record<string, string>) ?? {});
    return json as T;
}

/** A file the lab streamed back: its bytes and what the lab said it is. */
export interface LabFile {
    body: Buffer;
    mime: string;
    name: string;
}

/** The largest file the clinic relays (scans and plan videos); a bigger one is refused, not buffered. */
export const MAX_LAB_FILE_BYTES = 200 * 1024 * 1024;

/**
 * GET a file from the lab (a case document, a plan's video) for one actor. The bytes are held in
 * memory to be relayed once; the clinic never stores, opens or runs them. Errors: LabError (404 …),
 * LabUnavailable.
 */
export async function labFile(a: LabActor, path: string): Promise<LabFile> {
    if (config.lab.driver === 'fake') {
        const f = (await fakeLab.handle(a, 'GET', path, undefined)) as { file?: LabFile };
        if (!f?.file) throw new LabError(404, 'not_found');
        return f.file;
    }
    if (config.lab.driver !== 'http') throw new LabUnavailable();
    let res: Response;
    try {
        res = await fetch(`${config.lab.url}/api/clinic/v1${path}`, { headers: { authorization: `Bearer ${signLabToken(a, config.lab.secret)}` }, signal: AbortSignal.timeout(120_000) });
    } catch {
        throw new LabUnavailable();
    }
    if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new LabError(res.status, String(json.error ?? 'error'));
    }
    if (Number(res.headers.get('content-length') ?? 0) > MAX_LAB_FILE_BYTES) throw new LabError(413, 'too_large');
    const body = Buffer.from(await res.arrayBuffer());
    const disposition = res.headers.get('content-disposition') ?? '';
    const name = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
    return { body, mime: res.headers.get('content-type') ?? 'application/octet-stream', name: name ? decodeURIComponent(name) : 'file' };
}

/** `lab(actor).get('/patients')`, `.post('/patients/attach', {...})`. */
export const lab = (a: LabActor) => ({
    get: <T = unknown>(path: string) => labRequest<T>(a, 'GET', path),
    post: <T = unknown>(path: string, body?: unknown) => labRequest<T>(a, 'POST', path, body),
    put: <T = unknown>(path: string, body?: unknown) => labRequest<T>(a, 'PUT', path, body),
    del: <T = unknown>(path: string) => labRequest<T>(a, 'DELETE', path),
});
