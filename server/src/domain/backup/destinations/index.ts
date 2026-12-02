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
import type { BackupDestination, DestinationConfig } from './types.js';

export type { BackupDestination, DestinationConfig } from './types.js';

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
            return s3Destination(config);
        case 'sftp':
            return sftpDestination(config, hooks);
        case 'folder':
            return folderDestination(config);
    }
}
