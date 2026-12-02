/**
 * Checks that a clinic's newest backup can be read back (decisions/0342): at every place its backups go, the newest
 * snapshot's header, manifest and data part are fetched, their hashes checked and opened with the clinic's key, and
 * a sample of its file objects (or all) is opened and compared with their plain SHA-256. Phase 5's weekly restore
 * test (restoreTest.ts) calls verifyLatest.
 *
 * Rules it guarantees: reads only, except `backup_snapshots.verified_at` on success. Never: write a decrypted byte
 * anywhere, or name a patient in a problem (problems name files by their layout path, which holds numbers only).
 */
import { db } from '../../db/index.js';
import { openSnapshot } from './reader.js';
import { activeDestinations, clinicBackupKey, problemText, type ActiveDestination } from './settings.js';

/** One destination's verdict. */
export interface VerifyResult {
    ref: string;
    label: string;
    snapshot: string | null;
    ok: boolean;
    filesChecked: number;
    problems: string[];
}

/** How deep verifyLatest goes: how many file objects it opens (`all` for every one; default 20, picked at random). */
export interface VerifyOptions {
    files?: number | 'all';
    destinations?: ActiveDestination[];
    /** Only snapshots of this kind (the weekly restore test checks the newest full one, decisions/0346); default any. */
    kind?: 'full' | 'filtered';
}

/**
 * Verifies the newest finished snapshot this server recorded at each of the clinic's destinations. Result: one
 * verdict per destination (a destination with no snapshot yet is not ok). Never throws for a destination's failure;
 * it is a problem in that verdict. Side effect: `verified_at` of each snapshot that passed.
 */
export async function verifyLatest(clinicId: number, opts: VerifyOptions = {}): Promise<VerifyResult[]> {
    const { key } = await clinicBackupKey(clinicId);
    const out: VerifyResult[] = [];
    for (const active of opts.destinations ?? (await activeDestinations(clinicId))) {
        let newest = db().selectFrom('backup_snapshots').select(['id', 'snapshot']).where('clinic_id', '=', clinicId).where('dest_ref', '=', active.ref).where('pruned_at', 'is', null);
        if (opts.kind) newest = newest.where('kind', '=', opts.kind);
        const latest = await newest.orderBy('created_at', 'desc').limit(1).executeTakeFirst();
        const result: VerifyResult = { ref: active.ref, label: active.label, snapshot: latest?.snapshot ?? null, ok: false, filesChecked: 0, problems: [] };
        out.push(result);
        if (!latest) {
            result.problems.push('هنوز پشتیبانی در این محل ثبت نشده است.');
            continue;
        }
        try {
            const opened = await openSnapshot(await active.open(), { snapshot: latest.snapshot, key });
            const present = opened.files.filter((f) => f.object);
            const sample = opts.files === 'all' ? present : [...present].sort(() => Math.random() - 0.5).slice(0, opts.files ?? 20);
            for (const f of sample) {
                try {
                    await opened.readFile(f);
                    result.filesChecked++;
                } catch (e) {
                    result.problems.push(problemText(e));
                }
            }
        } catch (e) {
            result.problems.push(problemText(e));
        }
        result.ok = result.problems.length === 0;
        if (result.ok) await db().updateTable('backup_snapshots').set({ verified_at: new Date() }).where('id', '=', latest.id).execute();
    }
    return out;
}
