/**
 * The settings the Ortho team sets for this clinic server in Ortho Core (decisions/0030), applied
 * on top of `.env`.
 *
 * Core sends values only for the keys of the clinic's schema in Core
 * (Ortho-core server/src/domain/apps/settingsSchema.ts, slug `clinic`): SMS, ZarinPal sandbox, the
 * lab, Space and Ortho.ir links, the patient app's links (decisions/0033) and the session lifetime;
 * and, for every app, `UI_FONT`, the font family the team picked (Core's decisions/0039), and `UI_THEME`, the default
 * colour palette (decisions/0385); and the backup defaults
 * (`BACKUP_*`, decisions/0342); and `CORE_SIGN_IN`, so the team switches shared sign-in from Core's panel
 * without SSH, and `SIGN_IN_PAGE`, the sign-in page's texts (owner's asks 2026-12-16, decisions/0382). Each key is the environment variable the clinic
 * already reads, so a value from Core simply stands where `.env`'s would.
 *
 * Rules it guarantees:
 * - precedence: a value set in Core wins over `.env`; a key the team leaves unset (or unsets
 *   later) falls back to `.env`'s value as it was at start;
 * - a set is applied whole or not at all: one invalid value refuses the whole version, which then
 *   stays "not applied" in Core and shows as `core_settings: bad` in the heartbeat;
 * - the last applied set is kept in `core_settings`, sealed with APP_KEY (it holds secrets), so a
 *   restart while Core is away keeps running with it;
 * - every key applies at once, because the code reads `config` on each use, except
 *   SESSION_LIFETIME, which the session store and cookie read when the web app is built: a change
 *   there is stored and reported as `restart_needed: bad` until the service restarts.
 *
 * Never: accept bootstrap keys (DB_*, APP_KEY, PORT, ORTHO_CORE_*, folders: they are not in the
 * schema and an unknown key is ignored); log a value (only key names); turn SMS_DRIVER=log on in
 * production (it writes sign-in codes to the log, the same refusal main.ts makes for `.env`).
 */
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { uiFontOf } from '../../lib/uiFont.js';
import { uiThemeOf } from '../../lib/uiTheme.js';

/** A value as Core types it. */
type Value = string | number | boolean;

/** One key Core may set, and how it lands in `config`. */
interface SettingKey {
    /** The environment variable's name, as Core sends it. */
    key: string;
    /** False when the value is read only while the web app is built: a change needs a restart. */
    live: boolean;
    /** The value now in `config`, in the form `parse` returns. */
    read(): Value;
    /** Puts a parsed value into `config`. */
    write(v: Value): void;
    /** Checks and normalises a value from Core; returns an error sentence (English, for the log) when it is not usable. */
    parse(v: unknown): { ok: true; value: Value } | { ok: false; reason: string };
}

const text = (v: unknown) => (typeof v === 'string' ? { ok: true as const, value: v.trim() } : { ok: false as const, reason: 'not a string' });
/**
 * A shared signing key: at least 32 characters, like Space and Smile already require before they
 * switch on; a short one is refused rather than used (security audit 2026-11-09).
 */
