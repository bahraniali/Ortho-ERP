/**
 * Scenario 8 (decisions/0335): the owner switches «باشگاه بیماران» on, adds a reward, and a new patient's money tab
 * shows the club card with the starting level. Earning is the worker's (server/test/club.test.ts covers it).
 */
import { expect } from 'playwright/test';
import { openHome, openTab, registerPatient } from '../flows/patients';
import { test } from '../support/fixtures';
import { button, dialog, field } from '../support/ui';

test('۸ باشگاه بیماران: روشن کردن، جایزه و کارت پرونده', async ({ doctor }, testInfo) => {
    const stamp = Date.now() % 100_000_000;
    await doctor.goto('/settings/club');
    const on = doctor.getByRole('switch').first();
    if ((await on.getAttribute('aria-checked')) !== 'true') await doctor.getByText('باشگاه روشن است').click();
    await button(doctor, 'ذخیرهٔ تنظیمات').click();
    await expect(doctor.getByText('تنظیمات باشگاه ذخیره شد.')).toBeVisible();

    await button(doctor, 'جایزهٔ تازه').click();
    const d = dialog(doctor);
    await field(d, 'نام جایزه').fill(`جرم‌گیری رایگان ${stamp % 1000}`);
    await field(d, 'نوع').selectOption('service');
    await button(d, 'ذخیره').click();
    await expect(d).toBeHidden();
    await expect(doctor.getByText(`جرم‌گیری رایگان ${stamp % 1000}`)).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('club-settings.png'), fullPage: true });

    const patient = { firstName: 'نیلا', lastName: `باشگاهی ${stamp % 1000}`, mobile: `0937${String(stamp).padStart(7, '0').slice(-7)}` };
    await openHome(doctor);
    await registerPatient(doctor, patient);
    await openTab(doctor, 'مالی');
    await expect(doctor.getByText('باشگاه بیماران')).toBeVisible();
    await expect(doctor.getByText('سطح برنزی')).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('club-card.png'), fullPage: true });
});
