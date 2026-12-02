import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PluginAudience } from '@ortho/clinic-plugin-sdk';
import sampleNotes, { KEEP_DAYS } from '../../packages/clinic-plugin-sdk/example/server/index.js';
import { db } from '../src/db/index.js';
import { migrate } from '../src/db/migrator.js';
import { runPluginSteps } from '../src/domain/system/worker.js';
import type { Audience } from '../src/domain/reports/ready.js';
import { hostFor } from '../src/plugins/host.js';
import { installedPlugins, pluginProblems, resolvePlugin, usePluginsForTests } from '../src/plugins/registry.js';
import { World } from './world.js';

/** The SDK's audiences are the app's, both ways (a compile-time check). */
const sameAudiences: [PluginAudience extends Audience ? true : false, Audience extends PluginAudience ? true : false] = [true, true];

/** The plugin SDK (decisions/0373): a plugin written only against @ortho/clinic-plugin-sdk runs inside the app. */
describe('the plugin SDK and its sample plugin', () => {
    let w: World;

    beforeAll(async () => {
        usePluginsForTests([...installedPlugins(), sampleNotes]);
        w = await World.build();
        await migrate(db(), () => {}, installedPlugins());
    });
    afterAll(() => {
        usePluginsForTests();
    });

    it('speaks the same interface as the app and passes its start checks', () => {
        expect(sameAudiences).toEqual([true, true]);
        const resolved = resolvePlugin(sampleNotes);
        expect(Object.keys(resolved).sort()).toEqual(['key', 'label', 'migrations', 'nav', 'pluginApi', 'routes', 'worker']);
        expect(pluginProblems(installedPlugins(), new Set(['forecast', 'forecast.length', 'sample_notes', 'sample_notes.store']))).toEqual([]);
    });

    it('lists, adds with a form error for an empty note, audits, and keeps each clinic to its own notes', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/sample-notes', { text: '  ' })).body.errors).toHaveProperty('text');
        expect((await owner.post('/sample-notes', { text: 'کلید انبار پیش خانم احمدی است' })).status).toBe(303);
        const page = await owner.page('/sample-notes');
        expect(page.body.component).toBe('plugins/sample_notes/Notes');
        expect(page.body.props.notes.map((n: { text: string }) => n.text)).toEqual(['کلید انبار پیش خانم احمدی است']);
        expect(page.body.props.canAdd).toBe(true);
        expect(await db().selectFrom('audit_logs').select('action').where('action', '=', 'sample_notes.added').execute()).toHaveLength(1);
        const other = await w.as(w.otherOwner);
        expect((await other.page('/sample-notes')).body.props.notes).toEqual([]);
    });

    it('guards its routes with the app\'s permissions and shows its menu item only to those who may read', async () => {
        const reception = await w.as(w.reception);
        expect((await reception.get('/sample-notes')).status).toBe(403);
        expect((await reception.post('/sample-notes', { text: 'x' })).status).toBe(403);
        const owner = await w.as(w.owner);
        expect((await owner.page('/dashboard')).body.props.plugins.nav.map((i: { route: string }) => i.route)).toContain('sample_notes');
        expect((await reception.page('/dashboard')).body.props.plugins.nav.map((i: { route: string }) => i.route)).not.toContain('sample_notes');
    });

    it('clears old notes from the worker, and a guard naming an unknown permission stops the start', async () => {
        const old = new Date(Date.now() - (KEEP_DAYS + 1) * 86_400_000);
        await db().insertInto('sample_notes_items' as never).values({ clinic_id: w.clinicId, text: 'قدیمی', created_by: w.owner.id, created_at: old } as never).execute();
        expect(await runPluginSteps(new Date(), installedPlugins())).toEqual({ 'sample_notes.clear_old': 1 });
        expect(() => hostFor('x').guards.permission('no.such.permission')).toThrow(/unknown permission/);
        expect(() => hostFor('x').guards.needsModule('nothing')).toThrow(/unknown module/);
    });
});
