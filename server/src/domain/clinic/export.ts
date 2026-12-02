/**
 * The clinic's full data export (roadmap phase 2.5, decisions/0015), which is also «دانلود بکاپ» on the backup page
 * (decisions/0342): everything the clinic has here, in one ZIP the owner can keep or take to other software. The
 * clinic owns its data; it can leave at any time with all of it.
 *
 * What is in it: the portable layout of domain/backup/layout.ts (docs/backup-format.md): manifest.json, every table
 * of the clinic as data/<table>.json and .csv, sql/clinic.sql, files.csv and every stored file under
 * files/<file number>/. Encrypted values and files are decrypted, because the export is for the clinic to read
 * without this app's APP_KEY (sql/clinic.sql alone keeps them as stored, for an exact restore into this app).
 *
 * A filtered download (decisions/0346) is the same layout narrowed by a SnapshotScope (domain/backup/filtered.ts),
 * marked `filtered` in its manifest.
 *
 * Never: include another clinic's rows, password hashes, sessions or sign-in codes. The ZIP is streamed, never
 * written to disk (files are read one at a time), and every export is audited (`clinic.exported`).
 */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { readStored, sniff } from '../files/files.js';
import { sha256Of } from '../backup/cipher.js';
import { dataEntries, layoutPathOf, manifestOf, snapshotName, type LayoutFile } from '../backup/layout.js';
import { FULL_SCOPE, readClinicData, type SnapshotScope } from '../backup/scope.js';

/** A compressed entry. */
function addDeflated(zip: Zip, name: string, bytes: Uint8Array): void {
    const f = new ZipDeflate(name, { level: 6 });
    zip.add(f);
    f.push(bytes, true);
}

/**
 * Stream the clinic's export to `write` (chunks of the ZIP) and resolve when it is complete; `scope` narrows it
 * (default everything). Side effect: audit `clinic.exported` with the kind, the counts and a filtered scope's
 * description (never the data).
 */
export async function exportClinic(clinicId: number, write: (chunk: Uint8Array) => void, scope: SnapshotScope = FULL_SCOPE): Promise<{ tables: number; files: number }> {
    let failed: Error | null = null;
    const zip = new Zip((err, chunk) => {
        if (err) failed = err;
        else write(chunk);
    });
    const createdAt = new Date();
    const data = await readClinicData(clinicId, scope);
    const files: LayoutFile[] = [];
    for (const ref of data.files) {
        try {
            const body = await readStored(ref.path);
            const layoutPath = layoutPathOf(ref, ref.mime ?? sniff(body, true)?.mime ?? null);
            // Pictures, PDFs and scans are compressed already: stored as they are.
            const f = new ZipPassThrough(layoutPath);
            zip.add(f);
            f.push(body, true);
            files.push({ ...ref, layoutPath, sha256: sha256Of(body), size: body.length, object: '', missing: '' });
        } catch (err) {
            // One unreadable file must not lose the whole export; files.csv says which.
            logger.warn({ err, source: ref.source, row: ref.rowId }, 'export: file not readable');
            files.push({ ...ref, layoutPath: '', sha256: '', size: 0, object: '', missing: 'not readable' });
        }
    }
    const { entries, tables } = dataEntries({ ...data, files });
    for (const e of entries) addDeflated(zip, e.name, e.bytes);
    const manifest = manifestOf({ snapshot: snapshotName(createdAt), createdAt, kind: scope.kind, filters: scope.filters, clinic: data.clinic, tables, entries, files, encryption: null });
    addDeflated(zip, 'manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    zip.end();
    if (failed) throw failed;
    const fileCount = files.filter((f) => !f.missing).length;
    await audit('clinic.exported', { type: 'clinic', id: clinicId }, { kind: scope.kind, tables: data.tables.length, files: fileCount, ...(scope.kind === 'filtered' ? { choice: (scope.filters as { description?: string[] } | null)?.description ?? [] } : {}) });
    return { tables: data.tables.length, files: fileCount };
}
