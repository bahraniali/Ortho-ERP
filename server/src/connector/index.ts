/**
 * The connector of the build without Ortho Core's kit (decisions/0355): the same names as connector/index.ts, so the
 * public repository replaces index.ts with this file and nothing else changes.
 *
 * Rules it guarantees:
 * - sign-in, the agent and updates need Ortho Core, which this build does not reach: config leaves ORTHO_CORE_* empty,
 *   so the app signs in with its own passwords and never calls these; if one is called anyway it answers «Core
 *   unavailable» (sign-in) or refuses (updates), the same way the official build behaves when Core is down;
 * - image correction and reading scanned pages are off (owner's decision 2026-11-30: they stay in the official build):
 *   pictures are kept as they are and no page is read;
 * - the generic helpers (version order, free disk, heartbeat checks) work as in the kit.
 * Never: reach the network, or pretend a person signed in.
 */
import fs from 'node:fs/promises';

/** A health state. */
export type CheckState = 'ok' | 'bad' | 'off';

/** A person as Ortho Core describes them. */
export interface CorePerson {
    sub: string;
    name: string;
    mobiles: string[];
    is_active: boolean;
    doctor_kind: 'orthodontist' | 'resident' | null;
    password_changed_at: string | null;
    password_weak: boolean;
}

/** The person at the keyboard, for Core's lockout and audit. */
export interface EndUser {
    ip: string;
    userAgent?: string;
}

/** An account the app knew before Core. */
export interface LocalAccount<U> {
    ref: string;
    name: string;
    legacyHash: string | null;
    linkedSub: string | null;
    user: U;
}

type CoreAnswer<T> =
    | { ok: true; status: number; data: T }
    | { ok: false; status: number; error: string; message: string; retryAfter: number | null; fields: Record<string, string> };
type PersonAnswer = { person: CorePerson };
type CreatedPersonAnswer = { person: CorePerson; created: boolean };

/** Ortho Core's sign-in API, as the app calls it. */
export interface SignInClient {
    passwordSignIn(input: { mobile: string; password: string; user: EndUser; localRef?: string }): Promise<CoreAnswer<PersonAnswer>>;
    requestCode(input: { mobile: string; user: EndUser; purpose?: 'login' | 'signup' }): Promise<CoreAnswer<{ sent: true; ttl: number }>>;
    verifyCode(input: { mobile: string; code: string; user: EndUser; localRef?: string }): Promise<CoreAnswer<PersonAnswer>>;
    migrate(input: { mobile: string; name: string; password: string; legacyHash: string; localRef?: string; user: EndUser }): Promise<CoreAnswer<CreatedPersonAnswer>>;
    register(input: { mobile: string; name: string; password: string; inviteCode: string; code?: string; user: EndUser; localRef?: string }): Promise<CoreAnswer<{ person: CorePerson; grants: string[] }>>;
    ensureUser(input: { mobile: string; name: string; localRef?: string }): Promise<CoreAnswer<CreatedPersonAnswer>>;
    setPassword(input: { sub: string; password: string; actor: { ref: string; name: string } }): Promise<CoreAnswer<void>>;
    changePassword(input: { sub: string; current?: string; password: string; user: EndUser }): Promise<CoreAnswer<void>>;
    byMobile(mobile: string): Promise<CoreAnswer<PersonAnswer>>;
    getUser(sub: string): Promise<CoreAnswer<CorePerson>>;
}

/** Thrown where the official build throws when Core does not answer. */
export class CoreUnreachableError extends Error {
    constructor(
        readonly path: string,
        readonly reason: 'network' | 'timeout' | 'server' | 'not_json',
        readonly status: number | null = null,
    ) {
        super(`Ortho Core did not answer ${path} (${reason}${status ? ` ${status}` : ''})`);
        this.name = 'CoreUnreachableError';
    }
}

const unavailable = (): Promise<never> => Promise.reject(new CoreUnreachableError('/api/v1', 'network'));

/** A sign-in client whose every call finds Core unreachable: this build has no Core. */
export function createSignInClient(_options: { coreUrl: string; clientId: string; clientSecret: string; timeoutMs?: number; fetchImpl?: typeof fetch }): SignInClient {
    return { passwordSignIn: unavailable, requestCode: unavailable, verifyCode: unavailable, migrate: unavailable, register: unavailable, ensureUser: unavailable, setPassword: unavailable, changePassword: unavailable, byMobile: unavailable, getUser: unavailable };
}

