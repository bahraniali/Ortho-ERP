/**
 * Edition and clinic mode (decisions/0357, 0358): the one place the rest of the code asks what kind
 * of server this is.
 *
 * - The edition comes from EDITION (`cloud` | `desktop`, config.ts) and never changes while running.
 * - The clinic mode is stored in `deployment` (one row) and kept in memory: a desktop is `standalone`
 *   (the only copy) or `primary` (the writer, with a cloud mirror); a cloud server is `cloud` (today's
 *   product) or `mirror` (a read-only copy of one desktop clinic). Only pairing and deactivation change
 *   it, through `setClinicMode`, which refuses a mode the edition cannot have.
 * - `sync_link` (one row) holds this server's side of the primary-mirror link; the shared secret is
 *   sealed with APP_KEY and only `syncSecret` opens it.
 * - `clinic_hosting` marks a clinic of the multi-clinic cloud that is being handed to, or has moved
 *   to, a desktop.
 *
 * Guarantees: every answer here is synchronous after `loadDeployment()` (no query per request for
 * the mode); before it the defaults of the edition hold. On a primary, `config.appUrl` is the
 * mirror's address so patients' SMS and payment links work from outside the clinic.
 * Never: logs or returns the link secret except through `syncSecret`; never changes the mode by itself.
 */
import { randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { afterCommit, db, type Conn } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';

/** Which product this server runs. */
export type Edition = 'cloud' | 'desktop';
/** standalone, primary: desktop; cloud, mirror: cloud (decisions/0357). */
export type ClinicMode = 'standalone' | 'primary' | 'mirror' | 'cloud';

const MODES_OF: Record<Edition, readonly ClinicMode[]> = { desktop: ['standalone', 'primary'], cloud: ['cloud', 'mirror'] };
/** Other processes (the web process and `cli worker`) see a mode change within this time. */
const REFRESH_MS = 15_000;
/** The link's error text is shown on the settings page; the column holds 500 characters. */
const ERROR_MAX = 500;

interface Loaded {
    mode: ClinicMode;
    serverId: string;
    peerUrl: string | null;
}

let loaded: Loaded | null = null;
/** APP_URL as configured, before a primary points it at its mirror. */
const configuredAppUrl = config.appUrl;

/** The edition from EDITION (config.edition). */
export function edition(): Edition {
    return config.edition;
}

/** This is the in-clinic server of the Windows edition. */
export const isDesktop = (): boolean => edition() === 'desktop';

/** The mode loaded by `loadDeployment()`; the edition's default before that. */
export function clinicMode(): ClinicMode {
    return loaded?.mode ?? defaultMode();
}

/** A desktop that writes and pushes its changes to a cloud mirror. */
export const isPrimary = (): boolean => clinicMode() === 'primary';
/** A cloud copy of one desktop clinic: it never writes clinic data itself (decisions/0357). */
export const isMirror = (): boolean => clinicMode() === 'mirror';
/** Data may be written here: everywhere but on a mirror. */
export const isWriter = (): boolean => !isMirror();
/** This server takes part in sync, on either side. */
export const syncsData = (): boolean => isPrimary() || isMirror();

/** A new desktop is the clinic's only copy; a new cloud server is today's product (decisions/0357). */
const defaultMode = (): ClinicMode => (isDesktop() ? 'standalone' : 'cloud');

/**
 * Read `deployment` and `sync_link` into memory, making row 1 (default mode, a new server id) when
 * the database is new. Call after migrations, before the app serves. Result: the mode.
 * Throws when the stored mode does not belong to this edition (a cloud database started as a
 * desktop or the other way round): carrying on would mix a mirror's rules with a writer's.
 * Side effect: on a primary, `config.appUrl` becomes the mirror's address (`publicUrl()`).
 */
export async function loadDeployment(): Promise<ClinicMode> {
    await db()
        .insertInto('deployment')
        .ignore()
        .values({ id: 1, mode: defaultMode(), server_id: randomBytes(16).toString('hex'), changed_at: new Date() })
        .execute();
    const row = await db().selectFrom('deployment').select(['mode', 'server_id']).where('id', '=', 1).executeTakeFirstOrThrow();
    const mode = row.mode as ClinicMode;
    if (!MODES_OF[edition()].includes(mode)) throw new Error(`This database is in mode "${mode}", which the ${edition()} edition cannot run (EDITION=${edition()}).`);
    const link = await db().selectFrom('sync_link').select('peer_url').where('id', '=', 1).executeTakeFirst();
    remember({ mode, serverId: row.server_id, peerUrl: link?.peer_url ?? null });
    return mode;
}

/**
 * Re-read the mode every 15 s, so a process that did not make the change (the worker beside the
 * web process) follows it. A failed read keeps the last answer and logs. Returns the stop function.
 */
export function startDeploymentRefresh(): () => void {
    const timer = setInterval(() => {
        loadDeployment().catch((e) => logger.warn({ err: e }, 'deployment refresh failed'));
    }, REFRESH_MS);
    timer.unref();
    return () => clearInterval(timer);
}

/**
 * Change the clinic mode (pairing and deactivation only). Writes row 1 and, once committed, the
 * memory of this process; audits `deployment.mode_changed` { from, to }.
 * Throws Error on a mode this edition cannot have.
 */
export async function setClinicMode(mode: ClinicMode, conn: Conn = db()): Promise<void> {
    if (!MODES_OF[edition()].includes(mode)) throw new Error(`The ${edition()} edition cannot be in mode "${mode}".`);
    const from = clinicMode();
    const now = new Date();
    await conn
        .insertInto('deployment')
        .values({ id: 1, mode, server_id: loaded?.serverId ?? randomBytes(16).toString('hex'), changed_at: now })
        .onDuplicateKeyUpdate({ mode, changed_at: now })
        .execute();
    await audit('deployment.mode_changed', null, { from, to: mode }, conn);
    await whenCommitted(conn, async () => {
        if (loaded) remember({ ...loaded, mode });
        else await loadDeployment();
    });
}

/** `deployment.server_id`: 32 hex characters, stable per database. Throws before `loadDeployment()`. */
export function serverId(): string {
    if (!loaded) throw new Error('loadDeployment() has not run');
    return loaded.serverId;
}

/** This server's side of the link to its peer (decisions/0357). */
export interface SyncLink {
    role: 'primary' | 'mirror';
    /** Made by the mirror at pairing; empty until then. */
    linkId: string;
    /** On the primary: the mirror's https base URL. */
    peerUrl: string | null;
    state: 'pairing' | 'snapshot' | 'live' | 'paused' | 'off';
    pairedAt: Date | null;
    lastError: string | null;
}

/** The link row, or null when this server was never paired. Never includes the secret. */
export async function syncLink(conn: Conn = db()): Promise<SyncLink | null> {
    const r = await conn.selectFrom('sync_link').select(['role', 'link_id', 'peer_url', 'state', 'paired_at', 'last_error']).where('id', '=', 1).executeTakeFirst();
    if (!r) return null;
    return { role: r.role as SyncLink['role'], linkId: r.link_id ?? '', peerUrl: r.peer_url, state: r.state as SyncLink['state'], pairedAt: r.paired_at, lastError: r.last_error };
}

/**
 * The link's shared secret, opened, when `linkId` is this server's link and the link is not off;
 * else null. The sync signature checks call it for every request (decisions/0357).
 */
export async function syncSecret(linkId: string): Promise<string | null> {
    if (!linkId) return null;
    const r = await db().selectFrom('sync_link').select('secret_sealed').where('id', '=', 1).where('link_id', '=', linkId).where('state', '!=', 'off').executeTakeFirst();
    return open(r?.secret_sealed ?? null);
}

/** What `saveSyncLink` may change; a key left out keeps its value, null clears it. */
export type SyncLinkChange = Partial<SyncLink> & { secret?: string | null; pairingCodeHash?: string | null; pairingExpiresAt?: Date | null };

/**
 * Create or update the link row (id 1) with the given fields. The secret is sealed with APP_KEY
 * before it is stored. A new row without a role or state takes this edition's side (`primary` on a
 * desktop, `mirror` on the cloud) and `off`. Side effect: once committed, `publicUrl()` follows a
 * new peer address.
 */
export async function saveSyncLink(change: SyncLinkChange, conn: Conn = db()): Promise<void> {
    const columns = linkColumns(change);
    const now = new Date();
    await conn
        .insertInto('sync_link')
        .values({ id: 1, role: isDesktop() ? 'primary' : 'mirror', state: 'off', ...columns, updated_at: now })
        .onDuplicateKeyUpdate({ ...columns, updated_at: now })
        .execute();
    if (change.peerUrl !== undefined) await whenCommitted(conn, () => loaded && remember({ ...loaded, peerUrl: columns.peer_url ?? null }));
}

function linkColumns(c: SyncLinkChange) {
    const columns: Partial<{ role: string; link_id: string | null; peer_url: string | null; state: string; paired_at: Date | null; last_error: string | null; secret_sealed: string | null; pairing_code_hash: string | null; pairing_expires_at: Date | null }> = {};
    if (c.role !== undefined) columns.role = c.role;
    if (c.linkId !== undefined) columns.link_id = c.linkId || null;
    if (c.peerUrl !== undefined) columns.peer_url = c.peerUrl ? c.peerUrl.replace(/\/$/, '') : null;
    if (c.state !== undefined) columns.state = c.state;
    if (c.pairedAt !== undefined) columns.paired_at = c.pairedAt;
    if (c.lastError !== undefined) columns.last_error = c.lastError ? c.lastError.slice(0, ERROR_MAX) : null;
    if (c.secret !== undefined) columns.secret_sealed = c.secret ? seal(c.secret) : null;
    if (c.pairingCodeHash !== undefined) columns.pairing_code_hash = c.pairingCodeHash;
    if (c.pairingExpiresAt !== undefined) columns.pairing_expires_at = c.pairingExpiresAt;
    return columns;
}

/** here: the clinic lives on this server; hold: a handover to a desktop is running; moved: it lives on a desktop now. */
export type ClinicHosting = 'here' | 'hold' | 'moved';

/** Where a clinic of this server is hosted; 'here' when it has no `clinic_hosting` row. */
export async function clinicHosting(clinicId: number): Promise<{ state: ClinicHosting; movedToUrl: string | null }> {
    const r = await db().selectFrom('clinic_hosting').select(['state', 'moved_to_url']).where('clinic_id', '=', clinicId).executeTakeFirst();
    return r ? { state: r.state as ClinicHosting, movedToUrl: r.moved_to_url } : { state: 'here', movedToUrl: null };
}

/** The columns of `clinic_hosting` a caller may set beside the state (values already sealed or hashed by the caller). */
const HOSTING_FIELDS = new Set(['handover_id', 'handover_code_hash', 'handover_expires_at', 'handover_secret_sealed', 'desktop_key_sealed', 'mirror_url', 'mirror_code_sealed', 'moved_to_url']);

/**
 * Set a clinic's hosting. 'here' deletes its row (the clinic is back to normal); hold and moved
 * create or update it with `fields` (column names of `clinic_hosting`). Throws Error on another
 * column name, so a typo cannot silently drop a handover detail.
 */
export async function setClinicHosting(clinicId: number, state: ClinicHosting, fields: Record<string, unknown> = {}, conn: Conn = db()): Promise<void> {
    if (state === 'here') {
        await conn.deleteFrom('clinic_hosting').where('clinic_id', '=', clinicId).execute();
        return;
    }
    const unknown = Object.keys(fields).filter((k) => !HOSTING_FIELDS.has(k));
    if (unknown.length) throw new Error(`clinic_hosting has no column ${unknown.join(', ')}`);
    const values = { ...fields, state, changed_at: new Date() } as { state: string; changed_at: Date };
    await conn
        .insertInto('clinic_hosting')
        .values({ clinic_id: clinicId, ...values })
        .onDuplicateKeyUpdate(values)
        .execute();
}

/**
 * The address patients' links use. On a primary it is the mirror's, because the clinic server's
 * LAN address means nothing outside the clinic (decisions/0357); otherwise APP_URL.
 */
export function publicUrl(): string {
    return isPrimary() && loaded?.peerUrl ? loaded.peerUrl : configuredAppUrl;
}

function remember(next: Loaded): void {
    loaded = next;
    config.appUrl = publicUrl();
}

/** Run `fn` after `conn`'s transaction commits, or now (awaited) when `conn` is not a transaction. */
async function whenCommitted(conn: Conn, fn: () => unknown): Promise<void> {
    if (conn.isTransaction) afterCommit(fn);
    else await fn();
}
