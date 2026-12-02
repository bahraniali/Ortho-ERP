/**
 * Scenario 10 (decisions/0337): the owner writes a colleague's contract, gives an advance, computes the month's
 * payslips, makes one final and records its payment; the printed payslip shows the advance taken back. The
 * arithmetic and the export are covered by server/test/payroll*.test.ts.
 */
import { expect } from 'playwright/test';
import { test } from '../support/fixtures';
import { button, dialog, field } from '../support/ui';

test('۱۰ حقوق و دستمزد: قرارداد، مساعده، فیش و پرداخت', async ({ doctor }, testInfo) => {
    await doctor.goto('/payroll');
    await expect(doctor.getByRole('heading', { name: 'حقوق و دستمزد' })).toBeVisible();
    const row = doctor.locator('li').filter({ has: doctor.getByRole('button', { name: 'قرارداد' }) }).first();
    await button(row, 'قرارداد').click();
    let d = dialog(doctor);
    await field(d, 'حقوق پایهٔ ماه').fill('20000000');
    await button(d, 'ذخیره').click();
    await expect(d).toBeHidden();

    await button(row, 'مساعده و وام').click();
    d = dialog(doctor);
    await field(d, 'مبلغ').fill('1000000');
    await button(d, 'ثبت').click();
    await expect(d).toBeHidden();

    await button(doctor, 'محاسبهٔ فیش‌های این ماه').click();
    await expect(doctor.getByText(/فیش حساب شد/)).toBeVisible();
    await row.getByRole('link', { name: /خالص/ }).click();
    await expect(doctor.getByText('مساعده').first()).toBeVisible();
    await button(doctor, 'قطعی شود').click();
    await button(doctor, 'پرداخت ثبت شود').click();
    await expect(doctor.getByText('پرداخت‌شده').first()).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('payslip.png'), fullPage: true });
});
