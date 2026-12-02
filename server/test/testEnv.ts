/**
 * The test run's environment and database names, in one place for the per-file setup (setup.ts) and the run's
 * global setup (globalSetup.ts).
 *
 * Rules it guarantees (decisions/0310, owner's go 2026-11-10):
 * - every vitest worker gets its own database, `<prefix>_w<VITEST_POOL_ID>`, so test files run in parallel without
 *   seeing each other's rows; `TEST_DB_DATABASE` is the prefix, so two worktrees or agents that pick different
 *   prefixes never share a database;
 * - every worker process gets its own storage folder, and the agent's update folders beside it, so parallel files
 *   never read each other's files.
 *
 * It must never import application code: it runs before the app's config is read, and the config reads the
 * environment once, at import.
 */

/** The database names start with this; `TEST_DB_DATABASE` picks another per worktree or agent. */
export function testDatabasePrefix(): string {
    return process.env.TEST_DB_DATABASE ?? 'ortho_clinic_test';
}

/** The migrated, never-used database every worker's database is copied and reset from. */
export function templateDatabaseName(): string {
    return `${testDatabasePrefix()}_tpl`;
}

/**
 * This worker's own database. VITEST_POOL_ID is unique among the workers running at one time (1 to the worker
 * count), so two files that run at once never share it; outside vitest's pool (a script) it is worker 1.
 */
export function workerDatabaseName(): string {
    return `${testDatabasePrefix()}_w${process.env.VITEST_POOL_ID ?? '1'}`;
}

/** The test user, the same for every database of the run (it has ALL on `ortho_clinic%`). */
export function testDatabaseCredentials(): { user: string; password: string } {
    return { user: process.env.DB_USERNAME ?? 'clinic', password: process.env.DB_PASSWORD ?? 'clinic' };
}

/** Point the app at this worker's database and the test drivers; called before a test file imports anything. */
export function applyTestEnv(): void {
    process.env.NODE_ENV = 'test';
    process.env.DB_DATABASE = workerDatabaseName();
    process.env.DB_USERNAME ??= 'clinic';
    process.env.DB_PASSWORD ??= 'clinic';
    process.env.APP_URL = 'http://localhost';
    process.env.APP_KEY ??= Buffer.alloc(32, 7).toString('base64');
    process.env.RUN_WORKER = 'false';
    process.env.SMS_DRIVER = 'log';
    process.env.LOG_LEVEL ??= 'silent';
    process.env.PAYMENT_DRIVER = 'fake';
    process.env.LAB_SECRET ??= 'test-lab-secret';
    process.env.LAB_DRIVER ??= 'fake';
    // Never GitHub from a test: the public-update check (decisions/0376) is driven with a fake fetcher instead.
    process.env.PUBLIC_UPDATES_URL = 'off';
    // Never the real Ortho Core either: with no URL the app falls back to core.ortho.ir, whose answer depends on where
    // the suite runs (a refusal on a CI runner, no connection behind a proxy). A closed local port answers the same
    // everywhere; a test that needs Core starts its own fake and points config.core at it.
    process.env.ORTHO_CORE_URL ??= 'http://127.0.0.1:9';
    // The agent's update folders default to siblings of STORAGE_DIR (config.ts), so the storage folder gets a parent
    // of its own per process: files running at once would otherwise share /tmp/updates and /tmp/update-status.
    process.env.STORAGE_DIR ??= `/tmp/ortho-clinic-test-${process.pid}/storage`;
}
