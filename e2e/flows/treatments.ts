/**
 * Treatments on the patient file: «شروع درمان» (Components/rare/StartTreatment.tsx, decisions/0299) with the
 * treatment found by search, its doctor among those its visits allow, its answers and «شروع»; the file then opens
 * on the new treatment with its «قدم بعدی». A treatment opened from its bundle on «درمان‌ها», its open stage
 * (StageCard.tsx) finished with an outcome.
 */
import { expect, type Page } from 'playwright/test';
import { button, dialog, field } from '../support/ui';
import { openTab } from './patients';

/** One treatment to start: its name in the list, its doctor, and the answers its form asks («دندان‌ها»…). */
export interface TreatmentStart {
    service: string;
    doctor: string;
    /** Text answers by field label. */
    text?: Record<string, string>;
    /** Choice answers (a select) by field label → the option's words. */
    pick?: Record<string, string>;
}

/**
 * «شروع درمان» on the open file: the treatment's name in «جستجوی درمان», its line in the list, the doctor, the
 * answers, «شروع». Ends on the new treatment (the file opens on its tab) with its «قدم بعدی».
 */
export async function startTreatment(page: Page, t: TreatmentStart): Promise<void> {
    await button(page, 'شروع درمان').click();
    const d = dialog(page);
    await d.getByRole('searchbox', { name: 'جستجوی درمان' }).fill(t.service);
    await d.getByRole('listbox', { name: 'درمان‌ها' }).getByRole('option', { name: new RegExp(`^${t.service}`) }).first().click();
    const doctor = d.getByRole('combobox', { name: 'پزشک', exact: true });
    // A treatment only one doctor may take comes with that doctor already chosen.
    if ((await doctor.inputValue()) === '') await doctor.selectOption({ label: t.doctor });
    else await expect(doctor.locator('option:checked')).toHaveText(t.doctor);
    for (const [label, value] of Object.entries(t.text ?? {})) await field(d, label).fill(value);
    for (const [label, option] of Object.entries(t.pick ?? {})) await field(d, label).selectOption({ label: option });
    await button(d, 'شروع').click();
    await expect(page.getByText(/درمان شروع شد/).first()).toBeVisible();
    await expect(d).toBeHidden();
    await expect(page.getByRole('region', { name: 'قدم بعدی' }).filter({ visible: true }).first()).toBeVisible();
}

/** «درمان‌ها» → the treatment's line in its bundle card. Shows its open stage. */
export async function openTreatment(page: Page, service: string): Promise<void> {
    await openTab(page, 'درمان‌ها');
    await page.getByRole('list', { name: 'درمان‌های این دوره' }).getByRole('button', { name: new RegExp(`^${service}`) }).first().click();
    await expect(button(page, 'همهٔ دوره‌ها')).toBeVisible();
}

/** The open stage's card shows this stage. */
export async function expectOpenStage(page: Page, label: string): Promise<void> {
    await expect(page.getByText(label, { exact: true }).filter({ visible: true }).first()).toBeVisible();
}

/**
 * The open stage lists this condition, met or not (StageCard.tsx shows each prerequisite with its state):
 * `met` false finds it in red (blocking), true in green.
 */
export async function expectCondition(page: Page, label: string, met: boolean): Promise<void> {
    await expect(page.locator(met ? 'li.text-ok' : 'li.text-bad').filter({ hasText: label }).filter({ visible: true }).first()).toBeVisible();
}

/** Finish the open task stage with one of its outcomes («انجام شد»…), then the next stage opens. */
export async function finishStage(page: Page, outcome: string, next: string): Promise<void> {
    await button(page, outcome).click();
    await expectOpenStage(page, next);
}
