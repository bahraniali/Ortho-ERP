/**
 * Retention at one destination (decisions/0342): deletes the full snapshots retention.ts does not keep, then the
 * file objects no kept snapshot names any more.
 *
 * Rules it guarantees:
 * - full snapshots are thinned by retention.ts; filtered ones (decisions/0346) are kept FILTERED_KEEP_DAYS and then
 *   deleted, whatever the retention numbers (a saved filter run every day would otherwise pile up); while kept they
 *   protect the objects they name;
 * - an object is named by every snapshot taken between its first and last reference (a file exists from its upload
 *   until it is deleted), so it is deleted only when no unpruned snapshot's time falls in that stretch;
 * - a snapshot's clear header goes first, so a half-deleted snapshot reads as unfinished, never as complete.
 *
 * Never: delete anything of another clinic or destination (every query names both).
 */
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import type { BackupDestination } from './destinations/types.js';
import { snapshotsToKeep } from './retention.js';
import { objectKey, snapshotKeys } from './layout.js';
import type { Retention } from './settings.js';

/** What a prune removed. */
export interface PruneResult {
    snapshots: number;
    objects: number;
}

/**
 * Filtered snapshots are a convenience copy, never what the clinic is restored from, so a month is enough: decided by
 * the development team under the owner's go 2026-11-15; to review (decisions/0346).
 */
export const FILTERED_KEEP_DAYS = 30;

/** Prunes one destination of a clinic under `keep`. Errors: the destination's (Persian) errors; what was done stays recorded. */
export async function pruneDestination(clinicId: number, ref: string, dest: BackupDestination, keep: Retention, now = new Date()): Promise<PruneResult> {
    const live = await db().selectFrom('backup_snapshots').select(['id', 'snapshot', 'created_at']).where('clinic_id', '=', clinicId).where('dest_ref', '=', ref).where('kind', '=', 'full').where('pruned_at', 'is', null).execute();
    const kept = new Set(snapshotsToKeep(live.map((s) => s.created_at), keep).map((d) => d.getTime()));
    const old = await db().selectFrom('backup_snapshots').select(['id', 'snapshot', 'created_at']).where('clinic_id', '=', clinicId).where('dest_ref', '=', ref).where('kind', '=', 'filtered').where('pruned_at', 'is', null).where('created_at', '<', new Date(now.getTime() - FILTERED_KEEP_DAYS * 86_400_000)).execute();
    let snapshots = 0;
    for (const s of [...live.filter((x) => !kept.has(x.created_at.getTime())), ...old]) {
        const keys = snapshotKeys(s.snapshot);
        for (const k of [keys.header, keys.manifest, keys.data]) await dest.remove(k);
        await db().updateTable('backup_snapshots').set({ pruned_at: new Date() }).where('id', '=', s.id).execute();
        snapshots++;
    }
    const garbage = await sql<{ object_id: string }>`
        SELECT o.object_id FROM backup_objects o
        WHERE o.clinic_id = ${clinicId} AND o.dest_ref = ${ref}
          AND NOT EXISTS (
            SELECT 1 FROM backup_snapshots s
            WHERE s.clinic_id = o.clinic_id AND s.dest_ref = o.dest_ref AND s.pruned_at IS NULL
              AND s.created_at BETWEEN o.first_ref_at AND o.last_ref_at)`.execute(db());
    for (const { object_id } of garbage.rows) {
        await dest.remove(objectKey(object_id));
        await db().deleteFrom('backup_objects').where('clinic_id', '=', clinicId).where('dest_ref', '=', ref).where('object_id', '=', object_id).execute();
    }
    return { snapshots, objects: garbage.rows.length };
}
