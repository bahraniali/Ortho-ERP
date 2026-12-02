/**
 * activate-cloud's staff routes inside the `/settings` group (decisions/0366): the forms of «نسخهٔ ابری».
 */
import * as activateCloud from '../../controllers/desktop/activateCloud.js';
import { permission, throttle, type Routes } from '../../router.js';

/** Registers `settings.cloud.activate` and `settings.cloud.deactivate` (POST). */
export function registerActivateCloudRoutes(s: Routes): void {
    // A wrong code costs a try on the mirror (5 burn it): no point letting the form hammer it.
    s.post('/cloud/activate', 'cloud.activate', permission('settings.manage'), throttle(10, 10), activateCloud.activate);
    s.post('/cloud/deactivate', 'cloud.deactivate', permission('settings.manage'), activateCloud.deactivate);
}
