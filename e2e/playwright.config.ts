/**
 * Browser end-to-end scenarios (decisions/0294): the real server (serve.mts) on a fresh `ortho_clinic_e2e`
 * database and a random high port, driven through Chromium at phone size and, where the desk works, at desktop
 * size. The scenarios share one clinic, so they run one after the other.
 * PLAYWRIGHT_CHROMIUM picks a browser; /opt/pw-browsers/chromium (this container's) is used when it exists.
 * Never: run against another database or a production server.
 */
import fs from 'node:fs';
import { defineConfig } from 'playwright/test';

// Chosen once in the runner's process; the workers inherit it, so they reach the same server.
process.env.E2E_PORT ||= String(41000 + Math.floor(Math.random() * 8000));
const port = Number(process.env.E2E_PORT);
const baseURL = `http://127.0.0.1:${port}`;
const chromium = process.env.PLAYWRIGHT_CHROMIUM ?? (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);

export default defineConfig({
    testDir: './tests',
    fullyParallel: false,
    workers: 1,
    retries: 0,
    timeout: 240_000,
    expect: { timeout: 15_000 },
    reporter: [['list']],
    outputDir: '.out/results',
    globalTeardown: './support/baseline.ts',
    use: {
        baseURL,
        locale: 'fa-IR',
        timezoneId: 'Asia/Tehran',
        trace: 'off',
        screenshot: 'only-on-failure',
        actionTimeout: 15_000,
        launchOptions: chromium ? { executablePath: chromium } : {},
    },
    projects: [
        { name: 'phone', use: { viewport: { width: 390, height: 844 } } },
        // The desk works at a desktop: the scenarios with the most desk work run there too.
        { name: 'desktop', use: { viewport: { width: 1366, height: 900 } }, grep: /@desk/ },
    ],
    webServer: {
        command: 'node --import tsx ../e2e/serve.mts',
        cwd: '../server',
        url: `${baseURL}/up`,
        timeout: 120_000,
        reuseExistingServer: false,
        env: { E2E_PORT: String(port) },
        stdout: 'ignore',
        stderr: 'pipe',
    },
});
