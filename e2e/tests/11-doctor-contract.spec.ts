/**
 * Scenario 11 (decisions/0339): the owner writes a doctor's contract (fixed pay, the guaranteed minimum switched on, the
 * clinic withholding tax), records an advance, settles the doctor's first period, opens the statement and records the
 * payment. The arithmetic and the export are covered by server/test/doctorContracts.test.ts and doctorTerms.test.ts.
 */
import { expect, type Locator } from 'playwright/test';
import { test } from '../support/fixtures';
import { MANAGER } from '../support/people';
import { button, dialog, field } from '../support/ui';

/** The first day of last month in the clinic's calendar, as the date picker's selects take it. */
function lastMonthStart(): { jy: number; jm: number } {
    const parts = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { year: 'numeric', month: 'numeric', timeZone: 'Asia/Tehran' }).formatToParts(new Date());
    const of = (type: string) => Number(parts.find((p) => p.type === type)!.value);
    const [jy, jm] = [of('year'), of('month')];
    return jm === 1 ? { jy: jy - 1, jm: 12 } : { jy, jm: jm - 1 };
}

/** Pick the first day of last month in the date picker under this label. */
async function pickLastMonthStart(scope: Locator, label: string) {
    const box = scope.locator('label').filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).locator('xpath=../..');
    const { jy, jm } = lastMonthStart();
    await box.getByLabel('سال').selectOption(String(jy));
    await box.getByLabel('ماه').selectOption(String(jm));
    await box.getByLabel('روز').selectOption('1');
}

test('۱۱ قرارداد پزشک: حداقل تضمینی، مالیات، علی‌الحساب، تسویه و پرداخت', async ({ doctor }, testInfo) => {
    await doctor.goto('/earnings');
    await expect(doctor.getByRole('heading', { name: 'کارکرد پزشکان' })).toBeVisible();
    const row = doctor.locator('li').filter({ hasText: MANAGER.name }).filter({ has: doctor.getByRole('button', { name: 'تسویه' }) }).first();

    await button(row, 'قرارداد').click();
    let d = dialog(doctor);
    await pickLastMonthStart(d, 'آغاز');
    await field(d, 'مبلغ ثابت ماهانه، جدا از سهم (صفر: ندارد)').fill('30000000');
    await d.getByText('حداقل تضمینی: اگر سهم و مبلغ ثابت کمتر شد، تا این مبلغ پرداخت شود').click();
    await field(d, 'حداقل تضمینی ماهانه').fill('50000000');
    await field(d, 'مالیات سهم پزشک').selectOption({ label: 'مطب کم می‌کند' });
    await field(d, 'درصدی که مطب کم می‌کند').fill('10');
    await button(d, 'ذخیره').click();
    await expect(button(d, 'قرارداد تازه')).toBeVisible();
    await doctor.keyboard.press('Escape');
    await expect(row.getByText(/مالیات: مطب کم می‌کند/)).toBeVisible();

    await button(row, 'علی‌الحساب و کسورات').click();
    d = dialog(doctor);
    await field(d, 'مبلغ').fill('1000000');
    await button(d, 'ثبت').click();
    await expect(d.getByText(/^علی‌الحساب ·/)).toBeVisible();
    await doctor.keyboard.press('Escape');

    await button(row, 'تسویه').click();
    d = dialog(doctor);
    await pickLastMonthStart(d, 'آغاز نخستین دوره');
    await button(d, 'ثبت تسویه').click();
    await expect(d).toBeHidden();

    await doctor.getByRole('link', { name: 'صورت‌حساب' }).first().click();
    await expect(doctor.getByRole('heading', { name: /صورت‌حساب تسویهٔ/ })).toBeVisible();
    await expect(doctor.getByText('مبلغ ثابت قرارداد')).toBeVisible();
    await expect(doctor.getByText('مالیات کسرشده')).toBeVisible();
    await expect(doctor.getByText(/^علی‌الحساب/).first()).toBeVisible();
    await button(doctor, 'ثبت پرداخت').click();
    await expect(doctor.getByText('پرداخت‌شده').first()).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('statement.png'), fullPage: true });
});
