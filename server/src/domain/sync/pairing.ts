/**
 * The cloud mirror's side of pairing (desktop edition, decisions/0366; contract §11.1): the operator makes a
 * one-time code on a new, empty mirror (`cli mirror:pair-code`), and the clinic server presents it once at
 * `POST /api/sync/v1/pair` to receive the link id and the sync secret, handing over the clinic's APP_KEY.
 *
 * Rules: a code is made only on the cloud edition and only while the database holds no clinic (a mirror is a
 * copy of one clinic server and nothing else, and nothing in it may already be sealed with another key); it is
 * valid 24 hours and burned by 5 wrong tries or by one successful pairing. A wrong code never reveals anything
 * but `bad_code`; a right code with another schema version is refused without burning the code (the operator
 * updates one side and the owner tries again). On success the clinic's APP_KEY is written into this server's
 * ENV_FILE (atomic rename) and becomes this process's key at once, so the link secret is sealed under the key the
 * restarted process will have; the HTTP layer then exits so the service manager restarts the mirror.
 * Never: store or log the code, the APP_KEY or the secret in clear; pair a server that is not a mirror.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'kysely';
import { config } from '../../config.js';
import { db, type Conn } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { parse, z } from '../../lib/validate.js';
import { edition, isMirror, saveSyncLink, setClinicMode } from '../edition/edition.js';
import { SyncRefusal } from './apply.js';
import { isPairingCode, newPairingCode, normalisePairingCode, openPairingBox, pairingCodeHash, sealPairingBox } from './pairingCode.js';
import { schemaName, updateSyncState } from './state.js';

/** How long a printed code stays valid (contract §11.1). */
export const PAIRING_CODE_HOURS = 24;
/** Wrong tries that burn a code (contract §11.1). */
export const PAIRING_MAX_FAILURES = 5;

/**
 * Makes a new pairing code on this cloud server and turns it into a mirror waiting for its clinic server.
 * Result: the code as shown (`XXXX-XXXX-XXXX`) and when it expires. A new code replaces an earlier one.
 * Throws Error on the desktop edition and when the database already holds a clinic.
 * Side effects: mode `mirror` (audited by edition), the link row in state `pairing` with the code's hash, the
 * failure count reset.
 */
export async function makePairingCode(now = new Date()): Promise<{ code: string; expiresAt: Date }> {
    if (edition() !== 'cloud') throw new Error('A pairing code is made on a cloud mirror (EDITION=cloud), not on a clinic server.');
    const clinics = await db().selectFrom('clinics').select(sql<number>`COUNT(*)`.as('n')).executeTakeFirstOrThrow();
    if (Number(clinics.n) > 0) throw new Error('This database already holds clinic data: a mirror needs its own new, empty database (deploy/mirror/new-mirror.sh).');
    if (!isMirror()) await setClinicMode('mirror');
    const code = newPairingCode();
    const expiresAt = new Date(now.getTime() + PAIRING_CODE_HOURS * 3_600_000);
    await saveSyncLink({ role: 'mirror', linkId: '', peerUrl: null, secret: null, state: 'pairing', pairedAt: null, lastError: null, pairingCodeHash: pairingCodeHash(normalisePairingCode(code)), pairingExpiresAt: expiresAt });
    // saveSyncLink carries no failure count (edition's API); the count belongs to this code only.
    await db().updateTable('sync_link').set({ pairing_failures: 0 }).where('id', '=', 1).execute();
    return { code, expiresAt };
}

const pairSchema = z.object({
    code: z.string().min(1).max(32),
    server_id: z.string().min(1).max(64),
    schema: z.string().min(1).max(100),
    version: z.string().min(1).max(40),
    clinics: z.array(z.object({ id: z.number().int().positive(), name: z.string().max(200) })).max(1000),
    app_key_box: z.string().min(1).max(1000),
});

/** The mirror's answer to a successful pairing (contract §11.1). */
export interface PairAnswer {
    link_id: string;
    secret_box: string;
    mirror_schema: string;
    mirror_version: string;
}

/**
 * Checks a clinic server's pairing request and, when the code is right, pairs: a new link id and secret, the
 * link in state `snapshot` (the clinic server sends its full copy next), the clinic's APP_KEY written into
 * `envFile` and used by this process from now on.
 * Throws `SyncRefusal`: 404 `not_mirror`, 401 `bad_code` (wrong, expired or burned; a wrong code counts as a
 * failure), 409 `already_paired`, 409 `schema_mismatch` (with `mirror_schema`), 422 `bad_box`; `ValidationError`
 * for a malformed body. Side effects: ENV_FILE rewritten, `config.appKey` changed, `sync_link` and `sync_state` reset.
 */
