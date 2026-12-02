/**
 * The one-time pairing code of a cloud mirror and the two boxes it locks (desktop edition, decisions/0366;
 * contract §11.1). The cloud operator prints a code on the new mirror; the clinic's owner types it on the clinic
 * server. The code is the only credential of `POST /api/sync/v1/pair`, and it also encrypts what crosses in that
 * one call: the clinic's APP_KEY (so the mirror can open sealed fields and files) and the link's sync secret.
 *
 * Rules: 12 characters of Crockford base32 (no I, L, O, U: nothing to misread), shown as `XXXX-XXXX-XXXX`;
 * normalised before any use (upper case, no dashes or spaces, O→0 and I/L→1 as Crockford reads them); only its
 * sha256 is stored. Boxes are AES-256-GCM, `base64(iv 12 | tag 16 | ciphertext)`, with a key from
 * HKDF-SHA256(ikm = normalised code, salt `ortho-clinic-pair`, info `app-key` | `sync-secret`).
 * Never: store or log the code or a box's contents.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

/** Crockford's base32 alphabet. 32 symbols, so one random byte & 31 picks one without bias. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12;

/** What each box carries; part of its key, so one box can never be opened as the other. */
export type PairingBoxPurpose = 'app-key' | 'sync-secret';

/** A new random code, shown as `XXXX-XXXX-XXXX`. */
export function newPairingCode(): string {
    const chars = [...randomBytes(LENGTH)].map((b) => ALPHABET[b & 31]).join('');
    return chars.match(/.{4}/g)!.join('-');
}

/** The code as typed, made comparable: upper case, without dashes and spaces, look-alike letters read as digits. */
export function normalisePairingCode(input: string): string {
    return input
        .toUpperCase()
        .replace(/[\s-]/g, '')
        .replace(/O/g, '0')
        .replace(/[IL]/g, '1');
}

/** A normalised code has the right length and alphabet. */
export function isPairingCode(normalised: string): boolean {
    return normalised.length === LENGTH && [...normalised].every((c) => ALPHABET.includes(c));
}

/** sha256 hex of the normalised code: what the mirror stores (`sync_link.pairing_code_hash`). */
export function pairingCodeHash(normalised: string): string {
    return createHash('sha256').update(normalised).digest('hex');
}

function boxKey(code: string, purpose: PairingBoxPurpose): Buffer {
    return Buffer.from(hkdfSync('sha256', normalisePairingCode(code), 'ortho-clinic-pair', purpose, 32));
}

/** Encrypts `plain` under the code for one purpose. */
export function sealPairingBox(code: string, purpose: PairingBoxPurpose, plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', boxKey(code, purpose), iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** Opens a box made by `sealPairingBox`. Throws when the code, the purpose or the bytes differ. */
export function openPairingBox(code: string, purpose: PairingBoxPurpose, box: string): string {
    const raw = Buffer.from(box, 'base64');
    if (raw.length < 28) throw new Error('pairing box too short');
    const decipher = createDecipheriv('aes-256-gcm', boxKey(code, purpose), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
