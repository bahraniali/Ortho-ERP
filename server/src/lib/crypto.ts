import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

/**
 * Field encryption for sensitive patient data (national code, medical alerts, notes).
 * AES-256-GCM, stored as `v1:` + base64(iv | tag | ciphertext) with the key derived from APP_KEY,
 * or, once a data key exists (decisions/0125), as `v2:<key id>:` + the same with that data key.
 * Data keys are random, kept in `data_keys` wrapped by a key derived from APP_KEY, and handed in
 * by domain/system/dataKeys.ts; `open` reads both forms forever, so rotating never breaks a value.
 * Changing APP_KEY makes these fields unreadable, so it must be backed up with the database.
 * Never: change APP_KEY, or seal with a data key that other processes may not have loaded yet.
 */
const PREFIX = 'v1:';
const V2 = 'v2:';

let keys: ReturnType<typeof deriveKeys> | null = null;

/** The data keys this process knows, and the one new values are sealed with (none: APP_KEY's). */
let dataKeys: { current: string | null; byId: Map<string, Buffer> } = { current: null, byId: new Map() };

function derived() {
    if (!config.appKey) throw new Error('APP_KEY is required to read or write patient data.');
    if (keys?.source !== config.appKey) keys = deriveKeys(config.appKey);
    return keys;
}

/** Every key this app derives from one APP_KEY. */
function deriveKeys(appKey: string) {
    const root = Buffer.from(appKey, 'utf8');
    return {
        enc: Buffer.from(hkdfSync('sha256', root, 'ortho-clinic', 'patient-data:enc', 32)),
        index: Buffer.from(hkdfSync('sha256', root, 'ortho-clinic', 'patient-data:index', 32)),
        files: Buffer.from(hkdfSync('sha256', root, 'ortho-clinic', 'patient-files:enc', 32)),
        links: Buffer.from(hkdfSync('sha256', root, 'ortho-clinic', 'patient-links:mac', 32)),
        wrap: Buffer.from(hkdfSync('sha256', root, 'ortho-clinic', 'data-keys:wrap', 32)),
        source: appKey,
    };
}

export const isSealed = (v: string | null | undefined) => typeof v === 'string' && (v.startsWith(PREFIX) || v.startsWith(V2));

function encrypt(key: Buffer, plain: Buffer): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
}

function decrypt(key: Buffer, raw: Buffer): Buffer {
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
}

export function seal(plain: string | null | undefined): string | null {
    if (plain === null || plain === undefined || plain === '') return null;
    const id = dataKeys.current;
    if (id) return `${V2}${id}:` + encrypt(dataKeys.byId.get(id)!, Buffer.from(plain, 'utf8')).toString('base64');
    return PREFIX + encrypt(derived().enc, Buffer.from(plain, 'utf8')).toString('base64');
}

/** Values written before encryption (no prefix) are returned as they are. Throws for a data key this process has not loaded. */
export function open(stored: string | null | undefined): string | null {
    if (stored === null || stored === undefined) return null;
    if (stored.startsWith(V2)) {
        const id = keyIdOf(stored)!;
        const key = dataKeys.byId.get(id);
        if (!key) throw new Error(`Data key ${id} is not loaded.`);
        return decrypt(key, Buffer.from(stored.slice(V2.length + id.length + 1), 'base64')).toString('utf8');
    }
    if (!stored.startsWith(PREFIX)) return stored;
    return decrypt(derived().enc, Buffer.from(stored.slice(PREFIX.length), 'base64')).toString('utf8');
}

/** The data key a value was sealed with: its id, `v1` for APP_KEY's own key, null when not sealed. */
export function keyIdOf(stored: string | null | undefined): string | null {
    if (typeof stored !== 'string') return null;
    if (stored.startsWith(PREFIX)) return 'v1';
    if (!stored.startsWith(V2)) return null;
    const end = stored.indexOf(':', V2.length);
    return end > V2.length ? stored.slice(V2.length, end) : null;
}

/**
 * Hand this process its data keys (domain/system/dataKeys.ts). `current` must be in `byId`, or null
 * to keep sealing with APP_KEY's key.
 */
