import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        include: ['test/**/*.test.ts'],
        // Migrates the run's template database once (test/testDatabase.ts).
        globalSetup: ['test/globalSetup.ts'],
        setupFiles: ['test/setup.ts'],
        // Files run in parallel: each worker has its own database, `<TEST_DB_DATABASE>_w<pool id>`, reset per file
        // from the template (decisions/0310, owner's go 2026-11-10). Each file runs in its own process, so module
        // state (config, throttles, fakes) never crosses files.
        pool: 'forks',
        isolate: true,
        // One worker per core rather than vitest's cores - 1: a file spends much of its time waiting on MariaDB.
        // Measured on 4 cores: 4 workers 154 s, 6 workers 188 s (decisions/0310).
        maxWorkers: '100%',
        minWorkers: 1,
        testTimeout: 30000,
        hookTimeout: 60000,
    },
});
