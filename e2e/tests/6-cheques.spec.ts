/**
 * Scenario 6 (decisions/0327): the owner takes a patient's payment by cheque in «ثبت دریافت», finds it in «چک‌ها»
 * among the open cheques and records that it cleared; it then moves to the closed ones.
 */
import { expect } from 'playwright/test';
import { openHome, openTab, registerPatient } from '../flows/patients';
import { test } from '../support/fixtures';
import { button, choice, dialog, field } from '../support/ui';

test('۶ دریافت چک از بیمار و ثبت وصول آن', async ({ doctor }, testInfo) => {
    const stamp = Date.now() % 100_000_000;
    const patient = { firstName: 'نسرین', lastName: `چک‌دار ${stamp % 1000}`, mobile: `0935${String(stamp).padStart(7, '0').slice(-7)}` };
    const sayad = `12345678${String(stamp).padStart(8, '0').slice(-8)}`;
    await openHome(doctor);
    await registerPatient(doctor, patient);
    await openTab(doctor, 'مالی');
    await button(doctor, 'ثبت دریافت').click();
    const d = dialog(doctor);
    await choice(d, 'چک').click();
    await d.locator('label').filter({ hasText: /^\s*مبلغ/ }).locator('xpath=../..').locator('input').first().fill('500000');
    await field(d, 'شمارهٔ صیادی (۱۶ رقم)').fill(sayad);
    await field(d, 'بانک').fill('ملت');
    await field(d, 'صاحب حساب (اختیاری)').fill('نسرین چک‌دار');
    await button(d, 'ثبت دریافت').click();
    await expect(d).toBeHidden();

    await doctor.goto('/cheques');
    const row = doctor.locator('li').filter({ hasText: 'نسرین' }).filter({ hasText: 'ملت' }).first();
    await expect(row).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('cheques-open.png'), fullPage: true });
    await button(row, 'وصول شد').click();
    await button(doctor, 'ثبت وصول').click();
    await expect(doctor.getByText('وصول چک ثبت شد')).toBeVisible();
    await doctor.goto('/cheques?group=closed');
    await expect(doctor.getByText(patient.lastName).first()).toBeVisible();
});

test('۶ب دسته‌چک تازه و صدور چک در وجه دیگری', async ({ doctor }, testInfo) => {
    const stamp = String(Date.now() % 1_000_000);
    await doctor.goto('/cheques');
    await button(doctor, 'حساب بانکی').click();
    const a = dialog(doctor);
    await field(a, 'نام حساب').fill(`حساب جاری ${stamp}`);
    await field(a, 'بانک').fill('ملت');
    await button(a, 'ذخیره').click();
    await expect(a).toBeHidden();

    await doctor.getByRole('link', { name: 'چک‌های پرداختی' }).first().click();
    await expect(doctor).toHaveURL(/\/cheques\/issued/);
    await button(doctor, 'دسته‌چک تازه').click();
    const b = dialog(doctor);
    await choice(b, `حساب جاری ${stamp}`).click();
    await field(b, 'شمارهٔ نخستین برگ').fill(`${stamp}00`);
    await button(b, 'ذخیره').click();
    await expect(b).toBeHidden();

    await button(doctor, 'صدور چک').click();
    const d = dialog(doctor);
    // The newest book is offered first, with its next free leaf.
    await expect(d.getByRole('combobox').first()).toContainText(`حساب جاری ${stamp}`);
    await d.locator('label').filter({ hasText: /^\s*مبلغ/ }).locator('xpath=../..').locator('input').first().fill('300000');
    await choice(d, 'دیگری').click();
    await field(d, 'نام گیرنده').fill(`صاحب‌خانه ${stamp}`);
    await button(d, 'صدور').click();
    await expect(d).toBeHidden();
    const row = doctor.locator('li').filter({ hasText: `صاحب‌خانه ${stamp}` }).first();
    await expect(row).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('issued.png'), fullPage: true });
    await button(row, 'پاس شد').click();
    await button(dialog(doctor), 'پاس شد').click();
    await expect(doctor.getByText('پاس شدن چک ثبت شد')).toBeVisible();
});