export function useDataKeys(byId: Map<string, Buffer>, current: string | null): void {
    if (current && !byId.has(current)) throw new Error(`Data key ${current} is not in the list.`);
    dataKeys = { current, byId };
}

/** The id new values are sealed with, null while APP_KEY's own key is used. */
export const currentDataKey = (): string | null => dataKeys.current;

/** A data key wrapped for the `data_keys` table, with a key derived from APP_KEY. */
export const wrapDataKey = (key: Buffer): string => encrypt(derived().wrap, key).toString('base64');

/** A wrapped data key back, or an error when APP_KEY is not the one it was wrapped with. */
export const unwrapDataKey = (wrapped: string): Buffer => decrypt(derived().wrap, Buffer.from(wrapped, 'base64'));

/** A keyed hash for exact-match lookups and uniqueness on an encrypted field. */
export function blindIndex(plain: string | null | undefined): string | null {
    if (!plain) return null;
    return createHmac('sha256', derived().index).update(plain).digest('hex');
}

/** Uploaded files (OPG, photos, receipts) are kept the same way: a magic, iv | tag | ciphertext. */
const FILE_MAGIC = Buffer.from('OCF1');

export const sealBuffer = (plain: Buffer): Buffer => sealFileWith(derived().files, plain);

export const openBuffer = (stored: Buffer): Buffer => openFileWith(derived().files, stored);

function sealFileWith(key: Buffer, plain: Buffer): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([FILE_MAGIC, iv, c.getAuthTag(), body]);
}

function openFileWith(key: Buffer, stored: Buffer): Buffer {
    if (!stored.subarray(0, 4).equals(FILE_MAGIC)) throw new Error('not a sealed file');
    const d = createDecipheriv('aes-256-gcm', key, stored.subarray(4, 16));
    d.setAuthTag(stored.subarray(16, 32));
    return Buffer.concat([d.update(stored.subarray(32)), d.final()]);
}

/**
 * A short signature for links sent to patients (reminders): the link carries its own data and
 * this tag, so nothing has to be stored per link and a changed digit is refused. 128 bits.
 */
export function signLink(data: string): string {
    return createHmac('sha256', derived().links).update(data).digest('base64url').slice(0, 22);
}

/** Whether `tag` is the signature of `data` (constant time). */
export function linkSignatureValid(data: string, tag: string): boolean {
    const want = Buffer.from(signLink(data));
    const got = Buffer.from(tag);
    return want.length === got.length && timingSafeEqual(want, got);
}

/** Sealing and opening as another server with its own APP_KEY would do it (v1 form, no data keys). */
export interface ForeignCrypto {
    seal(plain: string | null | undefined): string | null;
    /** Opens a v1 value of that key; a value without a prefix is returned as it is. */
    open(stored: string | null | undefined): string | null;
    blindIndex(plain: string | null | undefined): string | null;
    sealBuffer(plain: Buffer): Buffer;
    openBuffer(stored: Buffer): Buffer;
}

/**
 * The field and file crypto of another APP_KEY. Used when a clinic moves off the multi-clinic cloud
 * (decisions/0367): its values are re-sealed under the clinic server's key, so this server's own
 * APP_KEY never leaves it. Throws Error for an empty key.
 */
export function cryptoFor(appKey: string): ForeignCrypto {
    if (!appKey) throw new Error('An APP_KEY is required.');
    const k = deriveKeys(appKey);
    return {
        seal: (plain) => (plain === null || plain === undefined || plain === '' ? null : PREFIX + encrypt(k.enc, Buffer.from(plain, 'utf8')).toString('base64')),
        open: (stored) => (stored === null || stored === undefined ? null : stored.startsWith(PREFIX) ? decrypt(k.enc, Buffer.from(stored.slice(PREFIX.length), 'base64')).toString('utf8') : stored),
        blindIndex: (plain) => (plain ? createHmac('sha256', k.index).update(plain).digest('hex') : null),
        sealBuffer: (plain) => sealFileWith(k.files, plain),
        openBuffer: (stored) => openFileWith(k.files, stored),
    };
}
