/**
 * A consultation: «مشاوره», the file's one way into it (decisions/0299; NewConsultationModal.tsx), lands on the
 * consultation's page in «متقاضیان» (Leads/Show.tsx), where «نوبت مشاوره» books the visit and «پروندهٔ بیمار» goes
 * back to the file. The free «نوبت» no longer offers the consultation visit, nor «شروع درمان» the consultation.
 */
import { expect, type Page } from 'playwright/test';
import { button, choice, dialog, tick } from '../support/ui';

/** «مشاوره»: the treatment asked about and where the patient came from. Ends on the consultation's page. */
export async function openConsultation(page: Page, about: { treatment: string; source: string }): Promise<void> {
    // On a phone the header may keep «مشاوره» under «بیشتر» (owner 2026-11-15).
    const more = page.locator('button[aria-haspopup="menu"]', { hasText: 'بیشتر' });
    if (!(await button(page, 'مشاوره').isVisible()) && (await more.isVisible())) {
        await more.click();
        await page.getByRole('menuitem', { name: 'مشاوره' }).click();
    } else await button(page, 'مشاوره').click();
    const d = dialog(page);
    await tick(d, about.treatment).click();
    await choice(d, about.source).click();
    await button(d, 'باز کردن مشاوره').click();
    await expect(page).toHaveURL(/\/leads\/\d+$/);
}

/** «پروندهٔ بیمار» on the consultation's page. */
export async function backToFile(page: Page): Promise<void> {
    await page.getByRole('link', { name: 'پروندهٔ بیمار' }).click();
    await expect(page).toHaveURL(/\/patients\/\d+/);
}
