import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { seal } from '../src/lib/crypto.js';
import { localDate } from '../src/lib/time.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { loadHistory, moveRecordAlerts, patientMedical, RECORD_NOTE, saveHistory } from '../src/domain/medical/medical.js';
import { createPatientWithGuardian, possibleDuplicates } from '../src/domain/patients/patients.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { readDefinition, startTreatment } from '../src/domain/services/store.js';
import { patientBundles } from '../src/domain/treatments/bundles.js';
import { allowedDoctors, assertStartDoctor, sessionVisits, startGuides } from '../src/domain/treatments/guidedStart.js';
import { giveEveryTreatmentItsTeeth } from '../src/domain/treatments/planMove.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/**
 * «شروع درمان هدایت‌شده» (decisions/0299): the doctor rule at the start, the guardian and duplicate check of
 * «بیمار جدید», medical information asked once, one check-in per patient per day, the agreed money of a bundle
 * before its contract, and the treatment plan's start-up move of teeth (decisions/0298).
 */
describe('guided treatment start (decisions/0299)', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };

    describe('doctor at the start', () => {
        it('allows doctors without a list and those whose list holds one of the visits', () => {
            const lists = new Map([[2, new Set([10])], [3, new Set([11])]]);
            expect(allowedDoctors([1, 2, 3], lists, [10])).toEqual([1, 2]);
            expect(allowedDoctors([1, 2, 3], lists, [])).toEqual([1, 2, 3]);
        });

        it('requires a doctor and refuses one who does not take the treatment\'s visits', async () => {
            const owner = await w.user(w.owner);
            const service = await w.serviceId('ortho_fixed');
            const def = readDefinition((await db().selectFrom('services as s').innerJoin('service_versions as v', 'v.id', 's.current_version_id').select('v.definition').where('s.id', '=', service).executeTakeFirstOrThrow()).definition);
            const visits = sessionVisits(def);
            expect(visits.length).toBeGreaterThan(0);
            const other = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', w.clinicId).where('code', 'not in', visits).executeTakeFirstOrThrow();
            await addStaff(owner, { name: 'دکتر ترمیمی', mobile: '09120000055', role: 'clinician', is_clinician: true });
            const narrow = (await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('s.id').where('u.mobile', '=', '09120000055').executeTakeFirstOrThrow()).id;
            await db().insertInto('clinician_types').values({ clinic_id: w.clinicId, staff_id: narrow, appointment_type_id: other.id }).execute();

            expect((await startGuides(w.clinicId)).get(service)?.doctors).toEqual([w.clinicianStaffId]);
            expect((await errorsOf(assertStartDoctor(w.clinicId, service, null))).clinician_id).toBeTruthy();
            expect((await errorsOf(assertStartDoctor(w.clinicId, service, narrow))).clinician_id).toBeTruthy();
            await expect(assertStartDoctor(w.clinicId, service, w.clinicianStaffId)).resolves.toBeUndefined();
        });
    });

    describe('new patient', () => {
        it('takes a minor\'s guardian with the record, as the legal primary companion', async () => {
            const desk = await w.user(w.reception);
            const id = await createPatientWithGuardian(desk, { first_name: 'سارا', last_name: 'نوجوان', mobile: '09121110001', birth_date: '2012-03-01', guardian: { name: 'مینا نوجوان', mobile: '09121110002', relation: 'مادر', is_legal: true } });
            const g = await db().selectFrom('guardians').selectAll().where('patient_id', '=', id).executeTakeFirstOrThrow();
            expect(g).toMatchObject({ name: 'مینا نوجوان', mobile: '09121110002', relation: 'مادر', is_legal: 1, is_primary: 1 });
        });

        it('refuses a half-written guardian on its own fields and saves nothing', async () => {
            const desk = await w.user(w.reception);
            const errors = await errorsOf(createPatientWithGuardian(desk, { first_name: 'نیما', last_name: 'بی‌ولی', mobile: '09121110003', guardian: { name: 'پدر', mobile: '', relation: '', is_legal: true } }));
            expect(Object.keys(errors).every((k) => k.startsWith('guardian.'))).toBe(true);
            expect(await db().selectFrom('patients').select('id').where('mobile', '=', '09121110003').executeTakeFirst()).toBeUndefined();
        });

        it('finds a record with the same mobile or national code, never another clinic\'s', async () => {
            const desk = await w.user(w.reception);
            const id = await createPatientWithGuardian(desk, { first_name: 'رضا', last_name: 'تکراری', mobile: '09121110004', national_code: '0012345679' });
            await db().insertInto('patients').values({ clinic_id: w.otherClinicId, first_name: 'دیگر', last_name: 'مطب', mobile: '09121110004' }).execute();
            expect(await possibleDuplicates(w.clinicId, { mobile: '09121110004' })).toEqual([expect.objectContaining({ id, by: 'mobile' })]);
            expect(await possibleDuplicates(w.clinicId, { national_code: '۰۰۱۲۳۴۵۶۷۹' })).toEqual([expect.objectContaining({ id, by: 'national_code' })]);
            expect(await possibleDuplicates(w.clinicId, { mobile: '09121110004' }, id)).toEqual([]);
            expect(await possibleDuplicates(w.clinicId, { mobile: '0912' })).toEqual([]);
        });
    });

    describe('medical information once', () => {
        it('moves the record\'s free-text alert into the history, shown as one warning and kept by a later save', async () => {
            const patient = await w.patient();
            await db().updateTable('patients').set({ medical_alerts: seal('حساسیت به پنی‌سیلین') }).where('id', '=', patient).execute();
            expect(await moveRecordAlerts()).toBeGreaterThanOrEqual(1);
            expect((await db().selectFrom('patients').select('medical_alerts').where('id', '=', patient).executeTakeFirstOrThrow()).medical_alerts).toBeNull();
            expect((await patientMedical(w.clinicId, patient)).alerts).toEqual([expect.objectContaining({ code: RECORD_NOTE, severity: 'warn', detail: 'حساسیت به پنی‌سیلین' })]);
            expect(await moveRecordAlerts()).toBe(0);

            await saveHistory(await w.user(w.reception), patient, { answers: {} });
            expect((await loadHistory(w.clinicId, patient)).answers[RECORD_NOTE]?.detail).toBe('حساسیت به پنی‌سیلین');
        });
    });

    it('checks in a patient\'s other visits of the same day with the first', async () => {
        const desk = await w.user(w.reception);
        const patient = await w.patient();
        const day = localDate();
        const type = await w.typeId('records');
        // Booked straight into the table: «امروز» may already be past the clinic's hours when the suite runs.
        const ids: number[] = [];
        for (const h of [1, 2]) {
            const start = new Date(Date.now() + h * 600_000);
            const r = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: type, clinician_id: w.clinicianStaffId, day, starts_at: start, ends_at: new Date(start.getTime() + 600_000), status: 'confirmed' }).executeTakeFirstOrThrow();
            ids.push(Number(r.insertId));
        }
        await changeStatus(desk, ids[0], 'checked_in');
        const rows = await db().selectFrom('appointments').select('status').where('id', 'in', ids).execute();
        expect(rows.map((r) => r.status)).toEqual(['checked_in', 'checked_in']);
        expect(await db().selectFrom('visits').select('id').where('appointment_id', '=', ids[1]).executeTakeFirst()).toBeTruthy();
    });

    it('shows a bundle\'s agreed instalments before the contract charges them', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const treatment = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await db().insertInto('payment_plans').values({ clinic_id: w.clinicId, patient_id: patient, treatment_id: treatment, title: 'اقساط ارتودنسی', total: 45_000_000 }).execute();
        const [bundle] = await patientBundles(w.clinicId, patient);
        expect(bundle.money.agreed).toBe(45_000_000);
    });

    it('gives treatments started before the plan their teeth once, from their «دندان‌ها» answer', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const treatment = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await db().updateTable('patient_treatments').set({ teeth: null, form_data: JSON.stringify({ teeth: '۱۴، 36' }) }).where('id', '=', treatment).execute();
        expect(await giveEveryTreatmentItsTeeth()).toBeGreaterThanOrEqual(1);
        const teethOf = async () => readJson<number[]>((await db().selectFrom('patient_treatments').select('teeth').where('id', '=', treatment).executeTakeFirstOrThrow()).teeth, []);
        expect(await teethOf()).toEqual([14, 36]);
        await db().updateTable('patient_treatments').set({ form_data: JSON.stringify({ teeth: '11' }) }).where('id', '=', treatment).execute();
        expect(await giveEveryTreatmentItsTeeth()).toBe(0);
        expect(await teethOf()).toEqual([14, 36]);
    });
});
