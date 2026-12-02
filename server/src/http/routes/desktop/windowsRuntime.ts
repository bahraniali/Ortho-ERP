/**
 * windows-runtime's staff pages inside the `/settings` group (docs/desktop/contract.md §2):
 * «سرور مطب», desktop edition only (decisions/0368).
 */
import * as server from '../../controllers/desktop/windowsRuntime.js';
import { permission, type Routes } from '../../router.js';

/** Registers `settings.server` (GET /settings/server). */
export function registerWindowsRuntimeRoutes(s: Routes): void {
    s.get('/server', 'server', permission('settings.manage'), server.desktopOnly, server.show);
}