export async function pairWithPrimary(input: unknown, envFile = config.envFile, now = new Date()): Promise<PairAnswer> {
    const request = parse(pairSchema, input);
    if (!isMirror()) throw new SyncRefusal(404, { error: 'not_mirror' });
    const code = normalisePairingCode(request.code);
    const link = await pairingRow(db());
    if (['snapshot', 'live', 'paused'].includes(link?.state ?? '')) throw new SyncRefusal(409, { error: 'already_paired' });
    const usable = link?.pairing_code_hash && link.pairing_expires_at && link.pairing_expires_at > now && Number(link.pairing_failures) < PAIRING_MAX_FAILURES;
    if (!usable) throw new SyncRefusal(401, { error: 'bad_code' });
    const codeHash = pairingCodeHash(code);
    if (!isPairingCode(code) || !sameHash(codeHash, link.pairing_code_hash!)) {
        await db().updateTable('sync_link').set({ pairing_failures: sql`pairing_failures + 1` }).where('id', '=', 1).execute();
        throw new SyncRefusal(401, { error: 'bad_code' });
    }
    const mirrorSchema = await schemaName();
    if (request.schema !== mirrorSchema) throw new SyncRefusal(409, { error: 'schema_mismatch', mirror_schema: mirrorSchema });
    const appKey = openedAppKey(code, request.app_key_box);
    return db().transaction().execute(async (tx) => {
        // Two clinic servers racing with the same code: only the first one that locks the row pairs.
        const locked = await pairingRow(tx, true);
        if (locked?.state !== 'pairing' || locked.pairing_code_hash !== codeHash) throw new SyncRefusal(409, { error: 'already_paired' });
        await writeAppKey(envFile, appKey);
        // The secret below is sealed with the clinic's key: the key this mirror restarts with.
        config.appKey = appKey;
        const linkId = randomBytes(16).toString('hex');
        const secret = randomBytes(32).toString('base64url');
        await saveSyncLink({ role: 'mirror', linkId, peerUrl: null, secret, state: 'snapshot', pairedAt: now, lastError: null, pairingCodeHash: null, pairingExpiresAt: null }, tx);
        await updateSyncState({ applied_through: 0, pushed_through: 0, last_change_at: null, last_success_at: null, failures: 0, last_error: null }, tx);
        logger.info({ serverId: request.server_id, clinics: request.clinics.map((c) => c.id), version: request.version }, 'paired with a clinic server');
        return { link_id: linkId, secret_box: sealPairingBox(code, 'sync-secret', secret), mirror_schema: mirrorSchema, mirror_version: config.version };
    });
}

/** The pairing columns of the link row, locked for the transaction when `lock`. */
async function pairingRow(conn: Conn, lock = false) {
    const q = conn.selectFrom('sync_link').select(['state', 'pairing_code_hash', 'pairing_expires_at', 'pairing_failures']).where('id', '=', 1);
    return (lock ? q.forUpdate() : q).executeTakeFirst();
}

/** The clinic's APP_KEY from its box; 422 `bad_box` when the box does not open (bytes damaged on the way). */
function openedAppKey(code: string, box: string): string {
    try {
        const key = openPairingBox(code, 'app-key', box);
        if (key) return key;
    } catch {
        // Falls through to the refusal: the code was right, so the box itself is damaged.
    }
    throw new SyncRefusal(422, { error: 'bad_box' });
}

function sameHash(a: string, b: string): boolean {
    return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/**
 * Sets `APP_KEY=<key>` in the env file, keeping every other line and the file's mode (600 for a new file):
 * written to a temporary file beside it, then renamed over it, so a crash never leaves half a file.
 */
export async function writeAppKey(envFile: string, appKey: string): Promise<void> {
    let text = '';
    let mode = 0o600;
    try {
        text = await fs.readFile(envFile, 'utf8');
        mode = (await fs.stat(envFile)).mode & 0o777;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    const lines = text.split('\n').filter((l) => !/^\s*(export\s+)?APP_KEY\s*=/.test(l));
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push(`APP_KEY=${appKey}`, '');
    const tmp = path.join(path.dirname(envFile), `.${path.basename(envFile)}.${randomBytes(6).toString('hex')}.tmp`);
    await fs.writeFile(tmp, lines.join('\n'), { mode });
    await fs.rename(tmp, envFile);
}
