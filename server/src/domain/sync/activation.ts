/**
 * «فعال‌سازی نسخهٔ ابری» on the clinic server (desktop edition, decisions/0366; contract §11.1): a desktop-only
 * clinic pairs with a cloud mirror made for it, sends it a full copy, then keeps it current; and deactivation,
 * which stops all of that and keeps every local row and file.
 *
 * Rules: only a desktop in mode `standalone` activates; the mirror's address is https (http only to this
 * computer's loopback, for tests and a local proxy); the one-time code travels once, and only its boxes carry
 * the APP_KEY and the secret. `start_seq` is read before the capture triggers are made and the triggers exist
 * before the code is spent, so every change is either in the copy or after `start_seq` in `sync_log`; one
 * activation runs at a time; the switch to `primary` (link, mode, push checkpoint, file queue, copy progress) is
 * one transaction, and any failure before it leaves the clinic as it was (triggers dropped). Activation and
 * deactivation are audited.
 * Never: change a clinic row, delete local data, or keep a secret after deactivation.
 */
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { isDesktop, isPrimary, saveSyncLink, serverId, setClinicMode, syncLink } from '../edition/edition.js';
import { currentSeq, dropCaptureTriggers, ensureCaptureTriggers } from './capture.js';
import { isPairingCode, normalisePairingCode, openPairingBox, sealPairingBox } from './pairingCode.js';
import { schemaName, updateSyncState } from './state.js';

const PAIR_TIMEOUT_MS = 30_000;

/** The Persian answer to each refusal of `POST /api/sync/v1/pair`, on the field the owner should fix. */
const PAIR_REFUSALS: Record<string, [field: 'url' | 'code', message: string]> = {
    bad_code: ['code', 'کد اتصال درست نیست، منقضی شده یا بیش از حد اشتباه وارد شده است. از پشتیبانی کد تازه بخواهید.'],
    already_paired: ['code', 'این نسخهٔ ابری پیش‌تر به سرور مطب دیگری وصل شده است.'],
    schema_mismatch: ['url', 'نسخهٔ برنامه روی سرور مطب و نسخهٔ ابری یکی نیست؛ اول هر دو را به یک نسخه به‌روز کنید.'],
    not_mirror: ['url', 'این نشانی نسخهٔ ابریِ آماده برای اتصال نیست.'],
};

/**
 * The mirror's base URL from what the owner typed: https, no credentials, query or fragment, no trailing slash.
 * Throws ValidationError on `url`.
 */
