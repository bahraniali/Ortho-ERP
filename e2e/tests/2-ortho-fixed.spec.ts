/**
 * Scenario 2 (decisions/0294): fixed orthodontics from a new patient to the bonding visit booked. The desk
 * registers, fills the medical history, opens the consultation from the file's one «مشاوره» and books it, files the OPG the patient brought
 * and checks them in; doctor A examines and signs the consultation session, confirms the history and starts
 * «ارتودنسی ثابت»; the desk issues the treatment plan and
 * the contract from the contract stage's own buttons, each signed with the code the patient gets by SMS; the stage
 * closes itself (decisions/0297) and the desk books the bonding it suggests. Desk work, so it also runs at desktop size (@desk).
 */
import { bookConsultation, bookOpenStage } from '../flows/booking';
import { backToFile, openConsultation } from '../flows/consultation';
import { expect } from 'playwright/test';
import { issueFromStage, recordReceived } from '../flows/documents';
import { confirmHistory, fillHealthyHistory } from '../flows/medical';
import { fullName, openFile, openHome, registerPatient } from '../flows/patients';
import { expectOpenStage, openTreatment, startTreatment } from '../flows/treatments';
import { checkIn, openSession, openToday, recordExam, signSession } from '../flows/visits';
import { test } from '../support/fixtures';
import { uniqueMobile } from '../support/harness';
import { MANAGER } from '../support/people';

test('۲ ارتودنسی ثابت از مشاوره تا نوبت باند @desk', async ({ desk, doctor, metrics }) => {
    const patient = { firstName: 'رضا', lastName: 'ارتویی', mobile: uniqueMobile() };

    await openHome(desk);
    const file = await registerPatient(desk, patient);
    await fillHealthyHistory(desk);
    await openConsultation(desk, { treatment: 'ارتودنسی ثابت', source: 'مراجعهٔ حضوری' });
    await bookConsultation(desk, metrics);
    await backToFile(desk);
    // Without it the desk cannot check the patient in («پزشک بدون آن مشاوره نمی‌دهد»).
    await recordReceived(desk, 'OPG');
    await openToday(desk);
    await checkIn(desk, fullName(patient));

    await openHome(doctor);
    await openToday(doctor);
    await openSession(doctor, fullName(patient));
    metrics.deadEnd('جلسهٔ مشاوره «بدون درمان» است و نتیجهٔ مشاوره در آن ثبت نمی‌شود؛ امضا فقط بعد از ثبت یک کار درمانی (معاینه) پیدا می‌شود');
    await recordExam(doctor, 'خوب');
    await signSession(doctor);
    await openFile(doctor, `${file}?file=1`);
    await confirmHistory(doctor);
    await startTreatment(doctor, { service: 'ارتودنسی ثابت', doctor: MANAGER.name });

    await openFile(desk, `${file}?file=1`);
    await openTreatment(desk, 'ارتودنسی ثابت');
    await expectOpenStage(desk, 'امضای طرح درمان و قرارداد');
    const signer = { treatment: 'ارتودنسی ثابت', signerName: fullName(patient), signerMobile: patient.mobile };
    await issueFromStage(desk, 'صدور طرح درمان', { template: 'طرح درمان', ...signer });
    // Only the plan is signed: the stage still waits, and offers only the contract now.
    await expectOpenStage(desk, 'امضای طرح درمان و قرارداد');
    await expect(desk.getByRole('button', { name: 'صدور طرح درمان', exact: true })).toHaveCount(0);
    await issueFromStage(desk, 'صدور قرارداد', { template: 'قرارداد درمان', ...signer });
    // Both signed: the stage closed itself and the bonding's booking is offered by name.
    await expectOpenStage(desk, 'نصب براکت');
    await expect(desk.getByRole('button', { name: 'نوبت نصب براکت بدهید', exact: true }).filter({ visible: true }).first()).toBeVisible();
    await bookOpenStage(desk, metrics);
});
