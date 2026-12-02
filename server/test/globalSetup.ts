/**
 * Runs once per `vitest` run, in the main process, before any worker starts: migrates the run's template database
 * when the migrations changed (testDatabase.ts, decisions/0310).
 *
 * It must leave process.env as it found it: the workers inherit it, and the app's config loads server/.env into it
 * on import, which would hand every worker the developer's STORAGE_DIR instead of its own (testEnv.ts).
 */
import { applyTestEnv } from './testEnv.js';

/** Vitest's global setup hook. Side effect: may drop and rebuild `<prefix>_tpl`. */
export default async function setup(): Promise<void> {
    const before = { ...process.env };
    try {
        // The same environment a worker sees, so the template is built with the workers' user and settings.
        applyTestEnv();
        const { ensureTemplateDatabase } = await import('./testDatabase.js');
        await ensureTemplateDatabase();
    } finally {
        for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
        Object.assign(process.env, before);
    }
}
