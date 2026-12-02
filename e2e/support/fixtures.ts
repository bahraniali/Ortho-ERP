/**
 * The specs' `test`: one signed-in page per person a scenario needs, each counted by the scenario's Metrics.
 * - `desk`: reception (patients, consultations, bookings, documents, check-in);
 * - `doctor`: the owner, doctor A (starts treatments, works sessions, signs);
 * - `doctorB`: the second doctor;
 * - `assistant`: a chairside assistant (decisions/0340).
 * People sign in once per run through the real sign-in page with their password; the session is kept in
 * e2e/.out/auth and reused by later scenarios (the harness empties it with the database).
 * Never: sign in any other way than the page a person uses.
 */
import fs from 'node:fs';
import path from 'node:path';
import { test as base, expect, type Browser, type BrowserContextOptions, type Page } from 'playwright/test';
import { OUT_DIR } from './harness';
import { Metrics } from './metrics';
import { ASSISTANT, DOCTOR_B, E2E_PASSWORD, MANAGER, RECEPTION, type StaffAccount } from './people';

/** A session file per account, made by the first scenario that needs it. */
async function signedInState(browser: Browser, options: BrowserContextOptions, account: StaffAccount): Promise<string> {
    const file = path.join(OUT_DIR, 'auth', `${account.key}.json`);
    if (fs.existsSync(file)) return file;
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByPlaceholder('09xxxxxxxxx').fill(account.mobile);
    await page.locator('input[autocomplete="current-password"]').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'ورود', exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await context.storageState({ path: file });
    await context.close();
    return file;
}

interface People {
    metrics: Metrics;
    desk: Page;
    doctor: Page;
    doctorB: Page;
    assistant: Page;
}

/** A signed-in page for one person, counted as that actor, closed with the test. */
function personFixture(account: StaffAccount, actor: string) {
    return async ({ browser, metrics, viewport, locale, timezoneId, baseURL }: { browser: Browser; metrics: Metrics; viewport: BrowserContextOptions['viewport']; locale?: string; timezoneId?: string; baseURL?: string }, use: (p: Page) => Promise<void>) => {
        const options: BrowserContextOptions = { viewport, locale, timezoneId, baseURL };
        const context = await browser.newContext({ ...options, storageState: await signedInState(browser, options, account) });
        const page = await context.newPage();
        await metrics.watch(page, actor);
        await use(page);
        await context.close();
    };
}

export const test = base.extend<People>({
    metrics: async ({}, use, testInfo) => {
        const metrics = new Metrics();
        await use(metrics);
        if (testInfo.status === 'passed') metrics.save(testInfo);
    },
    desk: personFixture(RECEPTION, 'desk'),
    doctor: personFixture(MANAGER, 'doctor A'),
    doctorB: personFixture(DOCTOR_B, 'doctor B'),
    assistant: personFixture(ASSISTANT, 'assistant'),
});

export { expect };
