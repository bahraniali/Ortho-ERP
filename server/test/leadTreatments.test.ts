import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { convertLead, createLead, leadDetail, leadTreatments, updateLead } from '../src/domain/crm/leads.js';
import { bookAppointment, changeStatus, completeVisit } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { localDate, zonedInstant } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

/** What a consultation is about and the visit booked for it (decisions/0233). */
describe('lead treatments and consultation visits', () => {
    let w: World;
    const today = localDate();
    let minute = 8 * 60;
    const lead = (id: number) => db().selectFrom('leads').select(['status', 'patient_id']).where('id', '=', id).executeTakeFirstOrThrow();
    const field = async (p: Promise<unknown>) => {
        try {
            await p;
        } catch (e) {
            if (e instanceof ValidationError) return Object.keys(e.errors)[0];
            throw e;
        }
        return null;
    };
    let fileNo = 900;
    /** A former patient: a record with a file number, as after a first treatment. */
    const formerPatient = async (mobile: string) => {
        const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'لیلا', last_name: 'محمدی', mobile, file_no: ++fileNo, became_patient_at: new Date() }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const todaysVisit = async (patientId: number, type: string, leadId: number | null = null) => {
        minute += 30;
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patientId, lead_id: leadId, appointment_type_id: await w.typeId(type), day: today, starts_at: zonedInstant(today, minute), ends_at: zonedInstant(today, minute + 20), status: 'confirmed', source: 'staff' })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    /** Put a treatment in a category of its own, as a clinic does with «درخت درمان». */
    const ownCategory = async (serviceId: number) => {
        const r = await db().insertInto('service_categories').values({ clinic_id: w.clinicId, parent_id: null, name: 'زیبایی', branch: 'general' }).executeTakeFirstOrThrow();
        await db().updateTable('services').set({ category_id: Number(r.insertId) }).where('id', '=', serviceId).execute();
    };
    const fixedForm = { jaw: 'both', bracket: 'metal', months: '18' };

    beforeAll(async () => {
        w = await World.build();
    });

    it('takes treatments from the clinic’s catalog, never the consultation or another clinic’s', async () => {
        const desk = await w.user(w.reception);
        const aligner = await w.serviceId('ortho_aligner');
        const offered = await leadTreatments(w.clinicId);
        expect(offered.map((t) => t.id)).toContain(aligner);
        expect(offered.map((t) => t.id)).not.toContain(await w.serviceId('consultation'));
        expect(await field(createLead(desk, { name: 'الف', service_ids: [await w.serviceId('consultation')] }))).toBe('service_ids');
        expect(await field(createLead(desk, { name: 'الف', service_ids: [await w.serviceId('ortho_aligner', w.otherClinicId)] }))).toBe('service_ids');

        const id = await createLead(desk, { name: 'بهار', mobile: '09125552001', service_ids: [aligner] });
        const d = await leadDetail(w.clinicId, id);
        expect(d.lead.services).toEqual([{ id: aligner, name: 'الاینر' }]);
        // With nothing typed, the treatments' names are the lead's interest words.
        expect(d.lead.interest).toBe('الاینر');
        await updateLead(desk, id, { name: 'بهار', mobile: '09125552001', interest: 'فقط فک بالا', service_ids: [aligner] });
        expect((await leadDetail(w.clinicId, id)).lead.interest).toBe('فقط فک بالا');
    });

    it('closes as «شروع درمان» only when its treatment, or one of the same category, starts', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const fixed = await w.serviceId('ortho_fixed');
        const aligner = await w.serviceId('ortho_aligner');
        // Fixed and aligner share the starter's orthodontics category.
        const sameCat = await createLead(desk, { name: 'هم‌دسته', mobile: '09125552004', service_ids: [aligner] });
        const p1 = await convertLead(desk, sameCat, {});
        await startTreatment(owner, p1, { service_id: fixed, clinician_id: w.clinicianStaffId, form: fixedForm });
        expect((await lead(sameCat)).status).toBe('won');
        // A lead with no treatment listed (every lead from before) still closes on any treatment.
        const legacy = await createLead(desk, { name: 'قدیمی', mobile: '09125552003' });
        const p2 = await convertLead(desk, legacy, {});
        await startTreatment(owner, p2, { service_id: fixed, clinician_id: w.clinicianStaffId, form: fixedForm });
        expect((await lead(legacy)).status).toBe('won');
        // A treatment of another category leaves the consultation open (owner's card 2026-11-03).
        await ownCategory(aligner);
        const patient = await formerPatient('09125552002');
        const id = await createLead(desk, { name: 'لیلا', mobile: '09125552002', service_ids: [aligner] });
        await convertLead(desk, id, { patient_id: patient });
        await startTreatment(owner, patient, { service_id: fixed, clinician_id: w.clinicianStaffId, form: fixedForm });
        expect((await lead(id)).status).toBe('new');
    });

    it('books a consultation for the lead, and a cancel sends it back to follow-up', async () => {
        const desk = await w.user(w.reception);
        const patient = await formerPatient('09125552005');
        const id = await createLead(desk, { name: 'لیلا', mobile: '09125552005' });
        await convertLead(desk, id, { patient_id: patient });
        // Another visit type does not touch the lead.
        await bookAppointment(desk, { patient_id: patient, appointment_type_id: await w.typeId('records'), day: nextWeekday(1), start: '09:00' });
        expect((await lead(id)).status).toBe('new');
        const visit = await bookAppointment(desk, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(2), start: '10:00' });
        expect((await lead(id)).status).toBe('booked');
        expect((await db().selectFrom('appointments').select('lead_id').where('id', '=', visit.id).executeTakeFirstOrThrow()).lead_id).toBe(id);
        await changeStatus(desk, visit.id, 'cancelled_by_patient', 'سفر');
        expect((await lead(id)).status).toBe('contacted');
        const log = (await leadDetail(w.clinicId, id)).notes.map((n) => n.body);
        expect(log.slice(0, 3)).toEqual(['contacted', 'نوبت مشاوره لغو شد: سفر', 'booked']);
    });

    it('moves a former patient’s lead to «مشاوره شد» after its consultation visit, not after other visits', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const patient = await formerPatient('09125552006');
        const id = await createLead(desk, { name: 'لیلا', mobile: '09125552006' });
        await convertLead(desk, id, { patient_id: patient });
        const checkup = await todaysVisit(patient, 'adjustment');
        await changeStatus(desk, checkup, 'checked_in');
        await completeVisit(owner, checkup);
        expect((await lead(id)).status).toBe('new');
        const consult = await todaysVisit(patient, 'consult', id);
        await changeStatus(desk, consult, 'checked_in');
        await completeVisit(owner, consult);
        expect((await lead(id)).status).toBe('consulted');
    });
});
