/**
 * Object keys of the backup destinations: '/'-separated relative names such as
 * `clinic-12/objects/ab/abcd…`, checked the same way for every store (decisions/0344).
 *
 * Rules: a key is non-empty, relative, without backslashes, control characters or empty, `.` and
 * `..` segments, so that no store can be made to write or read outside its own root. A list prefix
 * follows the same rules but may be empty or end with '/'.
 * Never: normalise a bad key into a good one; a bad key is refused, not repaired.
 */

const MAX_KEY_LENGTH = 1024;
// Control characters (NUL included) and backslashes would mean different things on different stores.
const FORBIDDEN = /[\u0000-\u001f\u007f\\]/;

/**
 * Throws when `key` is not a safe object key.
 * @throws Error with a Persian message naming the key.
 */
export function assertSafeKey(key: string): void {
    if (!isSafePath(key)) throw new Error(`نام فایل پشتیبان «${key}» مجاز نیست.`);
}

/**
 * Throws when `prefix` is not a safe list prefix: '' (everything), or a safe key optionally ending in '/'.
 * @throws Error with a Persian message naming the prefix.
 */
export function assertSafePrefix(prefix: string): void {
    if (prefix === '') return;
    const body = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    if (!isSafePath(body)) throw new Error(`پیشوند «${prefix}» مجاز نیست.`);
}

/**
 * The folder part of a list prefix, where a walk of a file tree starts: `a/b/c` → `a/b`, `a/b/` → `a/b`, `abc` → ''.
 */
export function prefixFolder(prefix: string): string {
    const slash = prefix.lastIndexOf('/');
    return slash < 0 ? '' : prefix.slice(0, slash);
}

/**
 * True for the temporary names the stores write before an atomic rename (`<key>.part-<random>`); listings skip them.
 */
export function isPartialUpload(name: string): boolean {
    return /\.part-[0-9a-f]+$/.test(name);
}

function isSafePath(value: string): boolean {
    if (value === '' || value.length > MAX_KEY_LENGTH || FORBIDDEN.test(value)) return false;
    return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}
