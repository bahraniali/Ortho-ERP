/**
 * The sync API between a clinic server and its cloud mirror, at `/api/sync/v1` (decisions/0362, contract §6).
 *
 * Mounted before sessions, CSRF and the JSON parser: the signature covers the exact body bytes, so the body is
 * read raw here (8 MB at most: a 500-row batch, a 4 MiB file chunk). Each sync stream adds its area with one
 * import and one `register<Area>SyncRoutes(r)` call; the areas' shared middleware is in http/sync/support.ts.
 * Answers JSON only, 404 `{"error":"not_found"}` for an unknown path.
 */
import express from 'express';
import { registerChangesSyncRoutes } from './sync/changes.js';
import { registerCommandSyncRoutes } from './sync/commands.js';
import { registerFilesSyncRoutes } from './sync/files.js';
import { multiClinic } from '../multiClinic/index.js';
import { multiClinicOn } from '../multiClinic/on.js';
import { registerSnapshotSyncRoutes } from './sync/snapshot.js';
import { signedBy } from './sync/support.js';

/** The /api/sync/v1 router. */
export function syncApi(): express.Router {
    const r = express.Router();
    r.use(express.raw({ type: '*/*', limit: '8mb' }));
    registerChangesSyncRoutes(r);
    // sync-files' routes expect the router to have checked the signature (res.locals.syncLinkId).
    r.use('/files', signedBy());
    registerFilesSyncRoutes(r);
    registerCommandSyncRoutes(r);
    registerSnapshotSyncRoutes(r);
    // A clinic's move off the multi-clinic cloud exists only where there are many clinics (decisions/0372).
    if (multiClinicOn()) multiClinic.registerSyncRoutes(r);
    r.use((_req, res) => void res.status(404).json({ error: 'not_found' }));
    return r;
}
