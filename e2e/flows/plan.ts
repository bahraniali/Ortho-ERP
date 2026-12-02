/**
 * «پروندهٔ درمان» (Plans/Show.tsx, decisions/0298, 0305): opened from the patient file's header, rows of treatment +
 * doctor + teeth written one by one («ردیف تازه»), «ذخیرهٔ پرونده», the bottom bar's «پذیرش و شروع» with the
 * instalments, and the one contract of the rows started together («صدور قرارداد طرح») signed with an SMS code.
 */
import { expect, type Page } from 'playwright/test';
import { button, dialog, field } from '../support/ui';
import { STAGE_BOOKING } from './booking';
import { signInDialog } from './documents';
import { openTreatment } from './treatments';

/** One row: the treatment's name, its doctor (left as it is when not given) and its teeth as typed («۱۴»). */
export interface PlanRowInput { service: string; doctor?: string; teeth: string }

const faNum = (n: number) => n.toLocaleString('fa-IR');

/** «پروندهٔ درمان» in the file's header, under «بیشتر» on a phone (owner 2026-11-15). Ends on the treatment file's page. */
export async function openPlan(page: Page): Promise<void> {
    const more = page.locator('button[aria-haspopup="menu"]', { hasText: 'بیشتر' });
    if (await more.isVisible()) {
        await more.click();
        await page.getByRole('menuitem', { name: 'پروندهٔ درمان' }).click();
    } else await page.getByRole('link', { name: 'پروندهٔ درمان' }).filter({ visible: true }).first().click();
    await expect(page.getByRole('heading', { name: /^پروندهٔ درمان/ }).first()).toBeVisible();
}

/** Write the rows in this order and «ذخیرهٔ پرونده». Ends on the saved file, its rows proposed, in the treatments' order. */
export async function writePlan(page: Page, rows: PlanRowInput[]): Promise<void> {
    for (const [n, r] of rows.entries()) {
        await button(page, 'ردیف تازه').click();
        const row = page.locator(`li[aria-label="ردیف ${faNum(n + 1)}"]`);
        await field(row, 'درمان').selectOption({ label: r.service });
        if (r.doctor) await field(row, 'پزشک').selectOption({ label: r.doctor });
        await field(row, 'دندان‌ها').fill(r.teeth);
    }
    await button(page, 'ذخیرهٔ پرونده').click();
    await expect(page.getByText('پروندهٔ درمان ذخیره شد.').first()).toBeVisible();
}

/** The saved row at this place shows these words (the treatment, or what it waits for). */
export async function expectRow(page: Page, place: number, text: string | RegExp): Promise<void> {
    await expect(page.locator(`li[aria-label="ردیف ${faNum(place)}"]`)).toContainText(text);
}

/**
 * The bottom bar's «پذیرش و شروع … درمان» (the patient accepts every proposed row at the desk, decisions/0305) and
 * «شروع» with the instalment terms the form starts with. Ends with every row started.
 */
export async function startPlan(page: Page): Promise<void> {
    await button(page, /^پذیرش و شروع /).click();
    await button(dialog(page), 'شروع').click();
    await expect(page.getByText(/^درمان‌های پذیرفته شروع شد/).first()).toBeVisible();
}

/**
 * The treatment's open visit says it waits for the plan's previous row («در انتظار درمان قبلی طرح») and offers no
 * «نوبت … بدهید». Looks from a separate, uncounted page of the same person, like `offersBookingNow`.
 */
export async function expectWaitsInPlan(page: Page, fileAddress: string, service: string): Promise<void> {
    const look = await page.context().newPage();
    try {
        await look.goto(fileAddress);
        await openTreatment(look, service);
        await expect(look.getByText('در انتظار درمان قبلی طرح').filter({ visible: true }).first()).toBeVisible();
        await expect(button(look, STAGE_BOOKING)).toBeHidden();
    } finally {
        await look.close();
    }
}

/** «صدور قرارداد طرح» and its SMS signature by the patient. Ends with the contract signed. */
export async function signPlanContract(page: Page, signer: { signerName: string; signerMobile: string }): Promise<void> {
    await button(page, 'صدور قرارداد طرح').click();
    await signInDialog(page, signer);
}
