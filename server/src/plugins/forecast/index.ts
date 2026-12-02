/**
 * «پیش‌بینی‌ها» as a plugin (decisions/0115, moved by decisions/0354): the first of the app's own screens built on the
 * plugin interface, so the interface is proven by a real screen and a new developer has a working example.
 *
 * Rules it guarantees: the same addresses, names, permissions and page as before the move: the manager reads with
 * `reports.view`, applies a length with `settings.manage`, both only in the full clinic.
 * Never: reach into another plugin; the app's own modules it reads (inventory, audit) are imported as any module would.
 */
import { needsModule, permission } from '../../http/router.js';
import { PLUGIN_API, type ClinicPlugin } from '../api.js';
import * as forecast from './controller.js';

/** «پیش‌بینی‌ها»: its two routes and its entry in «گزارش‌ها». No tables, menu item or worker step of its own. */
export const forecastPlugin: ClinicPlugin = {
    pluginApi: PLUGIN_API,
    key: 'forecast',
    label: 'پیش‌بینی‌ها',
    routes(r) {
        r.get('/forecast', 'forecast', needsModule('clinic'), permission('reports.view'), forecast.index);
        r.put('/forecast/lengths/:type', 'forecast.length', needsModule('clinic'), permission('settings.manage'), forecast.apply);
    },
    reports: [{ key: 'forecast', audience: 'manager', title: 'پیش‌بینی‌ها', description: 'درمان‌هایی که تمام می‌شوند و درآمد پیش رو.', route: 'forecast', needs: ['reports.view'] }],
};
