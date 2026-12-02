/**
 * The clinic's side of Ortho Core's messaging API (Core docs/integrations/messaging.md,
 * clinic decisions/0008): each clinic has one billing account in Core with a rial wallet, and
 * every message to a patient is sent and charged there.
 *
 * Responsible for: calling Core's /api/v1 with the clinic product's client id and secret,
 * connecting a clinic to its Core account, reading the wallet, and handing Core one message.
 *
 * Rules it guarantees:
 * - a clinic has at most one Core account, keyed by its own id (`external_ref`), so connecting
 *   twice finds the same account and never opens a second wallet;
 * - the wallet's owner in Core is the Ortho account (Core person) of the staff member who connected
 *   it; a staff member not linked yet is linked through Core's /users/ensure first (decisions/0031);
 * - every message carries an idempotency key, so a retried call is never charged twice;
 * - on the desktop edition (decisions/0360) a message Core cannot be reached for goes to
 *   `core_outbox` with that same key and the worker sends it later (messaging/coreOutbox.ts),
 *   except an urgent one (a code useless minutes later), which fails as before; and once Core did
 *   not answer, calls fail at once for a minute instead of each waiting for the timeout.
 *
 * Never: send the client secret anywhere but Core, log message text (it can name a patient), or
 * call Core from the browser. Off while the clinic has no Core client id and secret (ORTHO_CORE_*).
 */
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { seal } from '../../lib/crypto.js';
import { isDesktop } from '../edition/edition.js';
import { coreConnected, ensureCoreLink } from '../identity/coreSignIn.js';
import type { AuthUser } from '../identity/users.js';
import { coreKnownUnreachable, noteCoreAnswer } from '../system/connectivity.js';
import { frozenMessage } from '../handover/hold.js';

/** A billing account as Core returns it. Amounts are rials. */
export interface CoreAccount {
    id: string;
    name: string;
    external_ref: string;
    balance_rials: number;
    active: boolean;
}

/** What can be sent now and at what price (Core's GET /channels). */
export interface CoreChannels {
    sms: { available: boolean; price_per_part_rials: number | null };
    bale: { available: boolean; price_rials: number | null; join_url: string | null };
}

/** One message as Core tracks it. */
export interface CoreMessage {
    id: string;
    channel: 'sms' | 'bale';
    status: 'queued' | 'sending' | 'sent' | 'failed';
    parts: number;
    price_rials: number;
    error: string | null;
}

/**
 * Core answered with an error, or could not be reached (`status` 0). `code` is Core's error code
 * (unauthorized, insufficient_balance, forbidden, not_found, invalid, too_many_requests, unavailable).
 */
export class CoreApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
        this.name = 'CoreApiError';
    }
}

/** Core may accept the same message later: no answer, its own error, or too many calls. */
export const worthRetrying = (e: CoreApiError) => e.status === 0 || e.status === 429 || e.status >= 500;

/** Whether this server can talk to Core at all (ORTHO_CORE_URL, client id and secret). */
export function coreMessagingEnabled(): boolean {
    return coreConnected();
}

/** Core's own address (ORTHO_CORE_URL, or the old ORTHO_SSO_ISSUER without /oidc). */
export const coreBase = () => config.core.url;


const CALL_TIMEOUT_MS = 10_000;

/**
 * One call to Core's product API (/api/v1, HTTP Basic with the SSO client id and secret). Used for
 * messaging here, for grants in multiClinic/signup.ts and for AI (domain/automation/plainWords.ts).
 * `timeoutMs` is longer for AI, which takes seconds to answer. Throws CoreApiError on any answer but
 * 2xx, or when Core is down.
 */
