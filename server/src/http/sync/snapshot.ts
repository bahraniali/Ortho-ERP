/**
 * The cloud mirror's pairing and first-copy endpoints (desktop edition, decisions/0366; contract §11.1–11.2):
 * `POST /api/sync/v1/pair` (the one-time code is the credential, 5 calls per 10 minutes per address) and the
 * signed `POST /api/sync/v1/snapshot/{begin,rows,end}` (mirror only). Rules live in domain/sync/pairing.ts and
 * domain/sync/snapshotReceive.ts; this layer parses and answers JSON.
 * After a successful pairing the process exits (status 0) once the answer is sent, so the service manager
 * restarts the mirror with the clinic's APP_KEY that pairing wrote into ENV_FILE.
 */
import type { Router } from 'express';
import { pairWithPrimary } from '../../domain/sync/pairing.js';
import { beginSnapshot, endSnapshot, receiveSnapshotRows } from '../../domain/sync/snapshotReceive.js';
import { throttle } from '../router.js';
import { jsonBody, mirrorOnly, signedBy, syncRoute } from './support.js';

/** How the mirror restarts after pairing; tests that pair in their own process replace `exit`. */
export const pairingRestart = {
    exit(): void {
        setTimeout(() => process.exit(0), 200).unref();
    },
};

/** Registers the pairing and snapshot routes on the sync router. */
export function registerSnapshotSyncRoutes(r: Router): void {
    /** Pairs with a clinic server: `{link_id, secret_box, mirror_schema, mirror_version}`; 401 bad_code, 409 already_paired / schema_mismatch. */
    r.post(
        '/pair',
        throttle(5, 10),
        syncRoute(async (req, res) => {
            const answer = await pairWithPrimary(jsonBody(req));
            res.on('finish', () => pairingRestart.exit());
            return answer;
        }),
    );
    /** Empties every captured table before the copy; 409 schema_behind. */
    r.post('/snapshot/begin', signedBy(), mirrorOnly, syncRoute((req) => beginSnapshot(jsonBody(req))));
    /** One page of one table's rows; 422 unknown_table / unknown_column. */
    r.post('/snapshot/rows', signedBy(), mirrorOnly, syncRoute((req) => receiveSnapshotRows(jsonBody(req))));
    /** The copy is complete up to `start_seq`; the change push carries on from there. */
    r.post('/snapshot/end', signedBy(), mirrorOnly, syncRoute((req) => endSnapshot(jsonBody(req))));
}
