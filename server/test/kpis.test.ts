import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicKpis, kpisBetween } from '../src/domain/reports/kpis.js';
import { seal } from '../src/lib/crypto.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «عملکرد مطب» (decisions/0113): each number from the clinic's own rows, nothing from another clinic. */
describe('clinic KPIs', () => {
    let w: World;
    const today = localDate();
    const at = (day: string) => zonedInstant(day as never, 10 * 60);

    const treatment = async (patient: number, code: string, started: string, ended?: string) => {
        const s = await db().selectFrom('services').select(['id', 'current_version_id']).where('clinic_id', '=', w.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
        await db().insertInto('patient_treatments').values({ clinic_id: w.clinicId, patient_id: patient, service_id: s.id, service_version_id: s.current_version_id!, clinician_id: w.clinicianStaffId, form_data: '{}', status: ended ? 'completed' : 'active', started_at: at(started), ended_at: ended ? at(ended) : null }).execute();
    };
    const appointment = async (patient: number, day: string, status: string) => {
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), clinician_id: w.clinicianStaffId, day, starts_at: at(day), ends_at: at(day), status, source: 'staff' }).execute();
    };
    const visit = async (patient: number, day: string, rebond?: { reason: string; teeth: number[] }) => {
        const v = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: patient, kind: 'scheduled', status: 'done', day, clinician_id: w.clinicianStaffId, arrived_at: at(day) }).executeTakeFirstOrThrow();
        if (!rebond) return;
        const s = await db().insertInto('clinical_sessions').values({ clinic_id: w.clinicId, visit_id: Number(v.insertId), patient_id: patient, clinician_id: w.clinicianStaffId, status: 'signed', signed_at: at(day) }).executeTakeFirstOrThrow();
        await db().insertInto('clinical_actions').values({ clinic_id: w.clinicId, session_id: Number(s.insertId), code: 'rebond', details: seal(JSON.stringify(rebond)) }).execute();
    };

    beforeAll(async () => {
        w = await World.build();
    });

    it('counts conversion, length, no-shows, breakage and collection for the window', async () => {
        const a = await w.patient(w.clinicId, 'الف');
        const b = await w.patient(w.clinicId, 'ب');
        // Two consultations this month; one patient went on to fixed treatment.
        await treatment(a, 'consultation', addDays(today, -20));
        await treatment(a, 'ortho_fixed', addDays(today, -10));
        await treatment(b, 'consultation', addDays(today, -5));
        // One fixed treatment finished this month after about a year (365 days ≈ 12 months).
        await treatment(b, 'ortho_fixed', addDays(today, -370), addDays(today, -5));
        // Three attended, one missed; a cancelled visit is not counted.
        for (const s of ['completed', 'completed', 'checked_in', 'no_show', 'cancelled_by_patient']) await appointment(a, addDays(today, -3), s);
        // Four finished visits: two brackets came off in one, one was moved on purpose in another.
        await visit(a, addDays(today, -3), { reason: 'debonded', teeth: [11, 21] });
        await visit(a, addDays(today, -2), { reason: 'reposition', teeth: [13] });
        await visit(b, addDays(today, -1));
        await visit(b, addDays(today, -1));
        // An installment of 10M due this month with 4M paid on it (and 9M paid on a later one).
        const plan = await db().insertInto('payment_plans').values({ clinic_id: w.clinicId, patient_id: a, title: 'قرارداد', total: 20_000_000 }).executeTakeFirstOrThrow();
        const i1 = await db().insertInto('plan_installments').values({ clinic_id: w.clinicId, plan_id: Number(plan.insertId), seq: 1, due_on: addDays(today, -4), amount: 10_000_000 }).executeTakeFirstOrThrow();
        const i2 = await db().insertInto('plan_installments').values({ clinic_id: w.clinicId, plan_id: Number(plan.insertId), seq: 2, due_on: addDays(today, 40), amount: 10_000_000 }).executeTakeFirstOrThrow();
        await db().insertInto('payments').values({ clinic_id: w.clinicId, patient_id: a, installment_id: Number(i1.insertId), amount: 4_000_000, method: 'cash', status: 'paid', paid_at: at(addDays(today, -4)) }).execute();
        await db().insertInto('payments').values({ clinic_id: w.clinicId, patient_id: a, installment_id: Number(i2.insertId), amount: 9_000_000, method: 'cash', status: 'paid', paid_at: at(addDays(today, -1)) }).execute();

        const k = await kpisBetween(w.clinicId, addDays(today, -29), today);
        expect(k.consultation).toEqual({ started: 2, converted: 1, rate: 50 });
        expect(k.treatment_length).toEqual({ completed: 1, average_months: 12 });
        expect(k.no_show).toEqual({ attended: 3, missed: 1, rate: 25 });
        expect(k.breakage).toEqual({ brackets: 2, visits: 4, per_100_visits: 50 });
        expect(k.collection).toEqual({ due: 10_000_000, paid: 4_000_000, rate: 40, received: 13_000_000 });
        expect(k.doctors).toEqual([expect.objectContaining({ id: w.clinicianStaffId, visits: 4, brackets: 2, missed: 1, consultations: 2, converted: 1 })]);

        // The window before has nothing: rates are empty, not zero; the other clinic sees none of it.
        const { previous } = await clinicKpis(w.clinicId, 30);
        expect(previous.no_show.rate).toBeNull();
        expect(previous.collection.rate).toBeNull();
        const other = await kpisBetween(w.otherClinicId, addDays(today, -29), today);
        expect([other.consultation.started, other.no_show.attended, other.breakage.visits, other.collection.received]).toEqual([0, 0, 0, 0]);
    });

    it('is the manager\'s and finance\'s page by default', async () => {
        expect((await (await w.as(w.owner)).page('/kpis?days=30')).status).toBe(200);
        expect((await (await w.as(w.finance)).page('/kpis')).status).toBe(200);
        expect((await (await w.as(w.reception)).page('/kpis')).status).toBe(403);
    });
});
