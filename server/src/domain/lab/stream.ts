/**
 * The parts of the lab API that are not JSON: the `/events` stream (server-sent events) and files (photos, ZIPs),
 * signed like `labRequest`.
 */
import { config } from '../../config.js';
import { LabError, LabUnavailable, signLabToken, type LabActor } from './client.js';
import { FakeBinary, fakeEvents, sseFrame, type FakeEvent } from './fake/events.js';
import { fakeLab } from './fake/index.js';

/**
 * The parts of the lab API that are not JSON: the `/events` SSE stream and files (photos, ZIPs).
 * Same token signing as `labRequest`; in `fake` mode the stream comes from the fake lab's event bus
 * and files from handlers that answer with a FakeBinary.
 */
export interface LabStream {
    /** Raw SSE text as the lab sends it (frames may be split across chunks). */
    chunks: AsyncIterable<string>;
    close(): void;
}

export interface LabBinary {
    contentType: string;
    body: Buffer;
    filename?: string;
}

const headers = (a: LabActor, accept: string) => ({ authorization: `Bearer ${signLabToken(a, config.lab.secret)}`, accept });

function fakeStream(a: LabActor, path: string): LabStream {
    const after = Number(new URL(`http://x${path}`).searchParams.get('after') ?? 0) || 0;
    const queue: Array<string | null> = fakeEvents.since(a.clinic.id, after).map(sseFrame);
    let wake: (() => void) | null = null;
    const push = (v: string | null) => {
        queue.push(v);
        wake?.();
        wake = null;
    };
    const onEvent = (e: FakeEvent) => {
        if (e.clinicId === a.clinic.id) push(sseFrame(e));
    };
    fakeEvents.on('event', onEvent);
    const close = () => {
        fakeEvents.off('event', onEvent);
        push(null);
    };
    async function* gen() {
        try {
            for (;;) {
                if (!queue.length) await new Promise<void>((r) => (wake = r));
                const v = queue.shift();
                if (v === null) return;
                if (v !== undefined) yield v;
            }
        } finally {
            fakeEvents.off('event', onEvent);
        }
    }
    return { chunks: gen(), close };
}

export async function labStream(a: LabActor, path: string): Promise<LabStream> {
    if (config.lab.driver === 'fake') return fakeStream(a, path);
    if (config.lab.driver !== 'http') throw new LabUnavailable();
    const ctl = new AbortController();
    let res: Response;
    try {
        res = await fetch(`${config.lab.url}/api/clinic/v1${path}`, { headers: headers(a, 'text/event-stream'), signal: ctl.signal });
    } catch {
        throw new LabUnavailable();
    }
    if (!res.ok || !res.body) throw new LabError(res.status, 'stream_failed');
    const body = res.body;
    async function* gen() {
        const dec = new TextDecoder();
        const reader = body.getReader();
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) return;
                yield dec.decode(value, { stream: true });
            }
        } catch {
            return;
        } finally {
            reader.releaseLock();
        }
    }
    return { chunks: gen(), close: () => ctl.abort() };
}

export async function labBinary(a: LabActor, path: string): Promise<LabBinary> {
    if (config.lab.driver === 'fake') {
        const out = await fakeLab.handle(a, 'GET', path, undefined);
        if (!(out instanceof FakeBinary)) throw new LabError(500, 'not_binary');
        return { body: out.body, contentType: out.contentType, filename: out.filename };
    }
    if (config.lab.driver !== 'http') throw new LabUnavailable();
    let res: Response;
    try {
        res = await fetch(`${config.lab.url}/api/clinic/v1${path}`, { headers: headers(a, '*/*'), signal: AbortSignal.timeout(60_000) });
    } catch {
        throw new LabUnavailable();
    }
    if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new LabError(res.status, json.error ?? 'error');
    }
    const name = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get('content-disposition') ?? '')?.[1];
    return { body: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') ?? 'application/octet-stream', filename: name ? decodeURIComponent(name) : undefined };
}
