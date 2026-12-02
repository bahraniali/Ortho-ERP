/**
 * Booking as it works today (BookingModal.tsx): from a treatment's open stage («نوبت … بدهید», named after the
 * visit since decisions/0297) or from a
 * consultation's page («نوبت مشاوره»), a doctor chip or the first free time, the first free slot, «ثبت نوبت».
 * When the stage's conditions are not met the modal asks for a reason; the step types one and notes the
 * detour, so a later phase that clears the condition earlier simply stops noting it.
 */
import { expect, type Locator, type Page } from 'playwright/test';
import type { Metrics } from '../support/metrics';
import { button, dialog, field } from '../support/ui';

export interface BookingChoice {
    /** A doctor's chip; without one, «اولین وقت خالی». */
    doctor?: string;
    /** Typed only if the modal asks for one (a stage condition is not met). */
    reasonIfAsked?: string;
}

/** The open stage's booking button: «نوبت <the visit> بدهید» (StageCard.tsx). */
export const STAGE_BOOKING = /^نوبت .+ بدهید$/;

/** «نوبت … بدهید» on the open stage of the treatment shown, then book the first free slot. */
export async function bookOpenStage(page: Page, metrics: Metrics, choice: BookingChoice = {}): Promise<void> {
    await button(page, STAGE_BOOKING).click();
    await bookFirstSlot(page, metrics, choice);
    await expect(page.getByText('نوبت دارد').filter({ visible: true }).first()).toBeVisible();
}

/** «نوبت مشاوره» on a consultation (lead) page, then the first free slot. */
export async function bookConsultation(page: Page, metrics: Metrics, choice: BookingChoice = {}): Promise<void> {
    await button(page, 'نوبت مشاوره').click();
    await bookFirstSlot(page, metrics, choice);
}

/** In the open booking modal: the doctor, the first free slot, «ثبت نوبت»; a reason when one is asked. */
async function bookFirstSlot(page: Page, metrics: Metrics, choice: BookingChoice): Promise<void> {
    const d = dialog(page);
    // The modal loads the week, then the treatment's own doctor, then that doctor's week again: a slot taken from
    // an earlier list would carry another doctor. Wait until the loading settles, also after picking a doctor.
    await slotsSettled(d);
    if (choice.doctor) {
        await d.getByRole('radiogroup', { name: 'پزشک' }).getByRole('radio', { name: choice.doctor }).click();
        await slotsSettled(d);
    }
    const firstSlot = d.locator('button[aria-pressed]').first();
    await firstSlot.click();
    await expect(firstSlot).toHaveAttribute('aria-pressed', 'true');
    await button(d, 'ثبت نوبت').click();
    const reason = field(d, 'دلیل ثبت خارج از قانون');
    await Promise.race([d.waitFor({ state: 'hidden' }), reason.waitFor({ state: 'visible' })]);
    if (await reason.isVisible()) {
        if (!choice.reasonIfAsked) throw new Error(`booking refused: ${(await d.getByRole('alert').allInnerTexts()).join(' / ')}`);
        metrics.deadEnd(`نوبت فقط با نوشتن دلیل: ${(await d.getByRole('alert').allInnerTexts()).join(' ')}`.trim());
        await reason.fill(choice.reasonIfAsked);
        await button(d, 'ثبت نوبت').click();
        await expect(d).toBeHidden();
    }
    await expect(page.getByText('نوبت ثبت شد.').first()).toBeVisible();
}

/** Wait until the chosen doctor and the week's slots stop changing (two looks 300 ms apart agree, nothing loading). */
async function slotsSettled(d: Locator): Promise<void> {
    const look = async () => {
        const doctor = (await d.getByRole('radiogroup', { name: 'پزشک' }).getByRole('radio', { checked: true }).allInnerTexts()).join();
        const busy = await d.locator('[aria-busy="true"]').count();
        const slots = await d.locator('button[aria-pressed]').allTextContents();
        return `${doctor}|${busy}|${slots.length}|${slots[0] ?? ''}`;
    };
    let last = '';
    await expect
        .poll(async () => {
            const now = await look();
            const settled = now === last && /\|0\|[1-9]/.test(now);
            last = now;
            return settled;
        }, { intervals: [300], message: 'the booking modal shows free slots' })
        .toBe(true);
}
