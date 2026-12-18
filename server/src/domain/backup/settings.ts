/**
 * A clinic's backup settings (decisions/0342): on or off, the hour, retention, the backup key and its recovery copy,
 * and the places backups go.
 *
 * Rules it guarantees:
 * - an unset hour or retention number follows the server's default (BACKUP_HOUR, BACKUP_KEEP_*, set in Core);
 * - the backup key is made on first need (a scheduled run may come before anyone opens the page), kept sealed with
 *   APP_KEY because the nightly run needs it, and shown to a manager once;
 * - destination fields are sealed (they hold access keys and passwords) and never sent back to the page: a secret
 *   left blank on edit keeps the saved one;
 * - an SFTP destination's host key is pinned at its first successful sign-in when the manager gave none (decisions/0346);
 * - Ortho Core's storage is one destination per clinic (`core`), used when the clinic added it or when the server
 *   sends every clinic's backups there (BACKUP_CENTRAL) and the clinic's wallet is connected.
 *
 * Never: audit or log a key or a destination's secret (audit data names fields, never values).
 */
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { isLocalName, nonPublicHostError } from '../../lib/publicAddress.js';
import { optionalText, parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { keyFromText, keyToText, newBackupKey, type BackupKey } from './cipher.js';
import { coreAccountOf } from './destinations/core.js';
import { destinationFor, FOLDER_DESKTOP_ONLY, networkPolicy, type BackupDestination, type DestinationConfig } from './destinations/index.js';
import { normalizeFingerprint } from './destinations/sftp.js';

/** Retention: how many daily, weekly and monthly snapshots each destination keeps. */
export interface Retention {
    daily: number;
    weekly: number;
    monthly: number;
}

/** A clinic's settings as they apply now, and what the clinic set itself (null = the server's default). */
export interface BackupSettingsView {
    enabled: boolean;
    hour: number;
    retention: Retention;
    own: { hour: number | null; daily: number | null; weekly: number | null; monthly: number | null };
    defaults: { hour: number; retention: Retention; central: boolean; serverEnabled: boolean };
    key: { id: string | null; shown: boolean; createdAt: Date | null };
    recoveryCopy: boolean;
}

/** The settings row, made with the defaults when the clinic has none yet. */
async function settingsRow(clinicId: number) {
    await db().insertInto('backup_settings').ignore().values({ clinic_id: clinicId }).execute();
    return db().selectFrom('backup_settings').selectAll().where('clinic_id', '=', clinicId).executeTakeFirstOrThrow();
}

/** The clinic's backup settings, with the server's defaults filled in. */
export async function backupSettings(clinicId: number): Promise<BackupSettingsView> {
    const r = await settingsRow(clinicId);
    const b = config.backup;
    return {
        enabled: r.enabled === 1,
        hour: r.hour ?? b.hour,
        retention: { daily: r.keep_daily ?? b.keepDaily, weekly: r.keep_weekly ?? b.keepWeekly, monthly: r.keep_monthly ?? b.keepMonthly },
        own: { hour: r.hour, daily: r.keep_daily, weekly: r.keep_weekly, monthly: r.keep_monthly },
        defaults: { hour: b.hour, retention: { daily: b.keepDaily, weekly: b.keepWeekly, monthly: b.keepMonthly }, central: b.central, serverEnabled: b.enabled },
        key: { id: r.key_id, shown: !!r.key_shown_at, createdAt: r.key_created_at },
        recoveryCopy: r.recovery_copy === 1,
    };
}

const numberOrDefault = (max: number) => z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(0).max(max).nullable());
const settingsSchema = z.object({
    enabled: z.boolean(),
    hour: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(0).max(23).nullable()),
    keep_daily: numberOrDefault(365),
    keep_weekly: numberOrDefault(520),
    keep_monthly: numberOrDefault(240),
    recovery_copy: z.boolean(),
});

/**
 * Saves the switch, the hour, retention (null = the server's default) and the recovery copy switch.
 * Errors: ValidationError per field. Side effect: audit `backup.settings` (the values, no secrets).
 */
