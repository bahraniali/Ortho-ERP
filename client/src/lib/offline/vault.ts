/**
 * The encrypted copy of «امروز» on this device (decisions/0349, owner's decision 2026-11-15): one record per device,
 * for one clinic and one staff member (the scope), sealed with AES-GCM under a key WebCrypto made non-extractable,
 * both in IndexedDB (database OFFLINE_DB).
 *
 * Rules: never in localStorage and never in plain text (only the scope, the day and the save time are readable, none
 * of them about a patient); a copy for another scope or an earlier day (Tehran) is deleted, key and all, before
 * anything else is read or written; the key never leaves the browser (exportKey fails on it by design).
 * Never: store anything but what lib/offline/today.ts picked; keep a database connection open (a sign-out's delete
 * would be blocked).
 */
import { OFFLINE_DB, wipeOfflineCopy } from '../offlineWipe';

const STORE = 'copy';

/** What the store holds under one key; `sealed` is the AES-GCM ciphertext of the board's JSON. */
interface SealedCopy {
    scope: string;
    day: string;
    savedAt: number;
    iv: Uint8Array<ArrayBuffer>;
    sealed: ArrayBuffer;
    key: CryptoKey;
}

/** A copy read back: the board and when it was saved (epoch ms). */
export interface OpenedCopy<T> {
    board: T;
    savedAt: number;
}

/** Today's date in Tehran (YYYY-MM-DD), the day a copy belongs to: it expires when that day ends. */
export function tehranDay(at = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The scope a copy belongs to: the clinic and the signed-in person. */
export const scopeOf = (clinicId: number, userId: number) => `${clinicId}:${userId}`;

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(OFFLINE_DB, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** One read or write in its own connection, closed at once (see the header: a sign-out must never be blocked). */
async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await open();
    try {
        return await new Promise<T>((resolve, reject) => {
            const request = work(database.transaction(STORE, mode).objectStore(STORE));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    } finally {
        database.close();
    }
}

/** Whether the database exists, so a read never creates an empty one (where the browser cannot say, assume it does). */
async function exists(): Promise<boolean> {
    if (!indexedDB.databases) return true;
    return (await indexedDB.databases()).some((d) => d.name === OFFLINE_DB);
}

async function readSealed(): Promise<SealedCopy | undefined> {
    if (!(await exists())) return undefined;
    return withStore<SealedCopy | undefined>('readonly', (s) => s.get('today') as IDBRequest<SealedCopy | undefined>);
}

/**
 * Keeps `board` as the copy of `day` for `scope`, replacing the previous one. A new scope or day gets a new key.
 * Side effect: may delete an older copy. Never throws: an offline copy is a convenience, the page works without it.
 */
export async function keepCopy(scope: string, day: string, board: unknown): Promise<void> {
    try {
        const previous = await readSealed();
        const reuse = previous && previous.scope === scope && previous.day === day;
        if (previous && !reuse) await wipeOfflineCopy();
        const key = reuse ? previous.key : await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(board)));
        const copy: SealedCopy = { scope, day, savedAt: Date.now(), iv, sealed, key };
        await withStore('readwrite', (s) => s.put(copy, 'today'));
    } catch {
        // Private windows and old browsers refuse IndexedDB or WebCrypto: then there is simply no offline copy.
    }
}

/**
 * Today's copy, opened, or null when there is none. A copy of an earlier day is deleted here (the day's end is its
 * expiry). Never throws.
 */
export async function readCopy<T>(): Promise<OpenedCopy<T> | null> {
    try {
        const copy = await readSealed();
        if (!copy) return null;
        if (copy.day !== tehranDay()) {
            await wipeOfflineCopy();
            return null;
        }
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy.iv }, copy.key, copy.sealed);
        return { board: JSON.parse(new TextDecoder().decode(plain)) as T, savedAt: copy.savedAt };
    } catch {
        return null;
    }
}

/**
 * Deletes the copy unless it belongs to `scope` (null: nobody signed in, so always) and to today. Called on every
 * page, so a sign-out, an expired session or a switch of clinic or person never leaves another's copy behind.
 */
export async function keepOnlyScope(scope: string | null): Promise<void> {
    if (scope === null) return wipeOfflineCopy();
    try {
        const copy = await readSealed();
        if (copy && (copy.scope !== scope || copy.day !== tehranDay())) await wipeOfflineCopy();
    } catch {
        await wipeOfflineCopy();
    }
}
