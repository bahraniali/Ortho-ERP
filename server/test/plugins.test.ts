import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request } from 'express';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { migrate, migrationEntries } from '../src/db/migrator.js';
import { runPluginSteps } from '../src/domain/system/worker.js';
import { routeTable } from '../src/http/routeTable.js';
import { PLUGIN_API, type ClinicPlugin } from '../src/plugins/api.js';
import { pluginMenus } from '../src/plugins/menus.js';
import { installedPlugins, pluginProblems } from '../src/plugins/registry.js';
import { World } from './world.js';

/** The plugin interface (decisions/0354): what a plugin adds reaches the app without editing its central files. */
describe('plugins', () => {
    let w: World;
    let dir: string;
    const plugin = (over: Partial<ClinicPlugin> = {}): ClinicPlugin => ({ pluginApi: PLUGIN_API, key: 'sample', label: 'نمونه', ...over });

    beforeAll(async () => {
        w = await World.build();
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-migrations-'));
        fs.writeFileSync(path.join(dir, '0001_sample_notes.sql'), 'CREATE TABLE IF NOT EXISTS sample_notes (\n    id INT AUTO_INCREMENT PRIMARY KEY,\n    clinic_id INT NOT NULL\n);\n');
    });
    afterAll(async () => {
        await sql`DROP TABLE IF EXISTS sample_notes`.execute(db());
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('starts only with plugins it can trust: the right interface, a clean unique key, routes that exist', () => {
        expect(pluginProblems(installedPlugins(), new Set(Object.keys(routeTable())))).toEqual([]);
        const broken = [
            plugin({ pluginApi: PLUGIN_API + 1 }),
            plugin({ key: 'Bad-Key' }),
            plugin(),
            plugin({ key: 'lost', reports: [{ key: 'x', audience: 'manager', title: 'x', description: 'x', route: 'nowhere', needs: [] }] }),
        ];
        const problems = pluginProblems(broken, new Set(['forecast']));
        expect(problems).toHaveLength(4);
        expect(problems.join('\n')).toMatch(/interface 2.*speaks 1[\s\S]*lower-case[\s\S]*listed twice[\s\S]*route nowhere/);
    });

    it("runs a plugin's migrations after the app's, once, under the plugin's name", async () => {
        const sample = plugin({ migrations: dir });
        const names = migrationEntries([sample]).map((m) => m.name);
        expect(names.at(-1)).toBe('sample/0001_sample_notes');
        expect(names.indexOf('sample/0001_sample_notes')).toBe(names.length - 1);
        expect(await migrate(db(), () => {}, [sample])).toEqual(['sample/0001_sample_notes']);
        expect(await migrate(db(), () => {}, [sample])).toEqual([]);
        await db().insertInto('sample_notes' as never).values({ clinic_id: w.clinicId } as never).execute();
    });

    it("counts each plugin's worker step and keeps going past one that fails", async () => {
        const done = await runPluginSteps(new Date(), [
            plugin({ worker: [{ name: 'broken', run: async () => { throw new Error('boom'); } }, { name: 'idle', run: async () => 0 }] }),
            plugin({ key: 'busy', worker: [{ name: 'sent', run: async () => 3 }] }),
        ]);
        expect(done).toEqual({ 'busy.sent': 3 });
    });

    it('sends only the menu items and settings screens the plugin shows to this person', async () => {
        const req = { user: () => ({ can: (p: string) => p === 'reports.view' }) } as unknown as Request;
        const canView = (r: Request) => (r as unknown as { user(): { can(p: string): boolean } }).user().can('reports.view');
        const menus = await pluginMenus(req, [plugin({
            nav: [
                { label: 'دیده', route: 'forecast', match: 'forecast', icon: 'chart', group: 'money', show: canView },
                { label: 'پنهان', route: 'forecast', match: 'forecast', icon: 'chart', show: () => false },
            ],
            settings: [{ label: 'تنظیم', hint: 'راهنما', route: 'forecast', match: 'forecast', icon: 'settings', show: () => true }],
        })]);
        expect(menus.nav).toEqual([{ label: 'دیده', route: 'forecast', match: 'forecast', icon: 'chart', group: 'money' }]);
        expect(menus.settings).toEqual([{ label: 'تنظیم', hint: 'راهنما', route: 'forecast', match: 'forecast', icon: 'settings', keywords: [] }]);
    });

    it("opens a built-in plugin's page by its old address, its own guards and its page name", async () => {
        const page = await (await w.as(w.owner)).page('/forecast');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('plugins/forecast/Forecast');
        expect(page.body.props.plugins).toEqual({ nav: [], settings: [] });
        expect((await (await w.as(w.reception)).page('/forecast')).status).toBe(403);
    });
});
