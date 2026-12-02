import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { convertLead, createLead, leadBoard, leadDetail, startConsultation } from '../src/domain/crm/leads.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { ValidationError } from '../src/lib/errors.js';
import { nextWeekday, World } from './world.js';

/** The CRM board and «مشاورهٔ تازه» for a former patient (decisions/0234). */
describe('consultation board', () => {
    let w: World;
    const field = async (p: Promise<unknown>) => {
        try {
            await p;
        } catch (e) {
            if (e instanceof ValidationError) return Object.keys(e.errors)[0];
            throw e;
        }
        return null;
    };
    let fileNo = 700;
    const formerPatient = async (mobile: string) => {
        const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'سارا', last_name: 'کریمی', mobile, file_no: ++fileNo, became_patient_at: new Date() }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };

    beforeAll(async () => {
        w = await World.build();
    });

    it('puts every live consultation in its column, with its booked visit, and only recent finished ones', async () => {
        const desk = await w.user(w.reception);
        const fresh = await createLead(desk, { name: 'تازه', mobile: '09125553001' });
        const booked = await createLead(desk, { name: 'نوبت‌دار', mobile: '09125553002' });
        const patient = await convertLead(desk, booked, {});
        const visit = await bookAppointment(desk, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(2), start: '10:00' });
        const old = await createLead(desk, { name: 'قدیمی', mobile: '09125553003' });
        await db().updateTable('leads').set({ status: 'lost', outcome_reason: 'price', updated_at: new Date(Date.now() - 40 * 86_400_000) }).where('id', '=', old).execute();
        const recent = await createLead(desk, { name: 'تازه‌منصرف', mobile: '09125553004' });
        await db().updateTable('leads').set({ status: 'lost', outcome_reason: 'price' }).where('id', '=', recent).execute();

        const board = await leadBoard(w.clinicId);
        expect(Object.keys(board)).toEqual(['new', 'contacted', 'booked', 'consulted', 'won', 'deferred', 'lost']);
        expect(board.new.map((c) => c.id)).toContain(fresh);
        const card = board.booked.find((c) => c.id === booked)!;
        expect(card.consult_at).toEqual((await db().selectFrom('appointments').select('starts_at').where('id', '=', visit.id).executeTakeFirstOrThrow()).starts_at);
        expect(board.lost.map((c) => c.id)).toEqual([recent]);
        expect((await leadBoard(w.clinicId, { q: '09125553001' })).new.map((c) => c.id)).toEqual([fresh]);
        expect((await leadBoard(w.otherClinicId)).new).toHaveLength(0);

        const page = await (await w.as(w.reception)).page('/leads');
        expect(page.body.props.board.booked.map((c: { id: number }) => c.id)).toContain(booked);
        expect(page.body.props.leads).toEqual([]);
    });

    it('opens a consultation from a former patient’s record, once at a time', async () => {
        const desk = await w.user(w.reception);
        const patient = await formerPatient('09125553010');
        const id = await startConsultation(desk, patient, { source: 'walk_in', service_ids: [await w.serviceId('ortho_aligner')] });
        const d = await leadDetail(w.clinicId, id);
        expect(d.lead).toMatchObject({ name: 'سارا کریمی', mobile: '09125553010', patient_id: patient, former_patient: true, status: 'new', source: 'walk_in', interest: 'الاینر' });
        expect(await field(startConsultation(desk, patient, {}))).toBe('patient');
        // A consultation booked from the record follows the board.
        await bookAppointment(desk, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(3), start: '11:00' });
        expect((await leadDetail(w.clinicId, id)).lead.status).toBe('booked');
        expect((await leadDetail(w.clinicId, id)).consult_visit).not.toBeNull();

        const owner = await w.as(w.owner);
        const page = await owner.page(`/patients/${patient}`);
        expect(page.body.props.consultation).toEqual({ id, status: 'booked' });
        expect((await (await w.as(w.otherOwner)).post(`/patients/${patient}/consultation`, {})).status).toBe(404);
    });

    it('marks a lead linked to a record with a file number as a former patient’s, and can stay on the lead to book', async () => {
        const desk = await w.as(w.reception);
        const patient = await formerPatient('09125553020');
        const id = await createLead(await w.user(w.reception), { name: 'سارا', mobile: '09125553021' });
        await convertLead(await w.user(w.reception), id, { patient_id: patient });
        expect((await leadDetail(w.clinicId, id)).lead.former_patient).toBe(true);

        const fresh = await createLead(await w.user(w.reception), { name: 'نو', mobile: '09125553022' });
        const r = await desk.post(`/leads/${fresh}/convert`, { book: true });
        expect(r.headers.location).toBe(`/leads/${fresh}?book=1`);
        expect((await leadDetail(w.clinicId, fresh)).lead.former_patient).toBe(false);
    });
});
