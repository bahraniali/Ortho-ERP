/**
 * Scenario 4 (decisions/0294): a 15-year-old with a guardian. The desk registers the patient with a birth date and
 * the mother as legal guardian with her own mobile on the same form (decisions/0299), and after doctor A starts «ارتودنسی ثابت» issues the
 * treatment plan and the contract from the contract stage: the signature codes must go to the guardian (policy
 * `signature.minor_signer`, default «فقط ولی»), never to the minor's own mobile. The stage's condition «رضایت ولی»
 * (decisions/0297) is red until the guardian signed, then the stage closes itself. Desk work, so it also runs at
 * desktop size (@desk).
 */
import { expect } from 'playwright/test';
import { issueFromStage } from '../flows/documents';
import { findPatient, openFile, openHome, registerPatient } from '../flows/patients';
import { expectCondition, expectOpenStage, openTreatment, startTreatment } from '../flows/treatments';
import { test } from '../support/fixtures';
import { smsTo, uniqueMobile } from '../support/harness';
import { MANAGER } from '../support/people';

/** The Jalali year in which someone born on 1 Farvardin is `age` today (the clinic's calendar). */
function birthYearForAge(age: number): number {
    const jalaliYear = Number(new Intl.DateTimeFormat('en-u-ca-persian', { year: 'numeric', timeZone: 'Asia/Tehran' }).format(new Date()).replace(/\D/g, ''));
    return jalaliYear - age;
}

test('۴ بیمار ۱۵ ساله با ولی: کد قرارداد به ولی @desk', async ({ desk, doctor }) => {
    const guardian = { name: 'مینا نوجوان', mobile: uniqueMobile(), relation: 'مادر' };
    const patient = { firstName: 'سارا', lastName: 'نوجوان', mobile: uniqueMobile(), birth: { year: birthYearForAge(15), month: 1, day: 1 }, guardian };

    await openHome(desk);
    // The guardian is taken on the new-patient form itself (decisions/0299).
    const file = await registerPatient(desk, patient);

    await openHome(doctor);
    await findPatient(doctor, patient);
    await startTreatment(doctor, { service: 'ارتودنسی ثابت', doctor: MANAGER.name });

    await openFile(desk, file);
    const patientSmsBefore = (await smsTo(patient.mobile)).count;
    await openTreatment(desk, 'ارتودنسی ثابت');
    await expectCondition(desk, 'رضایت ولی (بیمار زیر ۱۸ سال)', false);
    const signer = { treatment: 'ارتودنسی ثابت', signerName: guardian.name, signerMobile: guardian.mobile };
    await issueFromStage(desk, 'صدور طرح درمان', { template: 'طرح درمان', ...signer });
    // The guardian signed the plan: the condition is met, the contract is still missing.
    await expectCondition(desk, 'رضایت ولی (بیمار زیر ۱۸ سال)', true);
    await issueFromStage(desk, 'صدور قرارداد', { template: 'قرارداد درمان', ...signer });
    expect((await smsTo(patient.mobile)).count, 'no signature code to the minor').toBe(patientSmsBefore);
    await expectOpenStage(desk, 'نصب براکت');
});
