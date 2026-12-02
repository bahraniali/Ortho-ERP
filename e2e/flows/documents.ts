/**
 * Signed documents as they are issued today (GeneratedDocument.tsx, decisions/0076): «مدارک» → «ساخت سند», the
 * template, the treatment it is written for, «ارسال کد امضا» to the patient or a guardian, the code the patient
 * reads from their SMS, «تأیید امضا». A paper or film the patient brings (an OPG) is filed with «ثبت مدرک».
 * Since decisions/0297 the stage waiting for the plan or the contract issues it from its own card («صدور طرح درمان»,
 * «صدور قرارداد») with the template and the treatment already chosen: `issueFromStage`.
 */
import { expect, type Page } from 'playwright/test';
import { signatureCodeSentTo, smsTo } from '../support/harness';
import { button, dialog, field } from '../support/ui';
import { openTab } from './patients';

export interface SignedDocument {
    /** The template's name in the list («طرح درمان», «قرارداد درمان»). */
    template: string;
    /** The treatment's line in «درمان» (starts with the treatment's name). */
    treatment: string;
    /** The signer's line in «کد امضا برای» should start with this name; the code must reach `signerMobile`. */
    signerName: string;
    signerMobile: string;
}

/** Issue the document with an SMS signature. Ends with the document in «مدارک». */
export async function issueSigned(page: Page, doc: SignedDocument): Promise<void> {
    await openTab(page, 'مدارک');
    await button(page, 'ساخت سند').click();
    const d = dialog(page);
    await field(d, 'سند').selectOption({ label: doc.template });
    const source = field(d, 'درمان');
    await source.selectOption({ label: await optionStartingWith(source, doc.treatment) });
    await signInDialog(page, doc);
}

/**
 * On the treatment's open stage: «صدور طرح درمان» or «صدور قرارداد» (`button`), which opens «ساخت سند» with the
 * template and the treatment already chosen, then the SMS signature. Ends back on the treatment.
 */
export async function issueFromStage(page: Page, buttonName: string, doc: SignedDocument): Promise<void> {
    await button(page, buttonName).click();
    const d = dialog(page);
    await expect(field(d, 'سند').locator('option:checked')).toHaveText(doc.template);
    await expect(field(d, 'درمان').locator('option:checked')).toHaveText(new RegExp(`^${doc.treatment}`));
    await signInDialog(page, doc);
}

/** In «ساخت سند» with the page chosen: the preview, the signer, the code from the SMS, «تأیید امضا». Also the plan page's «صدور قرارداد طرح» (flows/plan.ts). */
export async function signInDialog(page: Page, doc: Pick<SignedDocument, 'signerName' | 'signerMobile'>): Promise<void> {
    const d = dialog(page);
    await expect(d.getByTitle('پیش‌نمایش سند')).toBeVisible();
    const signer = field(d, 'کد امضا برای');
    await expect(signer.locator('option:checked')).toHaveText(new RegExp(`^${doc.signerName}`));
    const before = (await smsTo(doc.signerMobile)).count;
    await button(d, 'ارسال کد امضا').click();
    const code = await signatureCodeSentTo(doc.signerMobile, before);
    await d.locator('input[autocomplete="one-time-code"]').fill(code);
    await button(d, 'تأیید امضا').click();
    await expect(page.getByText('سند امضا شد').first()).toBeVisible();
    await expect(d).toBeHidden();
}

/**
 * On the treatment's open stage: «صدور طرح درمان» or «صدور قرارداد» (`buttonName`), then «امضا روی تبلت مطب»: the
 * signer chosen by the start of their name draws on the pad and «ثبت امضا» (decisions/0332). Ends back on the treatment.
 */
export async function issueFromStageOnTablet(page: Page, buttonName: string, signerName: string): Promise<void> {
    await button(page, buttonName).click();
    const d = dialog(page);
    await expect(d.getByTitle('پیش‌نمایش سند')).toBeVisible();
    await d.getByRole('radio', { name: 'امضا روی تبلت مطب' }).click();
    const signer = field(d, 'امضاکننده');
    // The tablet half is fetched when first chosen.
    await expect(signer.locator('option').first()).toBeAttached();
    await signer.selectOption({ label: await optionStartingWith(signer, signerName) });
    const pad = d.getByRole('img', { name: 'امضای سند' });
    await pad.scrollIntoViewIfNeeded();
    const box = (await pad.boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 90);
    await page.mouse.down();
    await page.mouse.move(box.x + 110, box.y + 40, { steps: 6 });
    await page.mouse.move(box.x + 190, box.y + 110, { steps: 6 });
    await page.mouse.up();
    await button(d, 'ثبت امضا').click();
    await expect(page.getByText('سند امضا شد').first()).toBeVisible();
    await expect(d).toBeHidden();
}

/** The words of the first option of a select that start with `prefix`. */
async function optionStartingWith(select: ReturnType<typeof field>, prefix: string): Promise<string> {
    const options = await select.locator('option').allTextContents();
    const found = options.find((o) => o.startsWith(prefix));
    if (!found) throw new Error(`no option starting with «${prefix}» in ${options.join(' | ')}`);
    return found;
}

/**
 * «مدارک» → «ثبت مدرک», its kind, «ثبت» without a file: the desk notes that the patient brought it (the form
 * allows this; the scan can follow). Counts for the prerequisites that ask for that kind.
 */
export async function recordReceived(page: Page, kind: string): Promise<void> {
    await openTab(page, 'مدارک');
    await button(page, 'ثبت مدرک').click();
    await field(page, 'نوع مدرک').selectOption({ label: kind });
    await button(page, 'ثبت').click();
    await expect(page.getByText('مدرک ثبت شد.').first()).toBeVisible();
}