type PasswordOutcome<U> =
    | { kind: 'signed_in'; method: 'core_password' | 'core_migrated'; user: U; person: CorePerson; passwordWeak: boolean }
    | { kind: 'signed_in_locally'; method: 'password_legacy'; user: U; reason: 'core_unreachable' | 'migrate_deferred' }
    | { kind: 'locked'; retryAfter: number | null }
    | { kind: 'rejected'; reason: 'invalid_credentials' | 'password_differs' | 'invalid' }
    | { kind: 'core_unavailable' };

/** Sign-in through Core with lazy migration: without Core every attempt is «Core unavailable». */
export function lazyMigrate<U>(_deps: unknown): (attempt: { mobile: string; password: string; user: EndUser }) => Promise<PasswordOutcome<U>> {
    return async () => ({ kind: 'core_unavailable' });
}

/** One update order from Core: an install, or a rollback to the version run before (absent means install). */
export interface UpdateOrder {
    id: number | string;
    version: string;
    action?: 'install' | 'rollback';
}

interface KitLogger {
    info(data: Record<string, unknown>, msg: string): void;
    warn(data: Record<string, unknown>, msg: string): void;
    error(data: Record<string, unknown>, msg: string): void;
}

/** How the app would reach Core's agent API. */
export interface UpdateClient {
    coreUrl: string;
    appKey: string;
    timeoutMs?: number;
    logger?: KitLogger;
    fetchImpl?: typeof fetch;
}

/** The running Core agent. */
export interface Agent {
    beatNow(): Promise<void>;
    stop(): Promise<void>;
    readonly appliedSettingsVersion: number | null;
    readonly failures: number;
}

/** What the app hands the agent. */
interface AgentOptions extends UpdateClient {
    version: string;
    checks?: () => Promise<Record<string, CheckState>>;
    metrics?: () => Promise<Record<string, number>>;
    onSettings?: (values: Record<string, unknown>, version: number) => Promise<void> | void;
    onUpdate?: (order: UpdateOrder) => Promise<void> | void;
    intervalMs?: number;
    maxBackoffMs?: number;
    appliedSettingsVersion?: number;
    startedAt?: Date;
}

/** No agent without Core: one that never calls out. */
export function startAgent(_options: AgentOptions): Agent {
    return { beatNow: async () => {}, stop: async () => {}, appliedSettingsVersion: null, failures: 0 };
}

export type UpdateStatus = 'installing' | 'installed' | 'rolled_back' | 'failed';

export interface UpdateResult {
    status: UpdateStatus;
    message?: string;
    version?: string;
}

/** What the official build's update handling takes; here only so the app's update module compiles. */
export interface HandleUpdateOptions extends UpdateClient {
    order: UpdateOrder;
    stagingDir: string;
    verify: { publicKeys: string[]; product: string; currentVersion: string | null; [option: string]: unknown };
    formats?: readonly string[];
    handOff: (update: { order: UpdateOrder; file: string; version: string; sha256: string; [part: string]: unknown }) => Promise<{ status: UpdateStatus; message?: string; version?: string }>;
    maxBytes?: number;
    downloadTimeoutMs?: number;
}

/** Why a release package was refused. */
export class PackageError extends Error {
    constructor(
        readonly code: string,
        message: string,
    ) {
        super(message);
        this.name = 'PackageError';
    }
}

const noUpdates = (): Promise<never> => Promise.reject(new PackageError('no_core', 'This build takes its updates from its own installer, not from Ortho Core.'));

/** Updates come from the release's own installer in this build. */
export const downloadPackage = (_opts: HandleUpdateOptions): Promise<{ file: string; sha256: string; headers: { version: string | null; sha256: string | null; format: string; signature: string | null } }> => noUpdates();
/** As downloadPackage. */
export const verifyDownloaded = (_pkg: unknown, _opts: HandleUpdateOptions): Promise<{ order: UpdateOrder; file: string; format: string; version: string; sha256: string; manifest: null }> => noUpdates();
/** Nothing to tell: there is no Core. */
export const reportUpdateResult = async (_client: UpdateClient, _id: UpdateOrder['id'], _result: UpdateResult): Promise<boolean> => false;