export function mirrorBaseUrl(input: string): string {
    let url: URL;
    try {
        url = new URL(input.trim());
    } catch {
        throw ValidationError.of('url', 'نشانی نسخهٔ ابری درست نیست؛ مثل https://clinic.example.ir');
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw ValidationError.of('url', 'نشانی نسخهٔ ابری باید با https:// شروع شود.');
    if (url.username || url.password || url.search || url.hash) throw ValidationError.of('url', 'نشانی نسخهٔ ابری درست نیست؛ مثل https://clinic.example.ir');
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/**
 * Pairs this clinic server with the cloud mirror at `url` using its one-time `code`, and starts the full copy
 * (the sync loop sends it; progress on «نسخهٔ ابری»). Called by the settings page and by cloud-to-desktop after a
 * handover that names a mirror.
 * Throws ValidationError (fields `url`, `code`) when this server cannot activate, the input is wrong, the mirror
 * cannot be reached or refuses. Side effects: capture triggers made; the mirror holds this APP_KEY; mode
 * `primary`; link `snapshot` with the sealed secret; push checkpoint, file queue and copy progress reset;
 * audited `cloud.activated`.
 */
export async function activateCloud(url: string, code: string, now = new Date()): Promise<void> {
    if (!isDesktop()) throw ValidationError.of('url', 'نسخهٔ ابری فقط از سرور مطب فعال می‌شود.');
    if (isPrimary()) throw ValidationError.of('url', 'نسخهٔ ابری این مطب پیش‌تر فعال شده است.');
    const baseUrl = mirrorBaseUrl(url);
    const normalised = normalisePairingCode(code);
    if (!isPairingCode(normalised)) throw ValidationError.of('code', 'کد اتصال ۱۲ نویسه است، مثل ABCD-EFGH-JKMN.');
    // One activation at a time: a second one failing (the code already spent) would drop the triggers the first
    // one, about to become primary, depends on.
    if (activating) throw ValidationError.of('url', 'فعال‌سازی نسخهٔ ابری در جریان است؛ چند لحظه بعد صفحه را تازه کنید.');
    activating = true;
    try {
        await activateOnce(baseUrl, normalised, now);
    } finally {
        activating = false;
    }
}

/** Set while `activateCloud` runs; the clinic server is one process, so a flag serialises it. */
let activating = false;

async function activateOnce(baseUrl: string, normalised: string, now: Date): Promise<void> {
    // Read before the triggers exist, when nothing can write `sync_log`: every change after this seq is captured
    // and none can still be uncommitted below it, so nothing the copy misses is skipped by the push. Replaying
    // a change the copy already holds is harmless (REPLACE and DELETE are idempotent).
    const startSeq = await currentSeq();
    await ensureCaptureTriggers();
    try {
        const link = await pair(baseUrl, normalised);
        await db().transaction().execute(async (tx) => {
            await saveSyncLink({ role: 'primary', linkId: link.linkId, peerUrl: baseUrl, secret: link.secret, state: 'snapshot', pairedAt: now, lastError: null, pairingCodeHash: null, pairingExpiresAt: null }, tx);
            await updateSyncState({ pushed_through: 0, applied_through: 0, last_change_at: null, last_attempt_at: null, last_success_at: null, next_attempt_at: null, failures: 0, last_error: null }, tx);
            // A file sent to an earlier mirror is not on this one.
            await tx.deleteFrom('sync_file_queue').execute();
            await tx
                .updateTable('sync_snapshot')
                .set({ phase: 'idle', start_seq: startSeq, table_name: null, after_pk: null, tables_done: 0, tables_total: 0, rows_sent: 0, started_at: now, finished_at: null, last_error: null })
                .where('id', '=', 1)
                .execute();
            await setClinicMode('primary', tx);
            await audit('cloud.activated', null, { peer_url: baseUrl }, tx);
        });
    } catch (e) {
        await dropCaptureTriggers().catch((err) => logger.error({ err }, 'dropping capture triggers after a failed activation'));
        throw e;
    }
}

/** Presents the code to the mirror; returns the link id and the opened secret. Throws ValidationError. */
async function pair(baseUrl: string, code: string): Promise<{ linkId: string; secret: string }> {
    const clinics = await db().selectFrom('clinics').select(['id', 'name']).orderBy('id').execute();
    const body = { code, server_id: serverId(), schema: await schemaName(), version: config.version, clinics, app_key_box: sealPairingBox(code, 'app-key', config.appKey) };
    let res: Response;
    try {
        res = await fetch(`${baseUrl}/api/sync/v1/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(PAIR_TIMEOUT_MS) });
    } catch {
        throw ValidationError.of('url', 'به این نشانی وصل نشد؛ نشانی و اینترنت سرور مطب را بررسی کنید.');
    }
    const answer = (await res.json().catch(() => ({}))) as { error?: string; link_id?: string; secret_box?: string };
    if (res.status !== 200) {
        const [field, message] = PAIR_REFUSALS[answer.error ?? ''] ?? ['url', `نسخهٔ ابری اتصال را نپذیرفت (${res.status}).`];
        throw ValidationError.of(field, message);
    }
    if (!/^[0-9a-f]{32}$/.test(answer.link_id ?? '') || !answer.secret_box) throw ValidationError.of('url', 'پاسخ نسخهٔ ابری درست نبود.');
    try {
        return { linkId: answer.link_id!, secret: openPairingBox(code, 'sync-secret', answer.secret_box) };
    } catch {
        throw ValidationError.of('url', 'پاسخ نسخهٔ ابری درست نبود.');
    }
}

/**
 * Stops the cloud copy: mode `standalone`, capture triggers dropped, the link off and its secret erased. Every
 * local row and file stays; the mirror keeps the copy it has until the cloud operator removes it.
 * Throws ValidationError when there is nothing to deactivate. Side effects: audited `cloud.deactivated`.
 */
export async function deactivateCloud(): Promise<void> {
    const link = await syncLink();
    if (!isDesktop() || (!isPrimary() && (!link || link.state === 'off'))) throw ValidationError.of('cloud', 'نسخهٔ ابری برای این مطب فعال نیست.');
    await db().transaction().execute(async (tx) => {
        await setClinicMode('standalone', tx);
        await saveSyncLink({ state: 'off', secret: null, lastError: null }, tx);
        await audit('cloud.deactivated', null, { peer_url: link?.peerUrl ?? null }, tx);
    });
    await dropCaptureTriggers();
}

/**
 * Why the copy or the link last failed, for «نسخهٔ ابری» (Persian, written by the snapshot step); null when
 * nothing failed or this server has no link.
 */
export async function cloudLinkError(): Promise<string | null> {
    return (await syncLink())?.lastError ?? null;
}
