/**
 * Scenario 3 (decisions/0294, rewritten for the treatment plan of decisions/0298 and the treatment file of 0305): one
 * patient with three parts — root canal and crown on tooth 14 with doctor A, a filling on tooth 36 with doctor B.
 * Doctor A writes one «پروندهٔ درمان» (three proposed rows, each with its doctor and teeth) and starts them all
 * («پذیرش و شروع»); the desk issues the plan's one contract with an SMS
 * code, files the periapical the patient brought, books the root canal (doctor A) and the filling (doctor B) for today
 * and checks the patient in; each doctor works and signs their own session, the plan's teeth already chosen. The
 * crown cannot be booked until the root canal of 14 is done (its order rule, seeded on «روکش»).
 */
import { expect } from 'playwright/test';
import { bookOpenStage } from '../flows/booking';
import { recordReceived } from '../flows/documents';
import { confirmHistory, fillHealthyHistory } from '../flows/medical';
import { findPatient, fullName, openHome, registerPatient } from '../flows/patients';
import { expectRow, expectWaitsInPlan, openPlan, signPlanContract, startPlan, writePlan } from '../flows/plan';
import { openTreatment } from '../flows/treatments';
import { checkIn, openSession, openToday, recordAction, signSession } from '../flows/visits';
import { test } from '../support/fixtures';
import { uniqueMobile } from '../support/harness';
import { DOCTOR_B, MANAGER } from '../support/people';

test('۳ عصب‌کشی و روکش ۱۴ با پزشک الف، ترمیم ۳۶ با پزشک ب', async ({ desk, doctor, doctorB, metrics }) => {
    const patient = { firstName: 'نرگس', lastName: 'ترکیبی', mobile: uniqueMobile() };

    await openHome(desk);
    const file = await registerPatient(desk, patient);
    await fillHealthyHistory(desk);

    await openHome(doctor);
    await findPatient(doctor, patient);
    await confirmHistory(doctor);
    await openPlan(doctor);
    // Written out of order on purpose: the plan puts the crown after the root canal of the same tooth by itself.
    await writePlan(doctor, [
        { service: 'روکش', doctor: MANAGER.name, teeth: '۱۴' },
        { service: 'ترمیم', doctor: DOCTOR_B.name, teeth: '۳۶' },
        { service: 'درمان ریشه', doctor: MANAGER.name, teeth: '۱۴' },
    ]);
    await expectRow(doctor, 3, /^۳روکش/);
    await expectRow(doctor, 3, /بعد از درمان ریشه \(۱۴\)، دست‌کم ۷ روز/);
    await startPlan(doctor);

    await desk.reload();
    await openPlan(desk);
    await signPlanContract(desk, { signerName: fullName(patient), signerMobile: patient.mobile });
    // The page reloads after the signature: the instalments no longer wait for the contract (decisions/0299).
    await expect(desk.getByText('منتظر قرارداد')).toHaveCount(0);
    await desk.getByRole('link', { name: 'پرونده' }).first().click();
    await expectWaitsInPlan(desk, `${file}?file=1`, 'روکش');
    await recordReceived(desk, 'پری‌اپیکال یا بایت‌وینگ');
    await openTreatment(desk, 'درمان ریشه');
    await bookOpenStage(desk, metrics, { doctor: MANAGER.name });
    await openTreatment(desk, 'ترمیم');
    await bookOpenStage(desk, metrics, { doctor: DOCTOR_B.name });
    await openToday(desk);
    if ((await checkIn(desk, fullName(patient))) > 1) metrics.deadEnd('دو نوبت امروزِ یک بیمار (دو پزشک) هر کدام جدا «پذیرش شد» می‌خواهد');

    await openHome(doctorB);
    await openToday(doctorB);
    await openSession(doctorB, fullName(patient), 'ترمیم');
    if (await recordAction(doctorB, 'ترمیم (پرکردن)', [36])) metrics.deadEnd('دندان ۳۶ که در طرح درمان نوشته شد، در جلسه دوباره روی قوس انتخاب می‌شود');
    await signSession(doctorB, 'ترمیم‌ها تمام شد');

    await openToday(doctor);
    await openSession(doctor, fullName(patient), 'درمان ریشه');
    if (await recordAction(doctor, 'درمان ریشه', [14], { 'مرحله': 'باز کردن و پاک‌سازی' })) metrics.deadEnd('دندان ۱۴ که در طرح درمان نوشته شد، در جلسه دوباره روی قوس انتخاب می‌شود');
    await signSession(doctor, 'جلسهٔ بعد لازم است');
});
