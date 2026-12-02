/**
 * Ortho Core's last answers, kept in the database (desktop edition, decisions/0360, contract §9).
 *
 * Responsible for: the reads from Core a clinic must keep using when the internet is gone (the
 * modules of a clinic's account and the packages on sale), stored in `core_cache` after every
 * answer, and the worker step that refreshes them.
 *
 * Rules it guarantees:
 * - a fresh answer replaces the row; when Core does not answer, the last row answers instead;
 * - an answer older than CORE_CACHE_VALID_DAYS still answers, marked `stale`, so the page shows a
 *   warning; clinic work is never blocked by an old answer (owner's decision 2026-11-07);
 * - a mirror never asks Core for these: it reads the rows the clinic server sent it.
 * Never: cache money (the wallet balance) or anything Core must decide live (a purchase).
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import type { CoreModule } from '../app/modules.js';
import type { CorePlan } from '../clinic/packages.js';
import { isMirror, isWriter } from '../edition/edition.js';
import { coreConnected } from '../identity/coreSignIn.js';
import { callCore, CoreApiError } from '../messaging/core.js';
import { coreReachable } from './connectivity.js';

/** How long Core's answer counts as current while offline (owner's decision 2026-11-07). */
export const CORE_CACHE_VALID_DAYS = 14;
const VALID_MS = CORE_CACHE_VALID_DAYS * 86_400_000;

/** Core's answer, from Core just now or from the last row; `stale` past CORE_CACHE_VALID_DAYS. */
export interface CachedCoreAnswer<T> {
    value: T;
    fetchedAt: Date;
    stale: boolean;
}

/**
 * Ask Core through `fetch` and keep its answer under `key`; when Core cannot be asked (offline,
 * refused, or this server is a mirror), the last kept answer. Null when there is neither.
 * Throws only what `fetch` throws besides CoreApiError (a bug, not Core's state).
 * Side effect: the `core_cache` row of `key` is replaced after an answer.
 */
export async function cachedCore<T>(key: string, clinicId: number | null, fetch: () => Promise<T>): Promise<CachedCoreAnswer<T> | null> {
    if (!isMirror() && (await coreReachable())) {
        try {
            const value = await fetch();
            const fetchedAt = new Date();
            await db()
                .insertInto('core_cache')
                .values({ cache_key: key, clinic_id: clinicId, body: toJson(value), fetched_at: fetchedAt })
                .onDuplicateKeyUpdate({ clinic_id: clinicId, body: toJson(value), fetched_at: fetchedAt })
                .execute();
            return { value, fetchedAt, stale: false };
        } catch (e) {
            if (!(e instanceof CoreApiError)) throw e;
        }
    }
    return readCoreCache<T>(key);
}

/** The kept answer under `key`, without asking Core; null when none was kept. */
export async function readCoreCache<T>(key: string): Promise<CachedCoreAnswer<T> | null> {
    const row = await db().selectFrom('core_cache').select(['body', 'fetched_at']).where('cache_key', '=', key).executeTakeFirst();
    if (!row) return null;
    const fetchedAt = new Date(row.fetched_at);
    return { value: readJson<T>(row.body, null as T), fetchedAt, stale: isStale(fetchedAt) };
}

const isStale = (fetchedAt: Date, now = Date.now()) => now - fetchedAt.getTime() > VALID_MS;

/** The cache key of an account's modules. */
export const modulesKey = (accountId: string) => `modules:${accountId}`;

/**
 * The modules of a clinic's Core account (Core's GET /accounts/:id/modules), kept as above under
 * the clinic whose wallet it is.
 */
export async function coreModulesCached(accountId: string): Promise<CachedCoreAnswer<CoreModule[]> | null> {
    const clinic = await db().selectFrom('clinics').select('id').where('core_account_id', '=', accountId).executeTakeFirst();
    return cachedCore(modulesKey(accountId), clinic?.id ?? null, async () => (await callCore<{ modules: CoreModule[] }>('GET', `/accounts/${encodeURIComponent(accountId)}/modules`)).modules);
}

/** The packages on sale (Core's GET /plans), the same for every clinic, kept as above. */
export function corePlansCached(): Promise<CachedCoreAnswer<CorePlan[]> | null> {
    return cachedCore('plans', null, async () => (await callCore<{ plans: CorePlan[] }>('GET', '/plans')).plans);
}

/** How old Core's kept answers are, shown while Core does not answer. */
export interface CoreCacheAge {
    fetched_at: string;
    stale: boolean;
}

/**
 * How old the clinic's kept answers from Core are, for the warning on the modules and packages
 * pages: the newest row of the clinic, or null when nothing is kept.
 */
export async function coreCacheAge(clinicId: number): Promise<CoreCacheAge | null> {
    const row = await db().selectFrom('core_cache').select((eb) => eb.fn.max('fetched_at').as('at')).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row?.at) return null;
    const at = new Date(row.at);
    return { fetched_at: at.toISOString(), stale: isStale(at) };
}

/** Rows older than this are refreshed by the worker; pages refresh the busy ones meanwhile. */
const REFRESH_AFTER_MS = 3_600_000;
/** At most this many accounts a tick, so a cloud server with many clinics spreads the calls. */
const REFRESH_BATCH = 50;

/**
 * Worker step (contract §7, writer with Core connected): refresh the kept modules of every clinic
 * whose row is missing or over an hour old, and the packages on sale. Returns how many answers were
 * refreshed; 0 while Core cannot be reached. Never throws for Core's failures.
 * Side effect: `core_cache` rows replaced.
 */
export async function refreshCoreCache(now = new Date()): Promise<number> {
    if (!isWriter() || !coreConnected() || !(await coreReachable())) return 0;
    const before = new Date(now.getTime() - REFRESH_AFTER_MS);
    const clinics = await db()
        .selectFrom('clinics as c')
        .leftJoin('core_cache as k', (j) => j.on((eb) => eb('k.cache_key', '=', eb.fn<string>('concat', [eb.val('modules:'), eb.ref('c.core_account_id')]))))
        .select(['c.id', 'c.core_account_id'])
        .where('c.core_account_id', 'is not', null)
        .where((eb) => eb.or([eb('k.fetched_at', 'is', null), eb('k.fetched_at', '<', before)]))
        .orderBy('c.id')
        .limit(REFRESH_BATCH)
        .execute();
    let refreshed = 0;
    for (const c of clinics) {
        const answer = await coreModulesCached(c.core_account_id!);
        if (answer && !answer.stale && answer.fetchedAt >= now) refreshed++;
    }
    const plans = await readCoreCache('plans');
    if (!plans || plans.fetchedAt < before) {
        const answer = await corePlansCached();
        if (answer && answer.fetchedAt >= now) refreshed++;
    }
    return refreshed;
}
