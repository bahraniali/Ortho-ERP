/**
 * Deleting the offline copy of «امروز» (decisions/0349) at sign-out. Kept apart from lib/offline/ and tiny, because
 * the sign-out button is on every page and must not wait for the background file that holds the rest.
 * Rule: the whole database goes, with the encryption key inside it, so nothing of the copy can be read afterwards.
 * Never: hold the sign-out for more than a moment (a blocked delete resolves too; the next page wipes again).
 */

/** The IndexedDB database that holds the encrypted copy and its key; lib/offline/vault.ts opens it. */
export const OFFLINE_DB = 'ortho-clinic-offline';

/** Deletes the copy and its key. Never rejects: a browser without IndexedDB has nothing to delete. */
export function wipeOfflineCopy(): Promise<void> {
    return new Promise((resolve) => {
        try {
            const request = indexedDB.deleteDatabase(OFFLINE_DB);
            request.onsuccess = request.onerror = request.onblocked = () => resolve();
        } catch {
            resolve();
        }
    });
}