export async function callCore<T>(method: 'GET' | 'POST', path: string, body?: object, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
    const { clientId, clientSecret } = config.core;
    const auth = Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64');
    // A clinic server without internet would otherwise make every page and tick wait for the timeout.
    if (isDesktop() && coreKnownUnreachable()) throw new CoreApiError(0, 'unreachable', 'Ortho Core did not answer');
    let res: Response;
    try {
        res = await fetch(`${coreBase()}/api/v1${path}`, {
            method,
            headers: { Authorization: `Basic ${auth}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (err) {
        // A call with its own timeout (AI's long draft, its 3 s status check) that ran out says Core
        // was slow, not gone: marking it unreachable would stop every live page and queue every
        // message for a minute. A refused or unresolved connection, or the default timeout, does.
        const ownTimeoutRanOut = err instanceof Error && err.name === 'TimeoutError' && timeoutMs !== CALL_TIMEOUT_MS;
        if (!ownTimeoutRanOut) noteCoreAnswer(false);
        logger.warn({ err, path }, 'Ortho Core did not answer');
        throw new CoreApiError(0, 'unreachable', 'Ortho Core did not answer');
    }
    noteCoreAnswer(true);
    const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (!res.ok) {
        // Logged because a refusal (e.g. 403 without «اجازهٔ ارسال پیام») was silent before and
        // made every page wait on Core in 0.4.1 with nothing in the journal to show why.
        logger.warn({ path, status: res.status, error: json.error }, 'Ortho Core refused the call');
        throw new CoreApiError(res.status, json.error ?? 'error', json.message ?? `Ortho Core answered ${res.status}`);
    }
    return json as T;
}

/**
 * Send or fetch bytes through Core's file API (domain/files/files.ts). `body` is sent as
 * application/octet-stream. Returns the raw answer on 2xx; throws CoreApiError otherwise.
 */
export async function callCoreBytes(method: 'GET' | 'POST' | 'DELETE', path: string, body?: Buffer, headers: Record<string, string> = {}): Promise<Buffer> {
    const { clientId, clientSecret } = config.core;
    const auth = Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64');
    let res: Response;
    try {
        res = await fetch(`${coreBase()}/api/v1${path}`, {
            method,
            headers: { Authorization: `Basic ${auth}`, ...(body ? { 'Content-Type': 'application/octet-stream' } : {}), ...headers },
            body: body ? new Uint8Array(body) : undefined,
            // Files are larger than messages: a 15 MB scan on a slow link needs more than ten seconds.
            signal: AbortSignal.timeout(60_000),
        });
    } catch (err) {
        logger.warn({ err, path }, 'Ortho Core did not answer');
        throw new CoreApiError(0, 'unreachable', 'Ortho Core did not answer');
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
        let json: { error?: string; message?: string } = {};
        try {
            json = JSON.parse(bytes.toString('utf8'));
        } catch {
            // Not JSON: keep the status only.
        }
        throw new CoreApiError(res.status, json.error ?? 'error', json.message ?? `Ortho Core answered ${res.status}`);
    }
    return bytes;
}

async function clinicRow(clinicId: number) {
    return db().selectFrom('clinics').select(['id', 'name', 'core_account_id']).where('id', '=', clinicId).executeTakeFirstOrThrow();
}

/**
 * Open (or find) the clinic's billing account in Core and remember its id. The connecting staff
 * member's Ortho account becomes the wallet's owner in Core.
 * Throws ValidationError when messaging is off or the person could not be linked to a Core
 * account (`ensureCoreLink`); CoreApiError when Core refuses.
 * Side effects: an account in Core; audit `clinic.wallet_connected`.
 */
export async function connectClinicWallet(user: AuthUser): Promise<CoreAccount> {
    if (!coreMessagingEnabled()) throw new ValidationError({ core: 'اتصال به ارتو روی این سرور تنظیم نشده است.' });
    const owner = await ensureCoreLink(user.id);
    if (!owner) throw new ValidationError({ core: 'حساب شما به ارتو وصل نشد. چند دقیقه دیگر دوباره امتحان کنید یا با پشتیبانی ارتو تماس بگیرید.' });
    return openClinicAccount(user.clinic!.clinicId, owner);
}

/**
 * The same for a clinic just made by web sign-up, owned by the Ortho account `ownerSub`.
 * Throws CoreApiError when Core refuses or cannot be reached.
 * Side effects: an account in Core; audit `clinic.wallet_connected`.
 */
export async function openClinicAccount(clinicId: number, ownerSub: string): Promise<CoreAccount> {
    const clinic = await clinicRow(clinicId);
    const { account } = await callCore<{ account: CoreAccount }>('POST', '/accounts', { external_ref: String(clinic.id), name: clinic.name, owner: ownerSub });
    if (clinic.core_account_id !== account.id) {
        await db().updateTable('clinics').set({ core_account_id: account.id }).where('id', '=', clinic.id).execute();
    }
    await audit('clinic.wallet_connected', { type: 'clinic', id: clinic.id }, { account: account.id });
    return account;
}

/** Where Core sends the payer back after a top-up started here. */
export const TOPUP_RETURN_PATH = '/settings/wallet/return';

/**
 * Start an online top-up of the clinic's wallet from the clinic (owner's decision 2026-10-25:
 * the doctor stays in the clinic; Core's decisions/0012). Returns the gateway address.
 * Throws ValidationError 'amount' (wallet not connected, no Ortho account, bad amount, Core
 * unreachable or top-ups off). Side effect: a pending payment in Core.
 */
export async function startClinicTopUp(user: AuthUser, amountRials: unknown): Promise<string> {
    const { core_account_id: accountId } = await clinicRow(user.clinic!.clinicId);
    if (!coreMessagingEnabled() || !accountId) throw ValidationError.of('amount', 'اول کیف پول مطب را وصل کنید.');
    const sub = await ensureCoreLink(user.id);
    if (!sub) throw ValidationError.of('amount', 'حساب شما به ارتو وصل نشد. چند دقیقه دیگر دوباره امتحان کنید یا با پشتیبانی ارتو تماس بگیرید.');
    const amount = Number(latinDigits(String(amountRials ?? '')).replace(/[^0-9]/g, ''));
    try {
        const { url } = await callCore<{ url: string }>('POST', `/accounts/${encodeURIComponent(accountId)}/topups`, { amount, sub, return_url: new URL(TOPUP_RETURN_PATH, config.appUrl).href });
        return url;
    } catch (e) {
        if (!(e instanceof CoreApiError)) throw e;
        if (e.status === 422) throw ValidationError.of('amount', 'مبلغ باید دست‌کم ۱۰٬۰۰۰ ریال (۱٬۰۰۰ تومان) باشد.');
        if (e.status === 404) throw ValidationError.of('amount', 'پرداخت آنلاین در حساب ارتو هنوز روشن نیست.');
        throw ValidationError.of('amount', 'درگاه پرداخت در دسترس نیست. چند دقیقه دیگر دوباره امتحان کنید.');
    }
}

/** What the settings page shows about the clinic's messaging and wallet. */
export type ClinicWallet =
    | { state: 'off' }
    | { state: 'not_connected' }
    | { state: 'unreachable'; error: string }
    | { state: 'connected'; account: CoreAccount; channels: CoreChannels };

/**
 * The clinic's wallet and Core's channels, read live from Core. Never throws for Core's
 * failures: the page shows them as `unreachable` with Core's message.
 */
export async function clinicWallet(clinicId: number): Promise<ClinicWallet> {
    if (!coreMessagingEnabled()) return { state: 'off' };
    const { core_account_id: accountId } = await clinicRow(clinicId);
    if (!accountId) return { state: 'not_connected' };
    try {
        const [{ account }, channels] = await Promise.all([callCore<{ account: CoreAccount }>('GET', `/accounts/${encodeURIComponent(accountId)}`), callCore<CoreChannels>('GET', '/channels')]);
        return { state: 'connected', account, channels };
    } catch (e) {
        if (e instanceof CoreApiError) return { state: 'unreachable', error: e.message };
        throw e;
    }
}

/** One message to hand Core. `key` names what the message is about, e.g. "appointment-981-reminder". */
export interface OutgoingMessage {
    to: string;
    text: string;
    key: string;
    channel?: 'auto' | 'sms' | 'bale';
    /**
     * Useless if it arrives late (a sign-in or signature code): never put in the outbox, so the
     * caller learns at once that it was not sent (decisions/0360).
     */
    urgent?: boolean;
}

/** What sending gave: Core's message, or (desktop, Core unreachable) the outbox's, `status: 'queued'`. */
export interface SentMessage {
    message: CoreMessage;
    /** The wallet after the charge; null while the message waits in the outbox. */
    balance_rials: number | null;
}

/** Core's idempotency key of a clinic's message: Core's keys are unique per product, not per clinic. */
export const messageIdempotencyKey = (clinicId: number, key: string) => `clinic-${clinicId}-${key}`;

/**
 * Send one message from the clinic's wallet. Core charges it when accepted and refunds it if it
 * cannot be delivered; sending the same `key` again returns the first message, uncharged.
 * On the desktop edition, when Core cannot be reached, a message that is not `urgent` is queued in
 * `core_outbox` and sent later with the same key (decisions/0360).
 * Throws ValidationError when the clinic has no Core account or is on hold or moved to its clinic server
 * (decisions/0367); CoreApiError when Core refuses (insufficient_balance, unavailable…) or cannot be reached
 * and the message is not queued.
 * Side effects: a charge in the wallet, or a `core_outbox` row.
 */
export async function sendClinicMessage(clinicId: number, m: OutgoingMessage): Promise<SentMessage> {
    // cloud-to-desktop: a clinic moved to its clinic server sends from there; a stale copy here must not (decisions/0367).
    const frozen = await frozenMessage(clinicId);
    if (frozen) throw new ValidationError({ core: frozen });
    const { core_account_id: accountId } = await clinicRow(clinicId);
    if (!accountId) throw new ValidationError({ core: 'کیف پول پیام‌رسانی مطب هنوز وصل نشده است.' });
    const idempotencyKey = messageIdempotencyKey(clinicId, m.key);
    try {
        return await postClinicMessage(accountId, m, idempotencyKey);
    } catch (e) {
        if (e instanceof CoreApiError && e.status === 0 && isDesktop() && !m.urgent) return queueForLater(clinicId, m, idempotencyKey);
        throw e;
    }
}

/** Hand Core one message under `idempotencyKey`. Throws CoreApiError. Side effect: a charge in the wallet. */
export function postClinicMessage(accountId: string, m: OutgoingMessage, idempotencyKey: string): Promise<SentMessage> {
    return callCore('POST', '/messages', { account: accountId, to: m.to, text: m.text, channel: m.channel ?? 'auto', idempotency_key: idempotencyKey });
}

/**
 * Put a message in `core_outbox` (text sealed: it can name a patient). Queuing the same key twice
 * keeps the first row, as Core would. Sent by messaging/coreOutbox.ts.
 */
async function queueForLater(clinicId: number, m: OutgoingMessage, idempotencyKey: string): Promise<SentMessage> {
    const now = new Date();
    const stored: OutgoingMessage = { to: m.to, text: m.text, key: m.key, channel: m.channel ?? 'auto' };
    await db()
        .insertInto('core_outbox')
        .ignore()
        .values({ clinic_id: clinicId, idempotency_key: idempotencyKey, message_sealed: seal(JSON.stringify(stored))!, status: 'queued', next_attempt_at: now, created_at: now })
        .execute();
    const row = await db().selectFrom('core_outbox').select('id').where('idempotency_key', '=', idempotencyKey).executeTakeFirstOrThrow();
    logger.info({ clinic: clinicId, outbox: row.id }, 'message queued until Ortho Core answers');
    return { message: { id: `outbox-${row.id}`, channel: m.channel === 'bale' ? 'bale' : 'sms', status: 'queued', parts: 0, price_rials: 0, error: null }, balance_rials: null };
}
