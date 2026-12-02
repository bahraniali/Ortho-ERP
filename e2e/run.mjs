/**
 * `npm run e2e` (decisions/0294): build the client the server will serve (skip with E2E_SKIP_BUILD=1 when it is
 * fresh), then run the Playwright scenarios with tracing off. Extra arguments go to `playwright test`
 * (e.g. `npm run e2e -- --project phone -g ترمیم`).
 *
 * Playwright is not a dependency of this repository: the machine's copy is used (its `playwright` package,
 * found through NODE_PATH or a local install), and never downloads a browser here.
 * Never: install browsers or packages.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(import.meta.url);

function run(command, args, cwd) {
    const r = spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' } });
    if (r.status !== 0) process.exit(r.status ?? 1);
}

let cli;
try {
    cli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
} catch {
    console.error('Playwright is not installed here: `require("playwright")` must work (NODE_PATH or a local install).');
    process.exit(1);
}

if (process.env.E2E_SKIP_BUILD !== '1') run('npm', ['run', 'build', '-w', 'client'], root);
run(process.execPath, [cli, 'test', '--config', path.join(here, 'playwright.config.ts'), '--trace', 'off', ...process.argv.slice(2)], here);
