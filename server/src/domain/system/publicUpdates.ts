/**
 * New versions for a self-hosted public install (decisions/0376): a server that takes no updates from Ortho Core reads
 * the public repository's LATEST.json every few hours and tells whoever manages the settings that a newer version is
 * out, with the one command that installs it (`sudo ortho-clinic-update`).
 *
 * Rules it guarantees:
 * - only a server without Core's agent key asks (an official server gets its updates from Core) and never a mirror;
 * - the request is a plain GET of a public file: nothing about the clinic, its patients or this server is sent;
 * - a failed check keeps the last known version and records why; it never throws into the worker.
 * Never: download or install anything. Installing stays the root command's job (deploy/ortho-clinic-git-update.sh),
 * which checks the package against the release's SHA256SUMS.
 */
import { config } from '../../config.js';
import { compareVersions } from '../../connector/index.js';
import { db } from '../../db/index.js';
import { isMirror } from '../edition/edition.js';

/** Hours between two checks; a release a day at most, so a few hours' delay costs nothing. */
const CHECK_EVERY_MS = 6 * 3_600_000;
const FETCH_TIMEOUT_MS = 10_000;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$/;

/** The newer public version a manager is told about. */
export interface PublicUpdate {
    version: string;
    notes_url: string | null;
}

/** True when this server should look for public versions itself. */
export function checksPublicUpdates(): boolean {
    return !!config.publicUpdatesUrl && !config.core.agentKey && !isMirror();
}

/**
 * Reads LATEST.json (`{ "version": "0.28.0", "notes": "<https page or a path beside it>" }`) into a version and an absolute notes URL.
 * Throws when the body is not that shape.
 */
export function parseLatest(body: unknown, url: string): PublicUpdate {
    const latest = body as { version?: unknown; notes?: unknown };
    if (typeof latest?.version !== 'string' || !VERSION.test(latest.version)) throw new Error('LATEST.json has no valid version');
    // Only a path beside LATEST.json or an https page: the link is drawn for a manager, so never another scheme.
    const notes = typeof latest.notes === 'string' && (/^[0-9A-Za-z._/-]+$/.test(latest.notes) || /^https:\/\/[^\s"<>]+$/.test(latest.notes)) ? new URL(latest.notes, url).toString() : null;
    return { version: latest.version, notes_url: notes };
}

async function fetchLatest(url: string): Promise<PublicUpdate> {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseLatest(await res.json(), url);
}

/**
 * The worker's step: checks once every CHECK_EVERY_MS on a server that `checksPublicUpdates()`.
 * Returns 1 when it asked, else 0. Side effect: the `public_update_state` row (version or the error) is written.
 */
export async function checkPublicUpdate(now = new Date(), fetcher: (url: string) => Promise<PublicUpdate> = fetchLatest): Promise<number> {
    if (!checksPublicUpdates()) return 0;
    const row = await db().selectFrom('public_update_state').select('checked_at').where('id', '=', 1).executeTakeFirst();
    if (row && now.getTime() - row.checked_at.getTime() < CHECK_EVERY_MS) return 0;
    let state: { latest_version?: string; notes_url?: string | null; last_error: string | null };
    try {
        const latest = await fetcher(config.publicUpdatesUrl);
        state = { latest_version: latest.version, notes_url: latest.notes_url, last_error: null };
    } catch (e) {
        state = { last_error: String((e as Error).message ?? e).slice(0, 300) };
    }
    await db().insertInto('public_update_state').values({ id: 1, latest_version: state.latest_version ?? null, notes_url: state.notes_url ?? null, checked_at: now, last_error: state.last_error })
        .onDuplicateKeyUpdate({ ...state, checked_at: now })
        .execute();
    return 1;
}

/** The public version newer than the running one, or null (none known, not newer, or this server takes Core's updates). */
export async function availablePublicUpdate(): Promise<PublicUpdate | null> {
    if (!checksPublicUpdates()) return null;
    const row = await db().selectFrom('public_update_state').select(['latest_version', 'notes_url']).where('id', '=', 1).executeTakeFirst();
    if (!row?.latest_version || compareVersions(row.latest_version, config.version) <= 0) return null;
    return { version: row.latest_version, notes_url: row.notes_url };
}
