/**
 * The server's settings, read once from the environment (and server/.env) at start.
 * Rules it guarantees: every value has a safe default for development, a malformed number falls back to its default,
 * and a setting Ortho Core may change at run time is read through domain/system/coreSettings.ts, not here.
 * Never: log the config (it holds keys and secrets) or read the environment anywhere else.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { uiFontOf } from './lib/uiFont.js';
import { uiThemeOf } from './lib/uiTheme.js';

/** server/ — the directory holding migrations/, dist/ and (in a release) the built client. */
export const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = process.env.ENV_FILE ?? path.join(SERVER_ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

function str(key: string, fallback = ''): string {
    return process.env[key] ?? fallback;
}

/** A whole number of at least 1, or the fallback for an empty, malformed or smaller value. */
function positiveInt(value: string, fallback: number): number {
    const n = Number(value);
    return value.trim() && Number.isInteger(n) && n >= 1 ? n : fallback;
}

function bool(key: string, fallback = false): boolean {
    const v = process.env[key];
    return v === undefined ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

// ---- desktop: edition (decisions/0358) ----
/**
 * Which product this server runs: `cloud` (the web version, today's servers) or `desktop` (the
 * in-clinic server of the Windows edition, decisions/0357). Read once, before the other defaults,
 * because several of them depend on it. A typo must not quietly start a desktop as a cloud server
 * (it would listen on loopback only and hide the desktop pages), so anything else stops the start.
 */
const EDITION = editionFrom(str('EDITION', 'cloud'));

function editionFrom(value: string): 'cloud' | 'desktop' {
    if (value === 'cloud' || value === 'desktop') return value;
    throw new Error(`EDITION must be cloud or desktop, not "${value}".`);
}

// ---- desktop: windows-runtime (decisions/0368) ----
const isDesktopEdition = EDITION === 'desktop';
/**
 * The desktop's one data folder (%ProgramData%\OrthoClinic, contract §13.1): config, database,
 * sealed files, certificates, logs and the updater's folders all live under it, so the installer
 * sets one ACL and the backup knows where everything is. Unused on the cloud edition.
 */
const dataDir = str('DATA_DIR', isDesktopEdition ? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'OrthoClinic') : '');
// ---- end desktop: windows-runtime ----

/** Patient files; the agent's update folder sits next to it (production: /srv/ortho-clinic/shared; desktop: DATA_DIR). */
const storageDir = path.resolve(SERVER_ROOT, str('STORAGE_DIR', isDesktopEdition ? path.join(dataDir, 'storage') : 'storage'));

export const config = {
    env: str('NODE_ENV', 'development'),
    version: (JSON.parse(fs.readFileSync(path.join(SERVER_ROOT, 'package.json'), 'utf8')).version as string) ?? '0.0.0',
    /** Public base URL, used in SMS links. */
    appUrl: str('APP_URL', 'http://localhost:8100').replace(/\/$/, ''),
    appName: str('APP_NAME', 'ارتو کلینیک'),
    /** Signs sessions. Generated on first start when empty. */
    appKey: str('APP_KEY'),
    /** The web installer asks for it, so a stranger cannot claim a fresh server. */
    installKey: str('INSTALL_KEY'),
    port: Number(str('PORT', '8100')),
    /** `cloud` or `desktop` (decisions/0358); the code asks domain/edition/edition.ts, not this. */
    edition: EDITION,
    /**
     * A desktop's clinic server is reached by the clinic's other PCs on the LAN, so it listens on
     * every interface; a cloud server sits behind Nginx on the same machine (decisions/0358).
     */
    host: str('HOST', EDITION === 'desktop' ? '0.0.0.0' : '127.0.0.1'),
    trustProxy: str('TRUST_PROXY', 'loopback'),
    /** Every clinic's wall clock. Stored times are UTC. */
    timezone: str('APP_TIMEZONE', 'Asia/Tehran'),
    db: {
        host: str('DB_HOST', '127.0.0.1'),
        port: Number(str('DB_PORT', '3306')),
        database: str('DB_DATABASE'),
        user: str('DB_USERNAME'),
        password: str('DB_PASSWORD'),
        /**
         * Connections the web process (and the worker, each its own pool) may hold at once. Ten suits one clinic's
         * desk; a server with many clinics or a busy worker raises it (debt review 2026-11-15). Below 1 or not a
         * number falls back to 10.
         */
        poolSize: positiveInt(str('DB_POOL_SIZE'), 10),
    },
    clientDir: path.resolve(SERVER_ROOT, str('CLIENT_DIR', '../client/dist')),
    sessionLifetimeMinutes: Number(str('SESSION_LIFETIME', '480')),
    /** The font family of every page (lib/uiFont.ts); Ortho Core's `UI_FONT` setting replaces it. */
    uiFont: uiFontOf(str('UI_FONT')),
    /** The default colour palette of every page (lib/uiTheme.ts); Ortho Core's `UI_THEME` setting replaces it. */
    uiTheme: uiThemeOf(str('UI_THEME')),
    /**
     * The sign-in page's texts as one JSON string (shared/signInPage.ts, decisions/0382); Ortho Core's `SIGN_IN_PAGE`
     * replaces it. Empty = the app's own defaults.
     */
    signInPage: str('SIGN_IN_PAGE'),
    /**
     * Send Server-Timing (request and database time, query count) to signed-in staff
     * (http/timing.ts, decisions/0237). Off in production unless the operator turns it on: the
     * numbers describe the server's work, which only developers and the operator need, and every
     * header sent is one more fact about the server's inside. Guests and portal patients never get
     * it whatever this says.
     */
    serverTiming: bool('SERVER_TIMING', str('NODE_ENV', 'development') !== 'production'),
    /** Run the scheduler (timers, hold expiry) inside the web process. */
    runWorker: bool('RUN_WORKER', true),
    /** 'log' writes codes to the server log (development); 'smsir' sends through sms.ir; 'off' turns codes off (passwords only). */
    smsDriver: str('SMS_DRIVER', 'log'),
    smsApiKey: str('SMS_API_KEY'),
    smsOtpTemplate: str('SMS_OTP_TEMPLATE'),
    /** 'zarinpal' takes real payments into each clinic's merchant; 'fake' approves at once (development and tests only). */
    paymentDriver: str('PAYMENT_DRIVER', 'fake'),
    /** Use ZarinPal's sandbox (test merchant, no money moves). */
    zarinpalSandbox: bool('ZARINPAL_SANDBOX', false),
    /** Uploaded files (encrypted). Keep it with the database backups. */
    storageDir,
    /**
     * Ortho Core, one address for everything the clinic asks of it:
     * - the product API (decisions/0008, 0031): messaging, wallet, files, invites and, with
     *   CORE_SIGN_IN, staff sign-in. The client id and secret come from Core's «برنامه‌های متصل»
     *   page; Core is "connected" only while both are set. The old ORTHO_SSO_* names still work so
     *   a server's .env keeps working across the rename (ORTHO_SSO_ISSUER was Core's address + /oidc);
     * - the agent (decisions/0030) that reports to Core and takes its settings and updates. Off
     *   while ORTHO_CORE_AGENT_KEY is empty: the clinic then works exactly as before.
     * All of these are bootstrap values, read only from the environment (Core cannot change the
     * address it is reached at or the keys it is reached with).
     */
    /**
     * Where a server without Ortho Core learns of a new public edition (decisions/0376): the LATEST.json of the public
     * repository's `releases` branch. PUBLIC_UPDATES_URL=off turns the check off; another URL serves a mirror (GitHub
     * is not always reachable from Iran). Only a plain GET: nothing about the clinic is sent.
     */
    publicUpdatesUrl: str('PUBLIC_UPDATES_URL') === 'off' ? '' : str('PUBLIC_UPDATES_URL') || 'https://raw.githubusercontent.com/bahraniali/Ortho-ERP/releases/LATEST.json',
    core: {
        url: (str('ORTHO_CORE_URL') || str('ORTHO_SSO_ISSUER').replace(/\/oidc\/?$/, '') || 'https://core.ortho.ir').replace(/\/$/, ''),
        clientId: str('ORTHO_CORE_CLIENT_ID') || str('ORTHO_SSO_CLIENT_ID'),
        clientSecret: str('ORTHO_CORE_CLIENT_SECRET') || str('ORTHO_SSO_CLIENT_SECRET'),
        /**
         * Staff passwords are checked by Core and moved there on first sign-in (decisions/0031).
         * Off by default for one release so the owner picks the moment, after turning on
         * «اجازهٔ ورود کاربران» for this client in Core (spec §11 step 3).
         */
        signIn: bool('CORE_SIGN_IN', false),
        /** The agent's key, issued in Core's «برنامه‌ها» page; empty = agent off. */
        agentKey: str('ORTHO_CORE_AGENT_KEY'),
        /** The agent's own folder: downloads in progress and what it already reported (mode 700, the app's). */
        updatesDir: path.resolve(SERVER_ROOT, str('UPDATES_DIR', path.join(path.dirname(storageDir), 'updates'))),
        /**
         * Where the agent drops a verified package for the root updater (deploy/ortho-clinic-update.sh).
         * Its parent belongs to root, so the app can add files here but never swap the folder itself.
         */
        updateRequestDir: path.resolve(SERVER_ROOT, str('UPDATE_REQUEST_DIR', path.join(path.dirname(storageDir), 'update-request'))),
        /** What the root updater writes back: root-owned, the app only reads it. */
        updateStatusFile: path.resolve(SERVER_ROOT, str('UPDATE_STATUS_FILE', path.join(path.dirname(storageDir), 'update-status', 'result.json'))),
        /** The release keys the installer pinned on the first signed install; the agent checks packages against them too. */
        releaseKeysFile: str('RELEASE_KEYS_FILE', isDesktopEdition ? path.join(dataDir, 'config', 'release-keys.pem') : '/etc/ortho-clinic/release-keys.pem'),
        /**
         * Ortho Core's updates key (decisions/0041): Core signs the releases it takes from git or an
         * owner uploads with it, so the agent trusts it beside the pinned keys. Written by Core's root
         * side; a missing file means no extra key. The root updater checks its owner and mode again.
         */
        updatesKeyFile: str('CORE_UPDATES_KEY_FILE', isDesktopEdition ? path.join(dataDir, 'config', 'core-updates-key.pem') : '/etc/ortho-core/updates-key.pem'),
    },
    /** «تلفنچی», the clinic's cloud phone (decisions/0139); each clinic's token is its own, in the database. */
    telephony: {
        telefonchyUrl: str('TELEFONCHY_URL', 'https://panel.telefonchy.com').replace(/\/$/, ''),
    },
    /**
     * Clinic backups (decisions/0342): the server's defaults, set by the Ortho team in Core (coreSettings.ts) over
     * `.env`. A clinic may choose its own hour and retention; `central` also sends every clinic's snapshot to Ortho
     * Core's storage when the clinic's wallet is connected. Defaults: on, 02:00, 7 daily / 4 weekly / 12 monthly.
     */
    backup: {
        enabled: bool('BACKUP_ENABLED', true),
        hour: Math.min(23, Math.max(0, Number(str('BACKUP_HOUR', '2')) || 0)),
        keepDaily: Number(str('BACKUP_KEEP_DAILY', '7')),
        keepWeekly: Number(str('BACKUP_KEEP_WEEKLY', '4')),
        keepMonthly: Number(str('BACKUP_KEEP_MONTHLY', '12')),
        central: bool('BACKUP_CENTRAL', true),
    },
    /** «حضور و غیاب» through Finto (decisions/0336): its web service; each clinic's token is its own, in the database. */
    attendance: {
        fintoUrl: str('FINTO_URL', 'https://attapi.finto.ir/api/v1/custom').replace(/\/$/, ''),
    },
    /** ORTHO Lab: the server that runs the patient app and the lab. 'http' calls LAB_URL with tokens signed by LAB_SECRET;
     *  'fake' answers from server/src/domain/lab/fake (tests, development); 'off' hides the app and lab modules. */
    lab: {
        driver: str('LAB_DRIVER', 'off'),
        url: str('LAB_URL', 'http://127.0.0.1:3200').replace(/\/$/, ''),
        secret: str('LAB_SECRET'),
        /** Origins the patient app may be served from besides LAB_URL's (payment return addresses, decisions/0025). */
        appOrigins: str('LAB_APP_ORIGINS', '')
            .split(',')
            .map((o) => o.trim().replace(/\/$/, ''))
            .filter(Boolean),
    },
    /**
     * The patient app at my.ortho.ir: every patient link points into it (`<url>/r/<clinic>.<token>`,
     * `<url>/w/<clinic>.<token>`) and the old /r and /w pages send the patient there; the clinic's web portal
     * is closed (owner's decision 2026-12-18, D2; decisions/0391, which retired PATIENT_LINKS_IN_APP of
     * decisions/0033). The address can be set in Core (domain/system/coreSettings.ts).
     */
    patientApp: {
        url: str('PATIENT_APP_URL', 'https://my.ortho.ir').replace(/\/$/, ''),
    },
    /** Ortho Space: doctors link their Space membership to the clinic (decisions/0027). Off while either is empty;
     *  the key is the one Space's admin saves for the clinic in «اتصال به سامانه‌ها» (32+ characters). */
    space: {
        url: str('SPACE_URL').replace(/\/$/, ''),
        secret: str('SPACE_SECRET'),
    },
    /** Ortho.ir's app API (`/api/v1/app`, decisions/0032): the clinic acts there for the signed-in doctor, clinic
     *  manager or secretary with one `clinic_app` key made in Ortho.ir's panel. Off while either is empty. */
    orthoIr: {
        url: str('ORTHO_IR_URL').replace(/\/$/, ''),
        appKey: str('ORTHO_IR_APP_KEY'),
    },
    /**
     * Ortho Smile (decisions/0037): Smile signs its calls to /api/smile/v1 with this key (32+
     * characters, the one Core sets for both apps); `url` is Smile's address for the widget link
     * shown on «لبخند ارتو». Off while the secret is empty.
     */
    smile: {
        url: str('SMILE_URL', 'https://smile.ortho.ir').replace(/\/$/, ''),
        secret: str('SMILE_SECRET'),
    },
    // ---- desktop: sync-push (decisions/0362) ----
    /**
     * The clinic server's push of its changes to the cloud mirror (desktop edition, contract §3).
     * Ten seconds keeps the mirror close behind without loading a small clinic PC; 500 rows keep a
     * batch well under the mirror's 8 MB body limit; three days of sent changes stay for a look after
     * a problem before they are pruned.
     */
    sync: {
        intervalSeconds: Number(str('SYNC_INTERVAL_SECONDS', '10')),
        batchRows: Number(str('SYNC_BATCH_ROWS', '500')),
        logKeepDays: Number(str('SYNC_LOG_KEEP_DAYS', '3')),
        /** Read by sync-files (decisions/0363): the size of one file chunk sent to the mirror. */
        fileChunkBytes: Number(str('SYNC_FILE_CHUNK_BYTES', '4194304')),
    },
    // ---- desktop: windows-runtime (decisions/0368) ----
    /**
     * The Windows desktop edition's server (contract §3, §13.2): its data folder, HTTPS on the
     * clinic's network with certificates it makes itself (the shell pins the CA), and the mDNS
     * announcement the clinic's other PCs find it by. Both are on by default only on the desktop:
     * a cloud server sits behind Nginx's real certificate and must not announce itself.
     */
    desktop: {
        dataDir,
        lanTls: bool('LAN_TLS', isDesktopEdition),
        tlsDir: path.resolve(SERVER_ROOT, str('TLS_DIR', path.join(dataDir, 'tls'))),
        mdns: bool('MDNS', isDesktopEdition),
    },
    // ---- end desktop: windows-runtime ----
    // ---- desktop: windows-backup (decisions/0369) ----
    /**
     * The desktop's nightly backup (docs/desktop/contract.md §13.4). `mariadbBinDir` is where
     * mysqldump and mysql live: the installer writes the bundled MariaDB's bin folder; empty means
     * PATH (development, Linux). `rootPassword` is the bundled MariaDB's root password the installer
     * keeps only in .env (§13.1): a restore drops and recreates every table, which is safest as root;
     * without it the app's own user restores.
     */
    desktopBackup: {
        mariadbBinDir: str('MARIADB_BIN_DIR'),
        rootPassword: str('DB_ROOT_PASSWORD'),
    },
    // ---- end desktop: windows-backup ----
    envFile,
    get isProduction() {
        return this.env === 'production';
    },
    get isTest() {
        return this.env === 'test';
    },
};

export type Config = typeof config;
