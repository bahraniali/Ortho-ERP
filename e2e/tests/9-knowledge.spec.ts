/**
 * Scenario 9 (decisions/0340): the manager writes the clinic's «باید و نباید» card, doctor A writes their own book (a
 * card and an essential note with a training video's link), assigns the assistant before they have read anything, and
 * the assistant finds the reading in their books, confirms the card at once and the note on its own; the manager then
 * sees the assistant done. Runs at phone size; the pages are also captured at desktop size.
 */
import { expect } from 'playwright/test';
import { test } from '../support/fixtures';
import { ASSISTANT, MANAGER } from '../support/people';
import { button, dialog, field } from '../support/ui';

test('۹ دانشنامه: کارت باید و نباید، اختصاص دستیار و تأیید خواندن', async ({ doctor, assistant }, testInfo) => {
    const shot = async (page: typeof doctor, name: string) => {
        await page.screenshot({ path: testInfo.outputPath(`${name}-phone.png`), fullPage: true });
        await page.setViewportSize({ width: 1366, height: 900 });
        await page.screenshot({ path: testInfo.outputPath(`${name}-desktop.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
    };
    const addLine = async (side: 'باید' | 'نباید', text: string, why = '') => {
        await button(doctor, side).click();
        const d = dialog(doctor);
        await field(d, 'یک جملهٔ کوتاه').fill(text);
        if (why) await field(d, 'چرا (اختیاری)').fill(why);
        await button(d, 'ذخیره').click();
        await expect(d).toBeHidden();
        await expect(doctor.getByText(text)).toBeVisible();
    };

    await doctor.goto('/knowledge/clinic');
    await addLine('باید', 'کلاه و ماسک در اتاق درمان', 'کنترل عفونت');

    await doctor.goto('/knowledge');
    await doctor.getByRole('link', { name: new RegExp(MANAGER.name) }).click();
    await addLine('باید', 'پیش از صدا زدن پزشک، رادیوگرافی روی مانیتور باشد');
    await addLine('نباید', 'جلوی بیمار از هزینهٔ درمان حرف نزنید', 'گفت‌وگوی مالی با پذیرش است');
    await button(doctor, 'نکتهٔ تازه').click();
    const note = dialog(doctor);
    await field(note, 'عنوان').fill('بستن رابردم');
    await field(note, 'متن').fill('کلمپ شمارهٔ ۲ برای مولرها؛ پیش از بستن، نخ دندان به کلمپ ببندید.');
    await field(note, 'لینک ویدیو یا صفحه (اختیاری)').fill('https://www.aparat.com/v/rubberdam');
    await note.getByRole('switch').first().click();
    await button(note, 'ذخیره').click();
    await expect(note).toBeHidden();

    await doctor.goto('/knowledge');
    await button(doctor, 'اختصاص دستیار').click();
    const assign = dialog(doctor);
    await field(assign, 'پزشک').selectOption({ label: MANAGER.name });
    await field(assign, 'دستیار').selectOption({ label: ASSISTANT.name });
    await button(assign, 'اختصاص').click();
    await expect(doctor.getByText(/۳ مورد ضروری را هنوز نخوانده است/)).toBeVisible();

    await assistant.goto('/knowledge');
    await expect(assistant.getByText('۰ از ۳ تأیید شده')).toBeVisible();
    await assistant.getByRole('link', { name: new RegExp(MANAGER.name) }).click();
    await expect(assistant.getByText('جلوی بیمار از هزینهٔ درمان حرف نزنید')).toBeVisible();
    await shot(assistant, 'knowledge-assistant-before');
    await button(assistant, 'خواندم و رعایت می‌کنم').click();
    await expect(assistant.getByText('تأیید کرده‌اید')).toBeVisible();
    await button(assistant, 'خواندم').click();
    await expect(assistant.getByText('خوانده‌اید')).toBeVisible();
    await expect(assistant.getByText('همه تأیید شده').first()).toBeVisible();

    await doctor.goto('/knowledge');
    await expect(doctor.getByText(ASSISTANT.name)).toBeVisible();
    await expect(doctor.getByText('همه تأیید شده').first()).toBeVisible();
    await shot(doctor, 'knowledge-manager-overview');
    await doctor.getByRole('link', { name: new RegExp(MANAGER.name) }).first().click();
    await shot(doctor, 'knowledge-doctor-book');
});