/** -1, 0 or 1 as `a` is older, the same or newer than `b` (major.minor.patch, a pre-release before its release). */
export function compareVersions(a: string, b: string): number {
    const parse = (v: string) => {
        const [core = '', pre] = v.split('-', 2);
        return { nums: core.split('.').map(Number), pre };
    };
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < 3; i++) {
        const xi = x.nums[i] ?? 0;
        const yi = y.nums[i] ?? 0;
        if (xi !== yi) return xi < yi ? -1 : 1;
    }
    if (x.pre === y.pre) return 0;
    if (x.pre === undefined) return 1;
    if (y.pre === undefined) return -1;
    return x.pre < y.pre ? -1 : 1;
}

/** Free space under `dir` in MB, or null when it cannot be read. */
export async function diskFreeMb(dir: string): Promise<number | null> {
    try {
        const s = await fs.statfs(dir);
        return Math.floor((s.bavail * s.bsize) / (1024 * 1024));
    } catch {
        return null;
    }
}

/** The heartbeat's checks from /health: the app's own, then its dependencies as `depends_<name>`. */
export function heartbeatChecks(h: { ok: boolean; version: string; checks: Record<string, CheckState>; depends: Record<string, CheckState> }): Record<string, CheckState> {
    const out: Record<string, CheckState> = { ...h.checks };
    for (const [name, state] of Object.entries(h.depends)) out[`depends_${name}`] = state;
    return out;
}

export type CorrectionProfile = 'paper' | 'photo' | 'radiograph';
export type CorrectionStep = 'orient' | 'metadata' | 'trim' | 'levels' | 'resize';

/** The correction steps' names, for the screens that list them. */
export const CORRECTION_STEPS: Record<CorrectionStep, string> = {
    orient: 'چرخش به حالت درست',
    metadata: 'حذف اطلاعات دوربین و مکان',
    trim: 'برش حاشیهٔ خالی',
    levels: 'روشن‌تر کردن نوشته',
    resize: 'کوچک کردن تصویر خیلی بزرگ',
};

/** Nothing is corrected in this build. */
export const correctable = (_mime: string): boolean => false;
/** A correction's result, as in the official build. */
type Correction =
    | { changed: false; steps: [] }
    | { changed: true; steps: CorrectionStep[]; bytes: Buffer; mime: string; width: number; height: number };

/** Never called (correctable is false); leaves the picture as it is. */
export const correctImage = async (_bytes: Buffer, _mime: string, _profile: CorrectionProfile): Promise<Correction> => ({ changed: false, steps: [] });

export interface PageFields {
    national_codes: string[];
    mobiles: string[];
    dates: string[];
}

/** No page is read in this build. */
export const ocrReadable = (_mime: string): boolean => false;
/** Never called (ocrReadable is false). */
export const readPageText = async (_bytes: Buffer, _mime: string, _options: { langPath?: string } = {}): Promise<{ text: string; confidence: number }> => ({ text: '', confidence: 0 });
/** Nothing found in no text. */
export const findPageFields = (_text: string): PageFields => ({ national_codes: [], mobiles: [], dates: [] });

/** The parts of the image library the app calls, as in the official build. */
interface SharpImage {
    metadata(): Promise<{ width?: number; height?: number; orientation?: number; exif?: Buffer; format?: string }>;
    rotate(): SharpImage;
    trim(options?: { threshold?: number }): SharpImage;
    normalise(): SharpImage;
    resize(options: { width?: number; height?: number; fit?: 'inside'; withoutEnlargement?: boolean }): SharpImage;
    jpeg(options?: { quality?: number; mozjpeg?: boolean }): SharpImage;
    png(): SharpImage;
    webp(options?: { quality?: number }): SharpImage;
    greyscale(): SharpImage;
    raw(): SharpImage;
    toBuffer(options: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }>;
    toBuffer(): Promise<Buffer>;
}
type SharpFactory = (input: Buffer, options?: { failOn?: 'none' | 'truncated' | 'error'; limitInputPixels?: number }) => SharpImage;

/** The image library is not part of this build: callers already treat a failed load as «no picture traits». */
export function loadSharp(): Promise<SharpFactory> {
    return Promise.reject(new Error('Image processing is not part of this build.'));
}
