/**
 * The medical history as it works today (MedicalHistory.tsx on the file's «خلاصه»): the desk fills it in a
 * dialog, one yes/no per item, and a doctor confirms it with «سابقه را بررسی کردم». Bonding and root canal
 * visits are not booked by the desk until a doctor has confirmed it (prerequisite `medical:reviewed_days`).
 * Phase 3 (conditions) may move or merge this: update these steps.
 */
import { expect, type Page } from 'playwright/test';
import { button, dialog } from '../support/ui';
import { openTab } from './patients';

/** «سابقه پزشکی» → «ثبت», «خیر» to every question, «ذخیره»: a healthy patient's answers. */
export async function fillHealthyHistory(page: Page): Promise<void> {
    await openTab(page, 'خلاصه');
    const card = page.locator('div').filter({ has: page.getByText('سابقه پزشکی', { exact: true }) }).filter({ has: page.getByRole('button', { name: /^(ثبت|ویرایش)$/ }) }).last();
    await button(card, 'ثبت').click();
    const d = dialog(page);
    const questions = d.getByRole('radiogroup');
    for (let i = 0; i < (await questions.count()); i++) await questions.nth(i).getByRole('radio', { name: 'خیر' }).click();
    await button(d, 'ذخیره').click();
    await expect(d).toBeHidden();
    await expect(page.getByText('در انتظار تأیید پزشک').first()).toBeVisible();
}

/** A doctor's «سابقه را بررسی کردم» on the file's «خلاصه». */
export async function confirmHistory(page: Page): Promise<void> {
    await openTab(page, 'خلاصه');
    await button(page, 'سابقه را بررسی کردم').click();
    await expect(page.getByText(/^تأیید /).first()).toBeVisible();
}
