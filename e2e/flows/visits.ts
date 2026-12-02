/**
 * The day at the clinic as it works today: «امروز» (Today.tsx) where the desk checks a patient in and the doctor
 * opens the session, and the session page (Sessions/Show.tsx) where the doctor records the session's actions and
 * signs with the stage's outcome. Phase 2 («جلسه‌های درمان») reshapes the session: update these steps.
 */
import { expect, type Page } from 'playwright/test';
import { button, choice } from '../support/ui';

/** The patient's rows on «امروز» (one per visit today). */
const rowOf = (page: Page, patientName: string) => page.getByRole('listitem').filter({ has: page.getByRole('link', { name: patientName, exact: true }) });

/** The menu's «امروز». */
export async function openToday(page: Page): Promise<void> {
    await page.getByRole('link', { name: 'امروز', exact: true }).filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/today$/);
}

/**
 * «پذیرش شد» on the patient's row under «در راه»: the patient is in the clinic. Since decisions/0299 one tap checks
 * in every visit of the patient today; this taps while any is still waiting and returns how many taps it took.
 */
export async function checkIn(page: Page, patientName: string): Promise<number> {
    const waiting = rowOf(page, patientName).getByRole('button', { name: 'پذیرش شد' }).filter({ visible: true });
    let taps = 0;
    while ((await waiting.count()) > 0) {
        const before = await waiting.count();
        await waiting.first().click();
        await expect.poll(() => waiting.count()).toBeLessThan(before);
        taps++;
    }
    await expect(button(rowOf(page, patientName), 'خروج بیمار')).toBeVisible();
    return taps;
}

/**
 * The session button on the checked-in patient's row: «جلسهٔ <treatment>» when the patient has treatments (one
 * button per treatment, whichever visit brought them), or «جلسه» for a visit without one. Opens the session page.
 */
export async function openSession(page: Page, patientName: string, treatment?: string): Promise<void> {
    const name = treatment ? `جلسهٔ ${treatment}` : /^جلسه/;
    await button(rowOf(page, patientName), name).click();
    await expect(page).toHaveURL(/\/sessions\/\d+$/);
}

/**
 * One action of the session: its card in «کار درمانی تازه», the teeth on the arch (a tooth the treatment
 * already names may come ticked), the card's required choices by group («مرحله» → «باز کردن و پاک‌سازی»),
 * «ثبت …». Returns how many teeth the doctor had to tick again.
 */
export async function recordAction(page: Page, action: string, teeth: number[], choices: Record<string, string> = {}): Promise<number> {
    await page.getByRole('radiogroup', { name: 'کار درمانی تازه' }).getByRole('radio', { name: action, exact: true }).click();
    const card = page.getByRole('region', { name: action });
    let ticked = 0;
    for (const t of teeth) {
        const tooth = card.getByRole('checkbox', { name: `دندان ${t}`, exact: true });
        if ((await tooth.getAttribute('aria-checked')) === 'true') continue;
        await tooth.click();
        ticked++;
    }
    for (const [group, option] of Object.entries(choices)) await card.getByRole('radiogroup', { name: group }).getByRole('radio', { name: option, exact: true }).click();
    await button(page, `ثبت ${action}`).click();
    await expect(page.getByText(new RegExp(`^${action.replace(/[()]/g, '\\$&')}:`)).first()).toBeVisible();
    return ticked;
}

/** «معاینه و بهداشت» with the hygiene the doctor saw («خوب», «متوسط», «ضعیف»), «ثبت معاینه و بهداشت». */
export async function recordExam(page: Page, hygiene: string): Promise<void> {
    const action = 'معاینه و بهداشت';
    await page.getByRole('radiogroup', { name: 'کار درمانی تازه' }).getByRole('radio', { name: action, exact: true }).click();
    await page.getByRole('region', { name: action }).getByRole('radio', { name: hygiene, exact: true }).first().click();
    await button(page, `ثبت ${action}`).click();
    await expect(page.getByText(/^معاینه:/).first()).toBeVisible();
}

/** «تأیید و بستن جلسه»: the stage's outcome (when it has several) and «امضا». */
export async function signSession(page: Page, outcome?: string): Promise<void> {
    if (outcome) await choice(page, outcome).click();
    await button(page, 'امضا').click();
    await expect(page.getByText('امضاشده').first()).toBeVisible();
}
