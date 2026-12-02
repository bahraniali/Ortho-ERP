/**
 * Scenario 1 (decisions/0294): a single-session restorative treatment («ترمیم») from a new patient to the
 * signed session. The desk registers and books; doctor A starts the treatment and works the session.
 */
import { bookOpenStage } from '../flows/booking';
import { findPatient, fullName, openHome, registerPatient } from '../flows/patients';
import { openTreatment, startTreatment } from '../flows/treatments';
import { checkIn, openSession, openToday, recordAction, signSession } from '../flows/visits';
import { test } from '../support/fixtures';
import { uniqueMobile } from '../support/harness';
import { MANAGER } from '../support/people';

test('۱ ترمیم تک‌جلسه‌ای', async ({ desk, doctor, metrics }) => {
    const patient = { firstName: 'علی', lastName: 'ترمیمی', mobile: uniqueMobile() };

    await openHome(desk);
    await registerPatient(desk, patient);

    await openHome(doctor);
    await findPatient(doctor, patient);
    await startTreatment(doctor, { service: 'ترمیم', doctor: MANAGER.name, text: { 'دندان‌ها': '۱۶' } });

    await desk.reload();
    await openTreatment(desk, 'ترمیم');
    await bookOpenStage(desk, metrics);
    await openToday(desk);
    await checkIn(desk, fullName(patient));

    await openToday(doctor);
    await openSession(doctor, fullName(patient));
    if (await recordAction(doctor, 'ترمیم (پرکردن)', [16])) metrics.deadEnd('دندان ۱۶ که در «درمان جدید» نوشته شد، در جلسه دوباره روی قوس انتخاب می‌شود');
    await signSession(doctor, 'ترمیم‌ها تمام شد');
});