export async function saveBackupSettings(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(settingsSchema, input);
    await settingsRow(clinicId);
    await db()
        .updateTable('backup_settings')
        .set({ enabled: v.enabled ? 1 : 0, hour: v.hour, keep_daily: v.keep_daily, keep_weekly: v.keep_weekly, keep_monthly: v.keep_monthly, recovery_copy: v.recovery_copy ? 1 : 0, updated_at: new Date() })
        .where('clinic_id', '=', clinicId)
        .execute();
    await audit('backup.settings', { type: 'clinic', id: clinicId }, v);
}

/** The clinic's key and whether snapshots carry its recovery copy; the key is made (and audited) on first need. */
export async function clinicBackupKey(clinicId: number): Promise<{ key: BackupKey; recoveryCopy: boolean }> {
    const r = await settingsRow(clinicId);
    if (r.sealed_key) return { key: keyFromText(open(r.sealed_key) ?? ''), recoveryCopy: r.recovery_copy === 1 };
    const key = newBackupKey();
    // Only the first maker wins when two runs race: the update needs the key to be still empty.
    const made = await db().updateTable('backup_settings').set({ key_id: key.id, sealed_key: seal(keyToText(key)), key_created_at: new Date(), updated_at: new Date() }).where('clinic_id', '=', clinicId).where('sealed_key', 'is', null).executeTakeFirst();
    if (Number(made.numUpdatedRows) === 0) return clinicBackupKey(clinicId);
    await audit('backup.key_created', { type: 'clinic', id: clinicId }, { key_id: key.id });
    return { key, recoveryCopy: r.recovery_copy === 1 };
}

/**
 * The backup key as text, for the manager to keep, once. Errors: ValidationError('key') when it was shown before.
 * Side effect: audit `backup.key_shown` (its id, never the key).
 */
export async function revealBackupKey(user: AuthUser): Promise<string> {
    const clinicId = user.clinic!.clinicId;
    const { key } = await clinicBackupKey(clinicId);
    const marked = await db().updateTable('backup_settings').set({ key_shown_at: new Date() }).where('clinic_id', '=', clinicId).where('key_shown_at', 'is', null).executeTakeFirst();
    if (Number(marked.numUpdatedRows) === 0) throw ValidationError.of('key', 'کلید پشتیبان یک بار نشان داده شده است و دوباره نشان داده نمی‌شود.');
    await audit('backup.key_shown', { type: 'clinic', id: clinicId }, { key_id: key.id });
    return keyToText(key);
}

/** A destination as the page shows it: secrets left out, only whether each is set. */
export interface DestinationView {
    id: number;
    kind: DestinationConfig['kind'];
    label: string;
    enabled: boolean;
    /** The fields without secrets. */
    fields: Record<string, string | number | boolean>;
    /** Which secret fields are saved. */
    secrets: string[];
    lastCheck: { at: Date; ok: boolean; error: string | null } | null;
}

/** Fields that are never sent back to the page. */
const SECRET_FIELDS = ['secretKey', 'password', 'privateKey'] as const;

const configOf = (sealed: string): DestinationConfig => JSON.parse(open(sealed) ?? '{}') as DestinationConfig;

/** The clinic's destinations for the settings page, oldest first. */
export async function listDestinations(clinicId: number): Promise<DestinationView[]> {
    const rows = await db().selectFrom('backup_destinations').selectAll().where('clinic_id', '=', clinicId).orderBy('id').execute();
    return rows.map((r) => {
        const c = configOf(r.sealed_config) as Record<string, unknown>;
        const fields: Record<string, string | number | boolean> = {};
        for (const [k, v] of Object.entries(c)) if (!(SECRET_FIELDS as readonly string[]).includes(k) && k !== 'kind' && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) fields[k] = v;
        return {
            id: r.id,
            kind: r.kind as DestinationConfig['kind'],
            label: r.label,
            enabled: r.enabled === 1,
            fields,
            secrets: SECRET_FIELDS.filter((k) => typeof c[k] === 'string' && c[k] !== ''),
            lastCheck: r.last_check_at ? { at: r.last_check_at, ok: r.last_check_ok === 1, error: r.last_check_error } : null,
        };
    });
}

