import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { patientClub } from '../src/domain/club/club.js';
import { runClub } from '../src/domain/club/earn.js';
import { ledgerBalance } from '../src/domain/payments/ledger.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «باشگاه بیماران»: off by default, points after it opens, levels, rewards through finance (decisions/0335). */
describe('patient club', () => {
    let w: World;
    const MIN = 60_000;
    beforeAll(async () => {
        w = await World.build();
    });

    /** A visit starting `startMinutesAgo` ago, checked in `checkedInMinutesAgo` ago. */
    const checkedIn = async (patient: number, startMinutesAgo: number, checkedInMinutesAgo: number) => {
        const starts = new Date(Date.now() - startMinutesAgo * MIN);
        const a = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: starts.toISOString().slice(0, 10), starts_at: starts, ends_at: new Date(starts.getTime() + 20 * MIN), status: 'checked_in', source: 'staff' }).executeTakeFirstOrThrow();
        await db().insertInto('appointment_events').values({ clinic_id: w.clinicId, appointment_id: Number(a.insertId), from_status: 'confirmed', to_status: 'checked_in', created_at: new Date(Date.now() - checkedInMinutesAgo * MIN) }).execute();
    };
    /** An installment due on `dueOn`, paid in full now. */
    const paidInstallment = async (patient: number, dueOn: string) => {
        const plan = Number((await db().insertInto('payment_plans').values({ clinic_id: w.clinicId, patient_id: patient, treatment_id: null, title: 'ارتودنسی', total: 1_000_000 }).executeTakeFirstOrThrow()).insertId);
        const inst = Number((await db().insertInto('plan_installments').values({ clinic_id: w.clinicId, plan_id: plan, seq: 1, due_on: dueOn, amount: 1_000_000 }).executeTakeFirstOrThrow()).insertId);
        await db().insertInto('payments').values({ clinic_id: w.clinicId, patient_id: patient, installment_id: inst, amount: 1_000_000, method: 'cash', status: 'paid', paid_at: new Date() }).execute();
    };
    const today = () => localDate();
    const yesterday = () => addDays(localDate(), -1);

    it('is off until the clinic switches it on, and earns nothing for what came before', async () => {
        const patient = await w.patient();
        await checkedIn(patient, 30, 25);
        expect(await runClub()).toBe(0);
        expect(await patientClub(w.clinicId, patient)).toEqual({ enabled: false });
        const owner = await w.as(w.owner);
        expect((await owner.page('/settings/club')).body.props.settings.enabled).toBe(false);
        expect((await (await w.as(w.reception)).put('/settings/club', { enabled: true })).status).toBe(403);
        const levels = [{ name: 'برنزی', min: 0 }, { name: 'نقره‌ای', min: 25 }, { name: 'طلایی', min: 1000 }];
        expect((await owner.put('/settings/club', { enabled: true, points: { visit_on_time: 10, installment_on_time: 20, referral_started: 200, survey_answered: 0 }, levels: [{ name: 'نقره‌ای', min: 5 }] })).status).toBe(422);
        expect((await owner.put('/settings/club', { enabled: true, points: { visit_on_time: 10, installment_on_time: 20, referral_started: 200, survey_answered: 0 }, levels })).status).toBe(303);
        expect(await runClub()).toBe(0);
        expect(await patientClub(w.clinicId, patient)).toMatchObject({ enabled: true, balance: 0, level: 'برنزی', next: { name: 'نقره‌ای', needs: 25 } });
    });

    it('gives points once for a visit on time, an installment by its day, a referral that started and not for a 0-point survey', async () => {
        const patient = await w.patient();
        await checkedIn(patient, 8, 0); // 8 minutes late: on time
        await checkedIn(patient, 30, 0); // 30 minutes late: not on time
        await paidInstallment(patient, today());
        await paidInstallment(patient, yesterday()); // paid after its day: nothing
        const friend = await w.patient();
        await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'دوست', patient_id: friend, referred_by_patient_id: patient }).execute();
        await startTreatment(await w.user(w.owner), friend, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await db().insertInto('surveys').values({ clinic_id: w.clinicId, patient_id: patient, appointment_id: null, expires_at: new Date(Date.now() + 86400_000), score: 5, answered_at: new Date() }).execute();
        expect(await runClub()).toBe(3);
        expect(await runClub()).toBe(0);
        const club = await patientClub(w.clinicId, patient);
        expect(club).toMatchObject({ enabled: true, balance: 230, earned: 230, level: 'نقره‌ای', next: { name: 'طلایی', needs: 770 } });
        expect(await patientClub(w.clinicId, friend)).toMatchObject({ balance: 0 });
    });

    it('spends points at the desk: a discount through finance, given back when dismissed; never beyond the balance', async () => {
        const patient = await w.patient();
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/club-rewards', { title: 'تخفیف', cost: 20, kind: 'discount' })).status).toBe(422);
        expect((await owner.post('/settings/club-rewards', { title: 'تخفیف ویزیت', cost: 20, kind: 'discount', amount: 500_000 })).status).toBe(303);
        expect((await owner.post('/settings/club-rewards', { title: 'جرم‌گیری رایگان', cost: 1000, kind: 'service' })).status).toBe(303);
        const [discount, service] = (await db().selectFrom('club_rewards').select('id').where('clinic_id', '=', w.clinicId).orderBy('id').execute()).map((r) => r.id);
        await checkedIn(patient, 5, 0);
        await checkedIn(patient, 3, 0);
        await runClub();
        expect((await owner.page(`/patients/${patient}`)).body.props.club).toMatchObject({ balance: 20 });

        expect((await owner.post(`/patients/${patient}/club/redeem`, { reward_id: service })).status).toBe(422);
        expect((await (await w.as(w.otherOwner)).post(`/patients/${patient}/club/redeem`, { reward_id: discount })).status).toBe(404);
        expect((await owner.post(`/patients/${patient}/club/redeem`, { reward_id: discount })).status).toBe(303);
        expect((await owner.post(`/patients/${patient}/club/redeem`, { reward_id: discount })).status).toBe(422);
        expect(await patientClub(w.clinicId, patient)).toMatchObject({ balance: 0, earned: 20 });

        const finance = await w.as(w.finance);
        const suggestion = ((await finance.page('/incentives')).body.props.suggestions as Array<{ id: number; rule: string; patient: { id: number } }>).find((s) => s.patient.id === patient)!;
        expect(suggestion.rule).toBe('جایزهٔ باشگاه بیماران');
        expect((await finance.post(`/incentives/${suggestion.id}/decide`, { approve: false, note: 'اشتباه ثبت شد' })).status).toBe(303);
        expect(await patientClub(w.clinicId, patient)).toMatchObject({ balance: 20, earned: 20 });
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(0);

        expect((await owner.post(`/patients/${patient}/club/redeem`, { reward_id: discount })).status).toBe(303);
        const again = ((await finance.page('/incentives')).body.props.suggestions as Array<{ id: number; patient: { id: number } }>).find((s) => s.patient.id === patient)!;
        expect((await finance.post(`/incentives/${again.id}/decide`, { approve: true })).status).toBe(303);
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(-500_000);
        expect(await patientClub(w.clinicId, patient)).toMatchObject({ balance: 0 });
    });
});
