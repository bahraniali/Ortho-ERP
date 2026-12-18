/**
 * Builds a clinic's backup destination from its saved config (decisions/0342), scoped to the clinic's own folder
 * `clinic-<id>/`, so several clinics of one server can share a bucket or a folder without ever seeing each other's
 * keys. Never: hand out an unscoped destination to the backup engine.
 */
import { ValidationError } from '../../../lib/errors.js';
import { coreAccountOf, coreDestination } from './core.js';
import { folderDestination } from './folder.js';
import { s3Destination } from './s3.js';
import { sftpDestination, type SftpHooks } from './sftp.js';
import { isDesktop } from '../../edition/edition.js';
import type { BackupDestination, DestinationConfig, NetworkPolicy } from './types.js';

export type { BackupDestination, DestinationConfig } from './types.js';

/** Why a `folder` destination is refused off the desktop edition. */
export const FOLDER_DESKTOP_ONLY = 'پوشه روی سرور فقط در نسخهٔ ویندوز مطب پذیرفته است؛ اینجا فضای ارتو، فضای ابری S3 یا SFTP را انتخاب کنید.';

/** The networks S3 and SFTP may reach here: the clinic's LAN only on the desktop edition (types.ts NetworkPolicy). */
export const networkPolicy = (): NetworkPolicy => ({ privateAllowed: isDesktop() });

/** The folder every key of a clinic lives under at a destination. */
export const clinicPrefix = (clinicId: number) => `clinic-${clinicId}/`;

/** A view of `inner` where every key is under `prefix`; `list` answers keys without the prefix. */
export function scoped(inner: BackupDestination, prefix: string): BackupDestination {
    return {
        kind: inner.kind,
        put: (key, body) => inner.put(prefix + key, body),
        get: (key) => inner.get(prefix + key),
        has: (key) => inner.has(prefix + key),
        list: async (p) => (await inner.list(prefix + p)).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
        remove: (key) => inner.remove(prefix + key),
        check: () => inner.check(),
    };
}

/**
 * The destination for a clinic's config, scoped to `clinic-<id>/`; `hooks` reach an SFTP destination (its host key
 * to pin, decisions/0346). Throws ValidationError('destination') when the config is `core` and Ortho Core storage is
 * not connected for the clinic.
 */
export async function destinationFor(config: DestinationConfig, clinicId: number, hooks: SftpHooks = {}): Promise<BackupDestination> {
    return scoped(await unscoped(config, clinicId, hooks), clinicPrefix(clinicId));
}

async function unscoped(config: DestinationConfig, clinicId: number, hooks: SftpHooks): Promise<BackupDestination> {
    switch (config.kind) {
        case 'core': {
            const account = await coreAccountOf(clinicId);
            if (!account) throw ValidationError.of('destination', 'فضای ارتو برای این مطب وصل نیست؛ اول از «تنظیمات ← پیام و کیف پول» کیف پول را وصل کنید.');
            return coreDestination(account);
        }
        case 's3':
            return s3Destination(config, networkPolicy());
        case 'sftp':
            return sftpDestination(config, hooks, networkPolicy());
        case 'folder':
            // A folder on the server itself is the desktop's own disk; on a shared server it would let one clinic's
            // manager write where they choose (security review 2026-12-18). A row saved before is refused here too.
            if (!isDesktop()) throw ValidationError.of('destination', FOLDER_DESKTOP_ONLY);
            return folderDestination(config);
    }
}
