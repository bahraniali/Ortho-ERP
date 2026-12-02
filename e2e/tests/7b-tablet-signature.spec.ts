/**
 * Scenario 7ب (decisions/0332): the doctor starts «ارتودنسی ثابت» for an adult; the desk issues the treatment plan
 * and the contract from the contract stage and the patient signs each on the clinic's tablet instead of an SMS code.
 * No code is sent, and the stage closes itself once the contract is signed, as with a code.
 */
import { expect } from 'playwright/test';
import { issueFromStageOnTablet } from '../flows/documents';
import { findPatient, openFile, openHome, registerPatient } from '../flows/patients';
import { expectOpenStage, openTreatment, startTreatment } from '../flows/treatments';
import { test } from '../support/fixtures';
import { smsTo, uniqueMobile } from '../support/harness';
import { MANAGER } from '../support/people';

test('۷ب امضای طرح درمان و قرارداد روی تبلت مطب', async ({ desk, doctor }) => {
    const patient = { firstName: 'نیلوفر', lastName: 'تبلتی', mobile: uniqueMobile() };
    await openHome(desk);
    const file = await registerPatient(desk, patient);

    await openHome(doctor);
    await findPatient(doctor, patient);
    await startTreatment(doctor, { service: 'ارتودنسی ثابت', doctor: MANAGER.name });

    await openFile(desk, file);
    const smsBefore = (await smsTo(patient.mobile)).count;
    await openTreatment(desk, 'ارتودنسی ثابت');
    await issueFromStageOnTablet(desk, 'صدور طرح درمان', patient.firstName);
    await issueFromStageOnTablet(desk, 'صدور قرارداد', patient.firstName);
    expect((await smsTo(patient.mobile)).count, 'no signature code by SMS').toBe(smsBefore);
    await expectOpenStage(desk, 'نصب براکت');
});
