/**
 * Scenario 9 (decisions/0336): the owner switches «حضور و غیاب» on with the app as the source and the address in use,
 * clocks in on «حضور من», and finds the clock-in in the manager's month. The ZKTeco device and Finto are covered by
 * server/test/attendance.test.ts with fakes of each.
 */
import { expect } from 'playwright/test';
import { test } from '../support/fixtures';
import { button, choice } from '../support/ui';

test('۹ حضور و غیاب: روشن کردن، ثبت ورود و گزارش ماه', async ({ doctor }, testInfo) => {
    await doctor.goto('/settings/attendance');
    const on = doctor.getByRole('switch').first();
    if ((await on.getAttribute('aria-checked')) !== 'true') await doctor.getByText('حضور و غیاب روشن است').click();
    await choice(doctor, 'از خود برنامه').click();
    await button(doctor, /^نشانی فعلی من/).click();
    await button(doctor, 'ذخیرهٔ تنظیمات').click();
    await expect(doctor.getByText('تنظیمات حضور و غیاب ذخیره شد.')).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('attendance-settings.png'), fullPage: true });

    await doctor.goto('/attendance/mine');
    const clock = button(doctor, /^ثبت (ورود|خروج)$/);
    await clock.click();
    await expect(doctor.getByText(/^ثبت شد:/)).toBeVisible();
    await expect(doctor.getByText(/^امروز: /)).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('attendance-mine.png'), fullPage: true });

    await doctor.goto('/attendance');
    await expect(doctor.getByRole('heading', { name: 'حضور و غیاب' })).toBeVisible();
    // One person's days open at a time: open each until the app's clock-in shows (whose row it is depends on the names).
    const rows = doctor.locator('button[aria-expanded]').filter({ hasText: 'کارکرد' });
    const punch = doctor.locator('button[title^="برنامه"]').first();
    for (let i = 0; i < (await rows.count()) && !(await punch.isVisible()); i++) await rows.nth(i).click();
    await expect(punch).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('attendance-month.png'), fullPage: true });
});
