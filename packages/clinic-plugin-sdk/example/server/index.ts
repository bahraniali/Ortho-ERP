/**
 * The SDK's sample plugin, «یادداشت‌های نمونه» (decisions/0373): a page that lists a clinic's short notes, a form to
 * add one, a menu item, and a worker step that clears notes older than 90 days. It shows every part of a plugin and
 * uses nothing but the SDK and its host; it is not built into the app.
 *
 * Rules it guarantees: every query filters by the signed-in clinic; reading needs `reports.view`, adding needs
 * `settings.manage`; each new note is audited (`sample_notes.added`). Never: read or write another clinic's notes.
 */
import { fileURLToPath } from 'node:url';
import type { Request, Response } from 'express';
import { definePlugin, PLUGIN_API, type PluginHost } from '@ortho/clinic-plugin-sdk';

/** Notes older than this are cleared by the worker step: a sample keeps no history. */
export const KEEP_DAYS = 90;
const MAX_LENGTH = 500;

/** The page: the clinic's notes, newest first, and whether the viewer may add one. */
async function list(host: PluginHost, req: Request, res: Response): Promise<void> {
    const notes = await host
        .db()
        .selectFrom('sample_notes_items')
        .select(['id', 'text', 'created_at'])
        .where('clinic_id', '=', host.clinicOf(req))
        .orderBy('id', 'desc')
        .limit(100)
        .execute();
    await host.render(req, res, 'Notes', { notes, canAdd: host.can(req, 'settings.manage') });
}

/** Adds a note (body { text }). Throws a form error on `text` when it is empty or too long. Audited. */
async function add(host: PluginHost, req: Request, res: Response): Promise<void> {
    const text = String(host.input(req).text ?? '').trim();
    if (!text) host.invalid('text', 'متن یادداشت را بنویسید.');
    if (text.length > MAX_LENGTH) host.invalid('text', `یادداشت حداکثر ${MAX_LENGTH} نویسه است.`);
    const r = await host
        .db()
        .insertInto('sample_notes_items')
        .values({ clinic_id: host.clinicOf(req), text, created_by: host.userIdOf(req), created_at: new Date() })
        .executeTakeFirstOrThrow();
    await host.audit('added', { type: 'sample_note', id: Number(r.insertId) });
    host.flash(req, { success: 'یادداشت ثبت شد.' });
    host.back(req, res);
}

/** Clears every clinic's notes older than KEEP_DAYS. Returns how many were removed. */
async function clearOld(host: PluginHost, now: Date): Promise<number> {
    const before = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
    const r = await host.db().deleteFrom('sample_notes_items').where('created_at', '<', before).executeTakeFirst();
    return Number(r.numDeletedRows);
}

export default definePlugin({
    pluginApi: PLUGIN_API,
    key: 'sample_notes',
    label: 'یادداشت‌های نمونه',
    migrations: fileURLToPath(new URL('./migrations', import.meta.url)),
    setup: (host) => ({
        routes(r) {
            r.get('/sample-notes', 'sample_notes', host.guards.permission('reports.view'), (req, res) => list(host, req, res));
            r.post('/sample-notes', 'sample_notes.store', host.guards.permission('settings.manage'), host.guards.throttle(30, 1), (req, res) => add(host, req, res));
        },
        nav: [{ label: 'یادداشت‌های نمونه', route: 'sample_notes', match: 'sample_notes*', icon: 'clipboard', group: 'links', show: (req) => host.can(req, 'reports.view') }],
        worker: [{ name: 'clear_old', run: (now) => clearOld(host, now) }],
    }),
});
