/**
 * The cloud-to-desktop stream's routes (decisions/0367): the move of a cloud clinic on the install page of a
 * fresh clinic server. Outside the `/settings` group: nobody is signed in before the clinic arrives.
 */
import * as move from '../../controllers/desktop/cloudToDesktop.js';
import { throttle, type Routes } from '../../router.js';

/** Registers `install.move`, `install.move.status` and `install.move.cancel`. */
export function registerCloudToDesktopRoutes(r: Routes): void {
    r.post('/install/move', 'install.move', throttle(10, 10), move.start);
    r.get('/install/move/status', 'install.move.status', move.status);
    r.post('/install/move/cancel', 'install.move.cancel', throttle(10, 10), move.cancel);
}
