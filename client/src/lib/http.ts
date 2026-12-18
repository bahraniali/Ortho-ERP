/** Small JSON calls beside Inertia visits (slot search, pickers, simulation); every write names the tab's clinic. */
import { clinicHeader } from './clinicTab';

/** The session's CSRF token, from the cookie the server sets. */
export function xsrf(): string {
    const m = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
}

export class JsonError extends Error {
    constructor(public status: number, public errors: Record<string, string>, message: string) {
        super(message);
    }
}

/** Options a JSON call may take; `signal` lets an effect cancel a request it no longer needs. */
export type CallOptions = { signal?: AbortSignal };

/**
 * True when the error is a request cancelled through its AbortSignal. Callers skip these: the
 * cancelling effect has already moved on, so a cancelled request is never an error for the user.
 */
export function isAbort(e: unknown): boolean {
    return e instanceof DOMException && e.name === 'AbortError';
}

async function call<T>(method: string, url: string, body?: unknown, { signal }: CallOptions = {}): Promise<T> {
    const r = await fetch(url, {
        method,
        signal,
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(body === undefined ? {} : { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': xsrf(), ...clinicHeader() }) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    // An abort while the body is read rejects r.json(), which the line above turns into `{}`; without
    // this the caller would get an empty object as if it were the answer.
    signal?.throwIfAborted();
    reloadIfClinicChanged(r.status, data);
    if (!r.ok) throw new JsonError(r.status, data.errors ?? {}, data.message ?? 'اتصال برقرار نشد؛ دوباره امتحان کنید');
    return data as T;
}

/**
 * GET a JSON body. Throws JsonError on a non-2xx answer, and a DOMException named AbortError (see
 * isAbort) when `signal` aborts first.
 */
export const getJson = <T>(url: string, options?: CallOptions) => call<T>('GET', url, undefined, options);
export const postJson = <T>(url: string, body: unknown) => call<T>('POST', url, body);
export const putJson = <T>(url: string, body: unknown = {}) => call<T>('PUT', url, body);
/** DELETE with a JSON body naming what to drop (a rule keyed by its target, not an id in the path). */
export const deleteJson = <T>(url: string, body: unknown = {}) => call<T>('DELETE', url, body);

/** Send one file as the raw request body (the server checks its bytes). */
export async function uploadFile<T>(url: string, file: File): Promise<T> {
    const r = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': file.type || 'application/octet-stream', 'X-XSRF-TOKEN': xsrf(), ...clinicHeader() },
        body: file,
    });
    const data = await r.json().catch(() => ({}));
    reloadIfClinicChanged(r.status, data);
    if (!r.ok) throw new JsonError(r.status, data.errors ?? {}, r.status === 413 ? 'حجم فایل زیاد است.' : data.message ?? 'خطا در ارسال فایل');
    return data as T;
}

/**
 * Another tab switched clinic, so the server refused this write (decisions/0388): reload the tab, which then shows
 * the session's clinic and the server's message. The caller still gets the error, so nothing looks saved.
 */
function reloadIfClinicChanged(status: number, data: { clinic_changed?: boolean }): void {
    if (status === 409 && data.clinic_changed) window.setTimeout(() => window.location.reload(), 50);
}
