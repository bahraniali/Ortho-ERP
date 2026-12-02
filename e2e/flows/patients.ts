/**
 * The patient file as the desk uses it (Patients/Form.tsx, Patients/Show.tsx): a new patient from the dashboard,
 * with the guardian on the same form for a minor (decisions/0299), and the file's tabs. Later phases that change
 * these screens update these steps; the scenarios stay as they are.
 */
import { expect, type Page } from 'playwright/test';
import { button, dialog, field, tab } from '../support/ui';

/** Who a scenario registers. `birth` is a Jalali date (month 1–12). */
export interface NewPatient {
    firstName: string;
    lastName: string;
    mobile: string;
    birth?: { year: number; month: number; day: number };
    /** For a minor: the form asks for the guardian with the record («ولی قانونی» stays on). */
    guardian?: { name: string; mobile: string; relation: string };
}

export const fullName = (p: NewPatient) => `${p.firstName} ${p.lastName}`;

/** Open the app's home, as a person starting their day does. */
export async function openHome(page: Page): Promise<void> {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'بیمار جدید' }).first()).toBeVisible();
}

/** «بیمار جدید» from the home page, the form, «ذخیره». Ends on the new patient's file; returns its address. */
export async function registerPatient(page: Page, p: NewPatient): Promise<string> {
    await page.getByRole('link', { name: 'بیمار جدید' }).first().click();
    await field(page, 'نام').fill(p.firstName);
    await field(page, 'نام خانوادگی').fill(p.lastName);
    await field(page, 'موبایل').fill(p.mobile);
    if (p.birth) {
        await page.getByRole('combobox', { name: 'سال' }).selectOption(String(p.birth.year));
        await page.getByRole('combobox', { name: 'ماه' }).selectOption(String(p.birth.month));
        await page.getByRole('combobox', { name: 'روز' }).selectOption(String(p.birth.day));
    }
    if (p.guardian) {
        await field(page, 'نام ولی').fill(p.guardian.name);
        await field(page, 'موبایل ولی').fill(p.guardian.mobile);
        await field(page, 'نسبت').fill(p.guardian.relation);
    }
    await button(page, 'ذخیره').click();
    await expect(page).toHaveURL(/\/patients\/\d+$/);
    await expect(page.getByRole('heading', { name: fullName(p) }).first()).toBeVisible();
    return new URL(page.url()).pathname;
}

/**
 * Another person finds the patient: «جستجو» in the top bar, the mobile, the patient's line. (The «بیماران» list
 * does not show a person registered without a treatment yet: it points to «متقاضیان» instead; the search finds
 * both.)
 */
export async function findPatient(page: Page, p: NewPatient): Promise<void> {
    await button(page, 'جستجو').click();
    const d = dialog(page);
    await d.getByRole('combobox').fill(p.mobile);
    await d.getByRole('option', { name: new RegExp(fullName(p)) }).first().getByRole('button').click();
    await expect(tab(page, 'خلاصه')).toBeVisible();
}

/** Open a patient's file by its address (another person's screen, e.g. the doctor's). */
export async function openFile(page: Page, address: string): Promise<void> {
    await page.goto(address);
    await expect(tab(page, 'خلاصه')).toBeVisible();
}

/** A tab of the open file («درمان‌ها», «مدارک», «مالی»…). */
export async function openTab(page: Page, name: string): Promise<void> {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
}
