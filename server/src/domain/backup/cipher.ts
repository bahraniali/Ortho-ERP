/**
 * The backup's encryption (decisions/0342, format in docs/backup-format.md): each clinic's random 256-bit backup key,
 * the text a manager keeps it as, and the container every stored part and file object is written in.
 *
 * Rules it guarantees:
 * - every part and object is AES-256-GCM with a fresh 12-byte IV, so a changed or cut byte fails to open;
 * - a container names the key it was made with (key id), so the wrong key is refused with a clear message;
 * - a file object's name is HMAC-SHA256 of its plain SHA-256 under the backup key: the same file is stored once,
 *   and someone holding only the destination cannot test whether a known picture is in it.
 *
 * Never: log or audit a key, or write a part in clear except the snapshot's small header.
 */
import crypto from 'node:crypto';

/** The first bytes of every encrypted part ("Ortho Clinic Backup", container version 1). */
const MAGIC = Buffer.from('OCB1', 'latin1');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** How the key text starts, so a pasted key is recognised (and a mistyped prefix is caught). */
const KEY_TEXT_PREFIX = 'OCB';

/** A clinic's backup key, and its id (the first 16 hex of its SHA-256), which names it without revealing it. */
export interface BackupKey {
    id: string;
    bytes: Buffer;
}

/** The key id of a raw key: 16 hex characters. */
export const keyIdOf = (bytes: Buffer): string => crypto.createHash('sha256').update('ortho-clinic-backup-key:').update(bytes).digest('hex').slice(0, 16);

/** A new random backup key. */
export function newBackupKey(): BackupKey {
    const bytes = crypto.randomBytes(32);
    return { id: keyIdOf(bytes), bytes };
}

/** The key as a manager writes it down: `OCB-` and the key in base32, in groups of four letters. */
export function keyToText(key: BackupKey): string {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const b of key.bytes) {
        value = (value << 8) | b;
        bits += 8;
        while (bits >= 5) {
            out += BASE32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
    return `${KEY_TEXT_PREFIX}-${out.match(/.{1,4}/g)!.join('-')}`;
}

/**
 * Reads a key the way a person may type it: any case, with or without dashes and spaces. Throws an Error in
 * Persian when the text is not a backup key.
 */
export function keyFromText(text: string): BackupKey {
    const clean = text.toUpperCase().replace(/[\s-]/g, '');
    const body = clean.startsWith(KEY_TEXT_PREFIX) ? clean.slice(KEY_TEXT_PREFIX.length) : clean;
    if (!/^[A-Z2-7]{52}$/.test(body)) throw new Error('این متن کلید پشتیبان نیست؛ کلید با OCB- شروع می‌شود و ۵۲ حرف و رقم دارد.');
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];
    for (const c of body) {
        value = (value << 5) | BASE32.indexOf(c);
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    const raw = Buffer.from(bytes.slice(0, 32));
    return { id: keyIdOf(raw), bytes: raw };
}

/** Encrypts one part or object into the container: MAGIC, key id length and text, IV, ciphertext, GCM tag. */
export function encryptPart(key: BackupKey, plain: Uint8Array): Buffer {
    const iv = crypto.randomBytes(IV_BYTES);
    const header = Buffer.concat([MAGIC, Buffer.from([key.id.length]), Buffer.from(key.id, 'latin1'), iv]);
    const cipher = crypto.createCipheriv('aes-256-gcm', key.bytes, iv);
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

/** The key id a container was made with; throws when the bytes are not a backup container. */
export function containerKeyId(stored: Uint8Array): string {
    const buf = Buffer.from(stored);
    if (buf.length < 5 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error('این فایل بخشی از پشتیبان ارتو کلینیک نیست.');
    return buf.subarray(5, 5 + buf[4]).toString('latin1');
}

/** Opens a container. Throws (Persian) for another key, and when the bytes were changed or cut. */
export function decryptPart(key: BackupKey, stored: Uint8Array): Buffer {
    const buf = Buffer.from(stored);
    const id = containerKeyId(buf);
    if (id !== key.id) throw new Error(`این بخش با کلید دیگری (${id}) رمز شده است.`);
    const headerEnd = 5 + buf[4] + IV_BYTES;
    if (buf.length < headerEnd + TAG_BYTES) throw new Error('بخش رمزشده ناقص است.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key.bytes, buf.subarray(5 + buf[4], headerEnd));
    decipher.setAAD(buf.subarray(0, headerEnd));
    decipher.setAuthTag(buf.subarray(buf.length - TAG_BYTES));
    try {
        return Buffer.concat([decipher.update(buf.subarray(headerEnd, buf.length - TAG_BYTES)), decipher.final()]);
    } catch {
        throw new Error('بخش رمزشده باز نشد: فایل تغییر کرده یا ناقص است.');
    }
}

/** The stored name of a file object: HMAC-SHA256(key, "object:" + plain SHA-256 hex), hex. */
export const objectIdOf = (key: BackupKey, sha256: string): string => crypto.createHmac('sha256', key.bytes).update(`object:${sha256}`).digest('hex');

/** SHA-256 hex of some bytes. */
export const sha256Of = (bytes: Uint8Array): string => crypto.createHash('sha256').update(bytes).digest('hex');
