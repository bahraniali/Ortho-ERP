/**
 * The treatment settings page as an owner sets up a treatment today (decisions/0301, 0316): «درمان جدید» on
 * «درمان‌ها» with only a name, the price typed on «قیمت و قرارداد» and saved by itself, «انتشار» from the bar at the
 * bottom.
 * Never: type a code or key; a step that needs one is the bug this flow exists to catch.
 */
import { expect, type Locator, type Page } from 'playwright/test';
import { button, dialog, field } from '../support/ui';

/** «تنظیمات» → «درمان‌ها» → «درمان جدید»: the name alone, «ساخت». Lands on the new treatment's page. */
export async function createTreatmentByName(page: Page, name: string): Promise<void> {
    await page.goto('/services');
    await button(page, 'درمان جدید').click();
    const d = dialog(page);
    await field(d, 'نام').fill(name);
    await button(d, 'ساخت').click();
    await expect(page.getByRole('heading', { name, exact: true }).first()).toBeVisible();
    await expect(page.getByText('منتشرنشده').first()).toBeVisible();
}

/** «قیمت پایه» on «قیمت و قرارداد» (a tab on a phone), then waits until the autosave says the draft is saved. */
export async function setBasePrice(page: Page, amount: string): Promise<void> {
    const tab = page.getByRole('tab', { name: /^قیمت و قرارداد/ });
    if (await tab.isVisible()) await tab.click();
    const price = page.locator('label').filter({ hasText: /^\s*قیمت پایه/ }).locator('xpath=../..').locator('input').first();
    await price.fill(amount);
    await expect(publishBar(page).getByText('پیش‌نویس ذخیره شده است.')).toBeVisible();
}

/** «انتشار» on the bar and its confirmation; the page then names version 1 and the bar goes away. */
export async function publishFromBar(page: Page): Promise<void> {
    await button(publishBar(page), 'انتشار').click();
    await button(dialog(page), 'انتشار').click();
    await expect(page.getByText(/^منتشر شد/).first()).toBeVisible();
    await expect(page.getByText('نسخهٔ ۱').first()).toBeVisible();
    await expect(publishBar(page)).toBeHidden();
}

/**
 * Every tab of the page with every folded section and every sheet of the side column opened: what a person may
 * type into. Returns the controls a person would have to fill in English (left-to-right inputs) and any field
 * labelled «کد» or «کلید».
 */
export async function englishInputsOnEveryTab(page: Page): Promise<string[]> {
    const found: string[] = [];
    const tabs = page.getByRole('tablist', { name: 'بخش‌های درمان' }).getByRole('tab');
    for (let i = 0; i < (await tabs.count()); i++) {
        const tab = tabs.nth(i);
        const name = ((await tab.textContent()) ?? '').trim();
        await tab.click();
        await openFolded(page);
        found.push(...(await typedInEnglish(page.locator('main'), name)));
        const sheets = page.locator('main aside button[aria-haspopup="dialog"]').filter({ visible: true });
        for (let j = 0; j < (await sheets.count()); j++) {
            const row = sheets.nth(j);
            const sheet = ((await row.locator('span').first().textContent()) ?? '').trim();
            await row.click();
            found.push(...(await typedInEnglish(dialog(page), `${name} › ${sheet}`)));
            await page.keyboard.press('Escape');
            await expect(dialog(page)).toBeHidden();
        }
    }
    return found;
}

/** The left-to-right inputs and «کد/کلید» fields visible in one place, named for the report. */
async function typedInEnglish(where: Locator, name: string): Promise<string[]> {
    const found: string[] = [];
    const ltr = where.locator('input.ltr:visible, textarea.ltr:visible');
    if (await ltr.count()) found.push(`${name}: ${await ltr.count()} ورودی انگلیسی`);
    const coded = where.locator('label').filter({ hasText: /^\s*(کد|کلید)\s*\*?\s*$/ });
    if (await coded.count()) found.push(`${name}: فیلد «کد/کلید»`);
    return found;
}

/** Opens each folded section on the current tab, one at a time (opening one may draw more below it). */
async function openFolded(page: Page): Promise<void> {
    for (let guard = 0; guard < 30; guard++) {
        const closed = page.locator('main section > button[aria-expanded="false"]').filter({ visible: true });
        if (!(await closed.count())) return;
        await closed.first().click();
    }
}

const publishBar = (page: Page): Locator => page.getByRole('region', { name: 'انتشار درمان' });
