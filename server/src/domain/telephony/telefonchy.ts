/**
 * Telefonchy's web service (decisions/0139; https://github.com/telefonchy/webservice-document): the
 * three calls the clinic makes — its services with their extensions, «Smart Call» (ring the staff
 * member's extension, then dial the patient) and the state of one Smart Call.
 *
 * Rules: every request carries the clinic's token in the `webservice-token` header and gives up after
 * ten seconds; answers are read defensively (the documented shapes are examples, not a schema).
 * Never: log the token, or send it anywhere but Telefonchy's address (config.telephony).
 */
import { config } from '../../config.js';
import { fromJalali, zonedInstant } from '../../lib/time.js';

/** Telefonchy refused or could not be reached; `message` is for the clinic's staff, in Persian. */
export class TelephonyError extends Error {}

/** A Telefonchy service: one phone line setup with its extensions. */
export interface PhoneService { id: string; name: string; extens: string[] }

/** The states of a Smart Call, as Telefonchy names them. Final ones end the wait. */
export const SMART_CALL_FINAL = ['answered', 'failed'] as const;

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

async function request(token: string, path: string, query: Record<string, string> = {}): Promise<unknown> {
    const url = `${config.telephony.telefonchyUrl}${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;
    let res: Response;
    try {
        // Telefonchy's pages spell the header both ways (`webservice-token` for the services,
        // `webservice_token` for the call list), so both are sent.
        res = await fetch(url, { headers: { 'webservice-token': token, webservice_token: token, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    } catch {
        throw new TelephonyError('تلفنچی در دسترس نیست. کمی بعد دوباره امتحان کنید.');
    }
    const body = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403) throw new TelephonyError('تلفنچی رمز اتصال را نپذیرفت. رمز اتصال را از پنل تلفنچی دوباره بردارید.');
    if (!res.ok) throw new TelephonyError(text(asObj(body).message) ?? 'تلفنچی درخواست را نپذیرفت.');
    return body;
}

/** The services this token reaches, each with its extensions. Errors: TelephonyError. */
export async function phoneServices(token: string): Promise<PhoneService[]> {
    const body = await request(token, '/webservice/v1/services');
    const list = Array.isArray(body) ? body : Array.isArray(asObj(body).data) ? (asObj(body).data as unknown[]) : [];
    return list.flatMap((raw) => {
        const s = asObj(raw);
        const id = text(s.service_id) ?? text(s.id);
        if (!id) return [];
        const extens = (Array.isArray(s.extens) ? s.extens : []).flatMap((e) => {
            const x = text(e) ?? text(asObj(e).exten) ?? text(asObj(e).number) ?? text(asObj(e).id);
            return x ? [x] : [];
        });
        return [{ id, name: text(s.name) ?? text(s.title) ?? id, extens }];
    });
}

/** Ring `exten`, then dial `to`, through `serviceId`. Result: Telefonchy's request id. Errors: TelephonyError. */
export async function smartCall(token: string, c: { serviceId: string; exten: string; to: string }): Promise<string> {
    const body = asObj(await request(token, '/webservice/v1/smartcall', { service_id: c.serviceId, exten: c.exten, to: c.to }));
    const id = text(body.request_id) ?? text(asObj(body.data).request_id);
    if (!id) throw new TelephonyError('تلفنچی تماس را نپذیرفت.');
    return id;
}

/** The state of a Smart Call: queued, routing, dialing, answered or failed. Errors: TelephonyError. */
export async function smartCallStatus(token: string, requestId: string): Promise<string> {
    const body = asObj(await request(token, `/webservice/v1/smartcall/status/${encodeURIComponent(requestId)}`));
    return text(body.status) ?? text(asObj(body.data).status) ?? 'queued';
}

/** One finished call as Telefonchy reports it (its end-of-call record, or a row of its call list). */
export interface CallRecord {
    callId: string;
    serviceId: string | null;
    type: 'incoming' | 'outgoing' | 'local';
    /** ANSWERED, BUSY, NO ANSWER or CONGESTION. */
    status: string;
    /** The other party: the caller of an incoming call, the called number of an outgoing one. */
    number: string;
    /** The name in Telefonchy's phone book for that number, if any. */
    contactName: string | null;
    waitSeconds: number | null;
    talkSeconds: number | null;
    startedAt: Date | null;
    endedAt: Date | null;
}

const seconds = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/**
 * Telefonchy's times are Tehran wall-clock, in the Jalali calendar ("1399-04-21 12:02:18"); a
 * Gregorian date is read too, in case the format changes. Null when unreadable.
 */
export function telefonchyTime(v: unknown): Date | null {
    const m = typeof v === 'string' ? /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})/.exec(v.trim()) : null;
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1).map(Number);
    try {
        const day = y < 1700 ? fromJalali(y, mo, d) : `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const at = zonedInstant(day, h * 60 + mi);
        return Number.isNaN(at.getTime()) ? null : at;
    } catch {
        return null;
    }
}

/** Read one call record defensively; null when it lacks a call id, a type or a number. */
export function readCallRecord(raw: unknown): CallRecord | null {
    const c = asObj(raw);
    const callId = text(c.call_id);
    const type = text(c.type);
    if (!callId || (type !== 'incoming' && type !== 'outgoing' && type !== 'local')) return null;
    const party = asObj(type === 'outgoing' ? c.call_dest : c.call_source);
    const number = text(party.number);
    if (!number) return null;
    return {
        callId: callId.slice(0, 40),
        serviceId: text(c.service_id),
        type,
        status: (text(c.status) ?? 'UNKNOWN').toUpperCase().slice(0, 20),
        number,
        contactName: text(asObj(party.contact).name),
        waitSeconds: seconds(c.time_wait),
        talkSeconds: seconds(c.time_talk),
        startedAt: telefonchyTime(c.created_at),
        endedAt: telefonchyTime(c.ended_at),
    };
}

/** The newest calls of a service (the first page of Telefonchy's call list). Errors: TelephonyError. */
export async function latestCalls(token: string, serviceId: string): Promise<CallRecord[]> {
    const body = asObj(await request(token, '/webservice/v1/calls', { service_id: serviceId, page: '1', sort: 'DESC' }));
    const calls = asObj(body.data).calls;
    return (Array.isArray(calls) ? calls : []).flatMap((c) => readCallRecord(c) ?? []);
}
