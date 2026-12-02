/**
 * The `core` backup destination (decisions/0342): Ortho Core's metered storage, in the clinic's own billing account
 * (the clinic's wallet pays, at the price Core's owners set; none = free), through Core's /api/v1/files.
 *
 * Rules it guarantees:
 * - every object is stored with `X-File-Purpose: backup` and its key as `X-File-Label` (`backup/<key>/part-0001`…),
 *   so a clinic that lost its database can still find its snapshots in Core by listing the labels;
 * - an object larger than Core's 25 MB limit is split into numbered parts and joined again on `get`;
 * - `put` replaces: the old parts are deleted only after the new ones are stored.
 *
 * Never: send anything but encrypted containers and the clear snapshot header; put personal data in a label (keys
 * are ids, hashes and times only).
 */
import { db } from '../../../db/index.js';
import { callCore, callCoreBytes, CoreApiError, coreMessagingEnabled } from '../../messaging/core.js';
import type { BackupDestination } from './types.js';

/** Core keeps at most 25 MB per file; a little under it leaves room for nothing to be cut at the boundary. */
export const CORE_PART_BYTES = 24 * 1024 * 1024;
const LABEL_ROOT = 'backup/';

interface CoreFile {
    id: string;
    label: string | null;
    size_bytes: number;
}

/** The Core account a clinic's backups go to, or null when Core storage is not connected for it. */
export async function coreAccountOf(clinicId: number): Promise<string | null> {
    if (!coreMessagingEnabled()) return null;
    const row = await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicId).executeTakeFirst();
    return row?.core_account_id ?? null;
}

/** A Persian sentence for a failed call to Core's storage. */
function persianError(e: unknown): Error {
    if (e instanceof CoreApiError && e.status === 507) return new Error('فضای ذخیرهٔ مطب در ارتو پر است؛ از «تنظیمات ← بسته‌ها» فضای بیشتر بخرید.');
    if (e instanceof CoreApiError && e.status === 0) return new Error('هستهٔ ارتو پاسخ نداد؛ بعداً دوباره امتحان می‌شود.');
    if (e instanceof CoreApiError) return new Error(`هستهٔ ارتو نپذیرفت (${e.status}).`);
    return e instanceof Error ? e : new Error(String(e));
}

/**
 * The destination for a clinic's Core account. `account` is the clinic's Core billing account id (coreAccountOf).
 * Every method throws a Persian-message Error when Core refuses or cannot be reached.
 */
export function coreDestination(account: string): BackupDestination {
    const query = (prefix: string) => `/files?account=${encodeURIComponent(account)}&purpose=backup&prefix=${encodeURIComponent(LABEL_ROOT + prefix)}`;
    const partsOf = async (key: string): Promise<CoreFile[]> => {
        const { files } = await callCore<{ files: CoreFile[] }>('GET', query(`${key}/part-`));
        return files.filter((f) => f.label?.startsWith(`${LABEL_ROOT}${key}/part-`)).sort((a, b) => (a.label! < b.label! ? -1 : 1));
    };
    const wrap =
        <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
        async (...a: A): Promise<R> => {
            try {
                return await fn(...a);
            } catch (e) {
                throw persianError(e);
            }
        };
    return {
        kind: 'core',
        put: wrap(async (key: string, body: Uint8Array) => {
            const old = await partsOf(key);
            const count = Math.max(1, Math.ceil(body.length / CORE_PART_BYTES));
            for (let i = 0; i < count; i++) {
                const label = `${LABEL_ROOT}${key}/part-${String(i + 1).padStart(4, '0')}`;
                const part = Buffer.from(body.subarray(i * CORE_PART_BYTES, (i + 1) * CORE_PART_BYTES));
                await callCoreBytes('POST', `/files?account=${encodeURIComponent(account)}`, part, { 'X-File-Type': 'application/octet-stream', 'X-File-Purpose': 'backup', 'X-File-Label': label });
            }
            for (const f of old) await callCoreBytes('DELETE', `/files/${encodeURIComponent(f.id)}`);
        }),
        get: wrap(async (key: string) => {
            const parts = await partsOf(key);
            if (!parts.length) throw new Error(`«${key}» در ارتو نیست.`);
            const chunks: Buffer[] = [];
            for (const p of parts) chunks.push(await callCoreBytes('GET', `/files/${encodeURIComponent(p.id)}`));
            return new Uint8Array(Buffer.concat(chunks));
        }),
        has: wrap(async (key: string) => (await partsOf(key)).length > 0),
        list: wrap(async (prefix: string) => {
            const { files } = await callCore<{ files: CoreFile[] }>('GET', query(prefix));
            const keys = files.map((f) => f.label ?? '').filter((l) => l.startsWith(LABEL_ROOT + prefix)).map((l) => l.slice(LABEL_ROOT.length).replace(/\/part-\d{4}$/, ''));
            return [...new Set(keys)];
        }),
        remove: wrap(async (key: string) => {
            for (const f of await partsOf(key)) await callCoreBytes('DELETE', `/files/${encodeURIComponent(f.id)}`);
        }),
        // A real write and delete: listing alone would not show a full quota or a switched-off account.
        check: wrap(async () => {
            const label = `${LABEL_ROOT}check/probe/part-0001`;
            const answer = JSON.parse((await callCoreBytes('POST', `/files?account=${encodeURIComponent(account)}`, Buffer.from('ortho-clinic backup check'), { 'X-File-Type': 'application/octet-stream', 'X-File-Purpose': 'backup', 'X-File-Label': label })).toString('utf8')) as { file: { id: string } };
            await callCoreBytes('DELETE', `/files/${encodeURIComponent(answer.file.id)}`);
        }),
    };
}