const sharedKey = (v: unknown) => (typeof v === 'string' && v.trim().length >= 32 ? { ok: true as const, value: v.trim() } : { ok: false as const, reason: 'shorter than 32 characters' });
const url = (v: unknown) => {
    const t = text(v);
    if (!t.ok || t.value === '') return t;
    return /^https?:\/\/[^\s]+$/.test(t.value) ? { ok: true as const, value: t.value.replace(/\/$/, '') } : { ok: false as const, reason: 'not an http(s) address' };
};
const oneOf = (allowed: string[]) => (v: unknown) => (typeof v === 'string' && allowed.includes(v) ? { ok: true as const, value: v } : { ok: false as const, reason: `not one of ${allowed.join(', ')}` });
const flag = (v: unknown) => (typeof v === 'boolean' ? { ok: true as const, value: v } : { ok: false as const, reason: 'not a boolean' });
const whole = (min: number, max: number) => (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? { ok: true as const, value: v } : { ok: false as const, reason: `not a whole number between ${min} and ${max}` };
const origins = (list: string) =>
    list
        .split(',')
        .map((o) => o.trim().replace(/\/$/, ''))
        .filter(Boolean);

/**
 * The clinic's keys, the same list as Core's schema for `clinic`. A key Core adds later is ignored
 * here until the clinic learns it (Core may run ahead of an installed clinic).
 */
const KEYS: SettingKey[] = [
    {
        key: 'SMS_DRIVER',
        live: true,
        read: () => config.smsDriver,
        write: (v) => void (config.smsDriver = String(v)),
        // Production refuses `log`: it writes sign-in codes to the server log (same rule as main.ts for .env).
        parse: (v) => (config.isProduction && v === 'log' ? { ok: false, reason: 'log is refused in production' } : oneOf(['smsir', 'log', 'off'])(v)),
    },
    { key: 'SMS_API_KEY', live: true, read: () => config.smsApiKey, write: (v) => void (config.smsApiKey = String(v)), parse: text },
    { key: 'SMS_OTP_TEMPLATE', live: true, read: () => config.smsOtpTemplate, write: (v) => void (config.smsOtpTemplate = String(v)), parse: text },
    {
        key: 'ZARINPAL_SANDBOX',
        live: true,
        read: () => config.zarinpalSandbox,
        write: (v) => void (config.zarinpalSandbox = v === true),
        parse: (v) => (typeof v === 'boolean' ? { ok: true, value: v } : { ok: false, reason: 'not a boolean' }),
    },
    // Core offers only http and off; `fake` stays a development and test choice made in .env.
    { key: 'LAB_DRIVER', live: true, read: () => config.lab.driver, write: (v) => void (config.lab.driver = String(v)), parse: oneOf(['http', 'off']) },
    { key: 'LAB_URL', live: true, read: () => config.lab.url, write: (v) => void (config.lab.url = String(v)), parse: url },
    { key: 'LAB_SECRET', live: true, read: () => config.lab.secret, write: (v) => void (config.lab.secret = String(v)), parse: sharedKey },
    {
        key: 'LAB_APP_ORIGINS',
        live: true,
        read: () => config.lab.appOrigins.join(','),
        write: (v) => void (config.lab.appOrigins = origins(String(v))),
        parse: (v) => {
            const t = text(v);
            if (!t.ok) return t;
            const bad = origins(t.value).find((o) => !/^https?:\/\/[^\s/]+$/.test(o));
            return bad ? { ok: false, reason: 'an origin is not scheme://host' } : { ok: true, value: origins(t.value).join(',') };
        },
    },
    { key: 'SPACE_URL', live: true, read: () => config.space.url, write: (v) => void (config.space.url = String(v)), parse: url },
    { key: 'SPACE_SECRET', live: true, read: () => config.space.secret, write: (v) => void (config.space.secret = String(v)), parse: sharedKey },
    // PATIENT_LINKS_IN_APP is gone (decisions/0391): links always go to the app, so a value Core still sends is
    // ignored like any key not in this list.
    {
        key: 'PATIENT_APP_URL',
        live: true,
        read: () => config.patientApp.url,
        write: (v) => void (config.patientApp.url = String(v)),
        // Every new SMS link starts with it, so an empty value would send patients nowhere.
        parse: (v) => {
            const r = url(v);
            return r.ok && r.value === '' ? { ok: false, reason: 'empty' } : r;
        },
    },
    // Ortho.ir's app API (decisions/0032): the team keeps the address and the `clinic_app` key in Core.
    { key: 'ORTHO_IR_URL', live: true, read: () => config.orthoIr.url, write: (v) => void (config.orthoIr.url = String(v)), parse: url },
    { key: 'ORTHO_IR_APP_KEY', live: true, read: () => config.orthoIr.appKey, write: (v) => void (config.orthoIr.appKey = String(v)), parse: text },
    // Ortho Smile's signed calls (decisions/0037): the team sets the same key in Smile's and the clinic's settings in Core.
    { key: 'SMILE_URL', live: true, read: () => config.smile.url, write: (v) => void (config.smile.url = String(v)), parse: url },
    { key: 'SMILE_SECRET', live: true, read: () => config.smile.secret, write: (v) => void (config.smile.secret = String(v)), parse: sharedKey },
    // Shared sign-in (decisions/0382): the team switches it from Core's panel, since the installer leaves it off and
    // the owner's one password must open every app (owner's report 2026-12-16). Live: coreSignInEnabled() reads it per call.
    { key: 'CORE_SIGN_IN', live: true, read: () => config.core.signIn, write: (v) => void (config.core.signIn = v === true), parse: flag },
    // The font family of every Ortho app, chosen once in Core (Core's decisions/0039). An unknown family falls
    // back to the default instead of refusing the set, so a family Core adds later never blocks the other keys.
    { key: 'UI_FONT', live: true, read: () => config.uiFont, write: (v) => void (config.uiFont = uiFontOf(v)), parse: (v) => ({ ok: true, value: uiFontOf(v) }) },
    // The default colour palette of every Ortho app, chosen once in Core beside the font (decisions/0385, owner's ask
    // 2026-12-18). Same rule as UI_FONT: an unknown palette falls back to the default instead of refusing the set.
    { key: 'UI_THEME', live: true, read: () => config.uiTheme, write: (v) => void (config.uiTheme = uiThemeOf(v)), parse: (v) => ({ ok: true, value: uiThemeOf(v) }) },
    // The sign-in page's texts, the same JSON for every app (decisions/0382). Never refused: anything that is not a
    // JSON string is kept as '' (all defaults) and shared/signInPage.ts falls back field by field, so a text the team
    // mistypes can never hold back the other keys.
    { key: 'SIGN_IN_PAGE', live: true, read: () => config.signInPage, write: (v) => void (config.signInPage = String(v)), parse: (v) => ({ ok: true, value: typeof v === 'string' ? v.trim() : '' }) },
    // Clinic backups (decisions/0342): the server's defaults; each clinic may set its own hour and retention.
    { key: 'BACKUP_ENABLED', live: true, read: () => config.backup.enabled, write: (v) => void (config.backup.enabled = v === true), parse: flag },
    { key: 'BACKUP_HOUR', live: true, read: () => config.backup.hour, write: (v) => void (config.backup.hour = Number(v)), parse: whole(0, 23) },
    { key: 'BACKUP_KEEP_DAILY', live: true, read: () => config.backup.keepDaily, write: (v) => void (config.backup.keepDaily = Number(v)), parse: whole(0, 365) },
    { key: 'BACKUP_KEEP_WEEKLY', live: true, read: () => config.backup.keepWeekly, write: (v) => void (config.backup.keepWeekly = Number(v)), parse: whole(0, 520) },
    { key: 'BACKUP_KEEP_MONTHLY', live: true, read: () => config.backup.keepMonthly, write: (v) => void (config.backup.keepMonthly = Number(v)), parse: whole(0, 240) },
    { key: 'BACKUP_CENTRAL', live: true, read: () => config.backup.central, write: (v) => void (config.backup.central = v === true), parse: flag },
    {
        key: 'SESSION_LIFETIME',
        // The session store and the session cookie take it when createApp() runs (http/app.ts).
        live: false,
        read: () => config.sessionLifetimeMinutes,
        write: (v) => void (config.sessionLifetimeMinutes = Number(v)),
        // Core's bounds (15 minutes to 30 days).
        parse: (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 15 && v <= 43_200 ? { ok: true, value: v } : { ok: false, reason: 'not whole minutes between 15 and 43200' }),
    },
];

/** What `.env` said, taken when this module loads, before Core's values are laid over it. */
const envValues: Record<string, Value> = Object.fromEntries(KEYS.map((k) => [k.key, k.read()]));
/** The values in force when the web app was built; restart-only keys are compared with them. */
let bootValues: Record<string, Value> = { ...envValues };
let lastProblem: string | null = null;

/** A set from Core that cannot be applied; the message names keys, never values. */
export class CoreSettingsError extends Error {
    constructor(readonly keys: string[]) {
        super(`Ortho Core settings refused: ${keys.join(', ')}`);
        this.name = 'CoreSettingsError';
    }
}

/**
 * Applies a set from Core (the agent's `onSettings`): checks every value, stores the set sealed in
 * `core_settings` with its version, then lays it over `.env` in `config`. Resolves once in use.
 * Throws CoreSettingsError (nothing changed) when a value is not usable; the agent then does not
 * confirm the version to Core and tries again at the next heartbeat.
 */
export async function applyCoreSettings(values: Record<string, unknown>, version: number, now = new Date()): Promise<void> {
    const parsed = parseValues(values);
    const sealed = seal(JSON.stringify(parsed)) ?? '';
    await db()
        .insertInto('core_settings')
        .values({ id: 1, version, sealed_values: sealed, applied_at: now })
        .onDuplicateKeyUpdate({ version, sealed_values: sealed, applied_at: now })
        .execute();
    layOver(parsed);
    logger.info({ version, keys: Object.keys(parsed) }, 'Ortho Core settings applied');
}

/**
 * At start, before the web app is built: lays the last applied set from `core_settings` over
 * `.env`, so that Core's values hold even when Core is away. Returns its version (for the agent's
 * `appliedSettingsVersion`), or null when there is none or it cannot be read (e.g. APP_KEY
 * changed): the agent then fetches the set again.
 */
export async function loadCachedCoreSettings(): Promise<number | null> {
    const row = await db().selectFrom('core_settings').select(['version', 'sealed_values']).where('id', '=', 1).executeTakeFirst();
    let version: number | null = null;
    if (row) {
        try {
            layOver(parseValues(JSON.parse(open(row.sealed_values) ?? '{}')));
            version = row.version;
        } catch (err) {
            logger.warn({ reason: err instanceof Error ? err.message : 'unreadable' }, 'Ortho Core settings: the stored set could not be used; waiting for Core');
        }
    }
    bootValues = Object.fromEntries(KEYS.map((k) => [k.key, k.read()]));
    return version;
}

/** True when a restart-only key (SESSION_LIFETIME) changed since the web app was built. */
export function restartNeeded(): boolean {
    return KEYS.some((k) => !k.live && k.read() !== bootValues[k.key]);
}

/** The heartbeat's view: `bad` while the last set from Core was refused. */
export function coreSettingsState(): 'ok' | 'bad' {
    return lastProblem ? 'bad' : 'ok';
}

/** Tests only: back to `.env`'s values, as if Core had never sent anything. */
export function resetCoreSettings(): void {
    layOver({});
    bootValues = { ...envValues };
    lastProblem = null;
}

function parseValues(values: Record<string, unknown>): Record<string, Value> {
    const parsed: Record<string, Value> = {};
    const bad: string[] = [];
    for (const k of KEYS) {
        if (!(k.key in values)) continue;
        const r = k.parse(values[k.key]);
        if (r.ok) parsed[k.key] = r.value;
        else bad.push(k.key);
    }
    if (bad.length) {
        const err = new CoreSettingsError(bad);
        lastProblem = err.message;
        throw err;
    }
    return parsed;
}

/** Core's value where it set one, `.env`'s otherwise (so an unset key really goes back). */
function layOver(parsed: Record<string, Value>): void {
    for (const k of KEYS) k.write(k.key in parsed ? parsed[k.key] : envValues[k.key]);
    lastProblem = null;
}
