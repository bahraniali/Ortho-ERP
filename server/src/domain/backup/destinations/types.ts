/**
 * The contract every backup destination implements (decisions/0342): a flat store of named byte objects. The backup
 * engine (domain/backup) writes only encrypted containers and one small clear header per snapshot through it.
 *
 * Rules every adapter guarantees: keys are relative paths of `A-Za-z0-9._:/-`; `put` replaces an object whole;
 * `list(prefix)` returns full keys that start with `prefix`; `check()` proves it can write now and throws an Error
 * whose message is Persian, for the settings page. Never: log credentials or object contents.
 */

/** One place backups go. Keys are relative; index.ts scopes them under the clinic's own folder. */
export interface BackupDestination {
    /** core | s3 | sftp | folder. */
    readonly kind: string;
    /** Writes (or replaces) one object. */
    put(key: string, body: Uint8Array): Promise<void>;
    /** Reads one object whole; throws when it is missing. */
    get(key: string): Promise<Uint8Array>;
    /** Whether an object exists. */
    has(key: string): Promise<boolean>;
    /** Every key starting with `prefix`. */
    list(prefix: string): Promise<string[]>;
    /** Deletes one object; a missing object is not an error. */
    remove(key: string): Promise<void>;
    /** Throws a Persian-message error when it cannot write. */
    check(): Promise<void>;
}

/**
 * Which networks an S3 or SFTP destination may reach (security review 2026-12-18). Cloud and multi-clinic servers:
 * public addresses only, checked after DNS (lib/publicAddress.ts), and S3 over https only, so a clinic's manager can
 * never point the server at itself, its private network or the metadata service. The desktop edition allows the
 * clinic's own LAN (a NAS is the usual SFTP target there). `resolve` is for tests, which never reach a real DNS.
 */
export interface NetworkPolicy {
    privateAllowed: boolean;
    resolve?: (host: string) => Promise<string[]>;
}

/** The safe default: public addresses only. */
export const PUBLIC_ONLY: NetworkPolicy = { privateAllowed: false };

/** A destination's settings as the clinic saves them (sealed in backup_destinations.sealed_config). */
export type DestinationConfig =
    | { kind: 'core' }
    | { kind: 's3'; endpoint: string; region: string; bucket: string; accessKey: string; secretKey: string; prefix?: string; pathStyle?: boolean }
    | {
          kind: 'sftp';
          host: string;
          port?: number;
          username: string;
          password?: string;
          privateKey?: string;
          path: string;
          /**
           * The server's host key as `ssh-keygen -lf` prints it, base64 SHA-256 without the `SHA256:` prefix
           * (decisions/0346). Set: a server showing another key is refused. Unset: the first key seen is pinned.
           */
          hostKeySha256?: string;
      }
    | { kind: 'folder'; path: string };
