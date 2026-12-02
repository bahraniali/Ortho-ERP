/**
 * The mirror's change endpoints (decisions/0362, contract §6.2): `POST /api/sync/v1/changes` takes one batch from
 * the clinic server; `GET /api/sync/v1/state` says how far the mirror is. Signed with the paired link's secret,
 * mirror only. Rules live in domain/sync/receive.ts.
 */
import type { Router } from 'express';
import { mirrorSyncState, receiveChanges } from '../../domain/sync/receive.js';
import { jsonBody, mirrorOnly, signedBy, syncRoute } from './support.js';

/** Registers the change routes on the sync router. */
export function registerChangesSyncRoutes(r: Router): void {
    /** Applies one batch in order and answers `{"applied_through": N}`; 409 gap / schema_behind, 422 for a bad batch. */
    r.post('/changes', signedBy(), mirrorOnly, syncRoute((req) => receiveChanges(jsonBody(req))));
    /** The mirror's applied seq, schema, version, last change time and received files. */
    r.get('/state', signedBy(), mirrorOnly, syncRoute(() => mirrorSyncState()));
}
