/**
 * Scenario 7 (decisions/0331): the owner builds a clinic form with a yes/no question and a signature, opens it from a
 * new patient's record to fill at the desk, the patient answers and signs on the screen, and the record shows it filled.
 */
import { expect } from 'playwright/test';
import { openHome, openTab, registerPatient } from '../flows/patients';
import { test } from '../support/fixtures';
import { button, choice, dialog, field } from '../support/ui';

test('۷ فرم مطب: ساخت، پر کردن و امضا روی تبلت مطب', async ({ doctor }, testInfo) => {
    const stamp = Date.now() % 100_000_000;
    const title = `رضایت‌نامهٔ بلیچینگ ${stamp % 1000}`;
    await doctor.goto('/settings/forms');
    await button(doctor, 'فرم تازه').click();
    const d = dialog(doctor);
    await field(d, 'نام فرم').fill(title);
    await field(d, 'پرسش ۱').fill('آیا حساسیت دندان دارید؟');
    await field(d, 'نوع').selectOption('yes_no');
    await button(d, 'پرسش تازه').click();
    await field(d, 'پرسش ۲').fill('امضای بیمار');
    await d.locator('select').nth(1).selectOption('signature');
    await d.getByRole('switch').nth(1).click();
    await button(d, 'ذخیره').click();
    await expect(d).toBeHidden();
    await expect(doctor.getByText(title)).toBeVisible();

    const patient = { firstName: 'ترانه', lastName: `فرمی ${stamp % 1000}`, mobile: `0936${String(stamp).padStart(7, '0').slice(-7)}` };
    await openHome(doctor);
    await registerPatient(doctor, patient);
    await openTab(doctor, 'مدارک');
    await button(doctor, 'فرم تازه').click();
    const pick = dialog(doctor);
    await field(pick, 'فرم').selectOption({ label: title });
    await button(pick, 'پر کردن در مطب (تبلت)').click();
    await expect(doctor).toHaveURL(/\/forms\/\d+$/);

    await button(doctor, 'ثبت فرم').click();
    await expect(doctor.getByText('امضا کنید.')).toBeVisible();
    await choice(doctor, 'خیر').click();
    const pad = doctor.getByRole('img', { name: 'امضای بیمار' });
    const box = (await pad.boundingBox())!;
    await doctor.mouse.move(box.x + 40, box.y + 80);
    await doctor.mouse.down();
    await doctor.mouse.move(box.x + 120, box.y + 50, { steps: 8 });
    await doctor.mouse.move(box.x + 200, box.y + 100, { steps: 8 });
    await doctor.mouse.up();
    await button(doctor, 'ثبت فرم').click();
    await expect(doctor.getByText('فرم ثبت شد.')).toBeVisible();
    await expect(doctor.getByAltText('امضا: امضای بیمار')).toBeVisible();
    await doctor.screenshot({ path: testInfo.outputPath('clinic-form-filled.png'), fullPage: true });
});

test('۷ج یادداشت با قلم روی نمودار دندان‌ها', async ({ doctor }, testInfo) => {
    const stamp = Date.now() % 100_000_000;
    const patient = { firstName: 'کیان', lastName: `قلمی ${stamp % 1000}`, mobile: `0937${String(stamp).padStart(7, '0').slice(-7)}` };
    await openHome(doctor);
    await registerPatient(doctor, patient);
    await openTab(doctor, 'مدارک');
    await button(doctor, 'یادداشت تازه').click();
    const d = dialog(doctor);
    await field(d, 'عنوان (اختیاری)').fill('علامت‌گذاری پوسیدگی‌ها');
    await choice(d, 'نمودار دندان‌ها').click();
    const page = d.getByRole('img', { name: 'صفحهٔ یادداشت' });
    const box = (await page.boundingBox())!;
    await doctor.mouse.move(box.x + 40, box.y + 40);
    await doctor.mouse.down();
    await doctor.mouse.move(box.x + 120, box.y + 70, { steps: 8 });
    await doctor.mouse.up();
    await doctor.screenshot({ path: testInfo.outputPath('pen-note.png'), fullPage: true });
    await button(d, 'ذخیره در مدارک').click();
    await expect(d).toBeHidden();
    await expect(doctor.getByText('علامت‌گذاری پوسیدگی‌ها').first()).toBeVisible();
});

test('۷د نسخهٔ دارو از داروهای مطب روی سربرگ', async ({ doctor }, testInfo) => {
    const stamp = Date.now() % 100_000_000;
    await doctor.goto('/settings/drugs');
    await button(doctor, 'افزودن داروهای رایج').click();
    await expect(doctor.getByText('کپسول آموکسی‌سیلین ۵۰۰').first()).toBeVisible();

    const patient = { firstName: 'رها', lastName: `نسخه‌ای ${stamp % 1000}`, mobile: `0938${String(stamp).padStart(7, '0').slice(-7)}` };
    await openHome(doctor);
    await registerPatient(doctor, patient);
    await openTab(doctor, 'مدارک');
    await button(doctor, 'نسخهٔ تازه').click();
    const d = dialog(doctor);
    await field(d, 'داروی ۱').fill('کپسول آموکسی‌سیلین ۵۰۰');
    await expect(field(d, 'دوز و دستور مصرف')).toHaveValue('هر ۸ ساعت یک عدد');
    await field(d, 'مقدار').fill('۱۵ عدد');
    const printed = doctor.context().waitForEvent('page');
    await button(d, 'صدور و چاپ').click();
    const page = await printed;
    await expect(page.getByText('کپسول آموکسی‌سیلین ۵۰۰')).toBeVisible();
    await expect(page.getByText('(۱۵ عدد)')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('prescription.png'), fullPage: true });
    await expect(d).toBeHidden();
    await expect(doctor.getByText('نسخهٔ دارو').first()).toBeVisible();
});