const text = (max: number) => optionalText(max);
const required = (max: number) => z.string().trim().min(1).max(max);
const configSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('core') }),
    z.object({
        kind: z.literal('s3'),
        // https only: the keys and the encrypted backups must not cross the network in the clear (security review 2026-12-18).
        endpoint: required(300).regex(/^https:\/\/[^\s]+$/i, 'نشانی باید با https:// شروع شود.'),
        region: text(60),
        bucket: required(100),
        accessKey: required(200),
        secretKey: text(300),
        prefix: text(200),
        pathStyle: z.boolean().default(false),
    }),
    z.object({
        kind: z.literal('sftp'),
        host: required(200),
        port: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number().int().min(1).max(65535).optional()),
        username: required(100),
        password: text(300),
        privateKey: text(10_000),
        path: required(300),
        hostKeySha256: z.preprocess((v) => (typeof v === 'string' && v.trim() ? normalizeFingerprint(v) ?? 'invalid' : undefined), z.string().regex(/^[A-Za-z0-9+/]{43}$/, 'اثر انگشت را همان‌طور که ssh-keygen -lf نشان می‌دهد بنویسید (SHA256:…).').optional()),
    }),
    z.object({ kind: z.literal('folder'), path: required(300).regex(/^\//, 'مسیر کامل پوشه روی سرور را بنویسید (با / شروع می‌شود).') }),
]);
const destinationSchema = z.object({ label: required(100), enabled: z.boolean().default(true), config: configSchema });

/**
 * The destination's place, by its spelling alone (no DNS: nothing is contacted when saving; every connection checks
 * the resolved address again, destinations/index.ts): off the desktop edition no `folder`, and no S3 endpoint or SFTP
 * host that is the server itself or a local network (security review 2026-12-18). Throws ValidationError.
 */
function assertReachableFromHere(place: DestinationConfig): void {
    if (networkPolicy().privateAllowed) return;
    if (place.kind === 'folder') throw ValidationError.of('config.kind', FOLDER_DESKTOP_ONLY);
    const host = place.kind === 's3' ? hostOf(place.endpoint) : place.kind === 'sftp' ? place.host : null;
    if (host !== null && isLocalName(host)) throw ValidationError.of(place.kind === 's3' ? 'config.endpoint' : 'config.host', nonPublicHostError(host).message);
}

function hostOf(endpoint: string): string {
    try {
        return new URL(endpoint).hostname;
    } catch {
        return endpoint;
    }
}

/**
 * Adds (`id` null) or edits a destination. A secret left blank keeps the saved one. Errors: HttpError 404 for
 * another clinic's or an unknown destination; ValidationError for a
 * field (keys `label`, `config.<field>`), a second `core` destination, or an SFTP destination with neither a
 * password nor a key. Side effect: audit `backup.destination_saved` (kind and label, never the fields).
 */
export async function saveDestination(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const old = id === null ? null : await db().selectFrom('backup_destinations').selectAll().where('clinic_id', '=', clinicId).where('id', '=', id).executeTakeFirst();
    if (id !== null && !old) throw new HttpError(404);
    const v = parse(destinationSchema, input);
    const previous = old ? (configOf(old.sealed_config) as Record<string, unknown>) : {};
    const merged = { ...v.config } as Record<string, unknown>;
    for (const k of SECRET_FIELDS) if (k in merged && !merged[k] && previous[k]) merged[k] = previous[k];
    for (const [k, val] of Object.entries(merged)) if (val === '' || val === undefined) delete merged[k];
    if (merged.kind === 'sftp' && !merged.password && !merged.privateKey) throw ValidationError.of('config.password', 'رمز یا کلید SSH لازم است.');
    assertReachableFromHere(v.config);
    if (merged.kind === 'core') {
        const other = await db().selectFrom('backup_destinations').select('id').where('clinic_id', '=', clinicId).where('kind', '=', 'core').where('id', '!=', id ?? 0).executeTakeFirst();
        if (other) throw ValidationError.of('config.kind', 'فضای ارتو یک بار اضافه شده است.');
    }
    const sealed = seal(JSON.stringify(merged)) ?? '';
    const now = new Date();
    let savedId = id;
    if (old) {
        await db().updateTable('backup_destinations').set({ kind: v.config.kind, label: v.label, enabled: v.enabled ? 1 : 0, sealed_config: sealed, updated_at: now }).where('id', '=', old.id).execute();
    } else {
        const r = await db().insertInto('backup_destinations').values({ clinic_id: clinicId, kind: v.config.kind, label: v.label, enabled: v.enabled ? 1 : 0, sealed_config: sealed }).executeTakeFirstOrThrow();
        savedId = Number(r.insertId);
    }
    await audit('backup.destination_saved', { type: 'backup_destination', id: savedId! }, { kind: v.config.kind, label: v.label, enabled: v.enabled });
    return savedId!;
}

/**
 * Tries writing to a destination now and records the result on it. Result: null when it works, else the Persian
 * reason. Errors: HttpError 404 for another clinic's or an unknown destination. Side effect: audit `backup.destination_checked`.
 */
export async function checkDestination(user: AuthUser, id: number): Promise<string | null> {
    const clinicId = user.clinic!.clinicId;
    const row = await db().selectFrom('backup_destinations').selectAll().where('clinic_id', '=', clinicId).where('id', '=', id).executeTakeFirst();
    if (!row) throw new HttpError(404);
    let problem: string | null = null;
    let seen: string | null = null;
    try {
        await (await destinationFor(configOf(row.sealed_config), clinicId, { onHostKey: (fp) => (seen = fp) })).check();
        if (seen) await pinHostKey(clinicId, id, seen);
    } catch (e) {
        problem = problemText(e);
    }
    await db().updateTable('backup_destinations').set({ last_check_at: new Date(), last_check_ok: problem ? 0 : 1, last_check_error: problem }).where('id', '=', id).execute();
    await audit('backup.destination_checked', { type: 'backup_destination', id }, { ok: !problem });
    return problem;
}

/**
 * Trust on first use (decisions/0346): records the host key an SFTP destination showed at its first successful
 * sign-in, when it has none yet, so every later connection must see the same key. Side effect: audit
 * `backup.host_key_pinned` (the fingerprint, which is public).
 */
async function pinHostKey(clinicId: number, id: number, fingerprint: string): Promise<void> {
    const row = await db().selectFrom('backup_destinations').select('sealed_config').where('clinic_id', '=', clinicId).where('id', '=', id).executeTakeFirst();
    if (!row) return;
    const c = configOf(row.sealed_config);
    if (c.kind !== 'sftp' || c.hostKeySha256) return;
    await db().updateTable('backup_destinations').set({ sealed_config: seal(JSON.stringify({ ...c, hostKeySha256: fingerprint })) ?? '' }).where('clinic_id', '=', clinicId).where('id', '=', id).execute();
    await audit('backup.host_key_pinned', { type: 'backup_destination', id }, { fingerprint: `SHA256:${fingerprint}` });
}

/** A failure as one short Persian sentence for the page and the run's history. */
export function problemText(e: unknown): string {
    const m = e instanceof ValidationError ? Object.values(e.errors)[0] : e instanceof Error ? e.message : String(e);
    return (m === 'not built' ? 'این نوع محل نگهداری روی این نسخه هنوز ساخته نشده است.' : m || 'خطای ناشناخته').slice(0, 500);
}

/** A destination a run writes to. `ref` names it in the backup index: 'core' or 'd<id>'. */
export interface ActiveDestination {
    ref: string;
    label: string;
    kind: string;
    open(): Promise<BackupDestination>;
}

/** Label of Ortho Core's storage when the server sends every clinic's backups there. */
const CENTRAL_LABEL = 'فضای ارتو';

/**
 * The places a run writes to now: the clinic's enabled destinations, and Ortho Core's storage when the clinic
 * added it or BACKUP_CENTRAL is on, in either case only while the clinic's wallet is connected.
 */
export async function activeDestinations(clinicId: number): Promise<ActiveDestination[]> {
    const rows = await db().selectFrom('backup_destinations').selectAll().where('clinic_id', '=', clinicId).where('enabled', '=', 1).orderBy('id').execute();
    const out: ActiveDestination[] = [];
    const coreRow = rows.find((r) => r.kind === 'core');
    if ((coreRow || config.backup.central) && (await coreAccountOf(clinicId))) {
        out.push({ ref: 'core', label: coreRow?.label ?? CENTRAL_LABEL, kind: 'core', open: () => destinationFor({ kind: 'core' }, clinicId) });
    }
    for (const r of rows) {
        if (r.kind === 'core') continue;
        const pin = (fp: string) => void pinHostKey(clinicId, r.id, fp).catch((e) => logger.warn({ err: e, clinicId, dest: r.id }, 'backup: host key not pinned'));
        out.push({ ref: `d${r.id}`, label: r.label, kind: r.kind, open: () => destinationFor(configOf(r.sealed_config), clinicId, { onHostKey: pin }) });
    }
    return out;
}
