/**
 * «خروجی اکسل» over HTTP (decisions/0341): GET /exports/:dataset with the list page's own query string
 * gives that list, filtered the same way, as an .xlsx download.
 *
 * Rules it guarantees: the route asks `data.export`; the dataset's own permission (domain/datasets) and its
 * list's module are checked here, before any row is read; the file is never cached.
 * Never: serve a dataset another way (no JSON of the rows), or read another clinic's rows.
 */
import type { Request, Response } from 'express';
import { datasetOf } from '../../domain/datasets/registry.js';
import { exportDataset } from '../../domain/datasets/export.js';
import { checkModule } from '../router.js';

/**
 * GET /exports/:dataset — the xlsx. Errors: 404 unknown dataset, 403 without its permission or module.
 * Side effect: audit `data.exported` (exportDataset).
 */
export async function download(req: Request, res: Response) {
    const dataset = datasetOf(String(req.params.dataset));
    if (dataset.module) await checkModule(req, dataset.module);
    const file = await exportDataset(req.user(), dataset.key, req.query as Record<string, unknown>);
    res.set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${file.asciiName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'Cache-Control': 'no-store',
        // The «درباره» sheet says so too; the header lets a script or test see it without opening the file.
        'X-Export-Rows': String(file.rows),
        'X-Export-Truncated': file.truncated ? '1' : '0',
    });
    res.end(Buffer.from(file.bytes));
}
