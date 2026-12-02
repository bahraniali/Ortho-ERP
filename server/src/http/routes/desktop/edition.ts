/**
 * The edition stream's staff pages inside the `/settings` group (decisions/0358): «نسخهٔ ابری».
 */
import * as edition from '../../controllers/desktop/edition.js';
import { permission, type Routes } from '../../router.js';

/** Registers `settings.cloud` (GET /settings/cloud). */
export function registerEditionRoutes(s: Routes): void {
    s.get('/cloud', 'cloud', permission('settings.manage'), edition.show);
}
