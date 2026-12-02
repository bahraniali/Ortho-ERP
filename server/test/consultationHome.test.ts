import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { convertLead, createLead, setLeadStatus, startConsultation } from '../src/domain/crm/leads.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { startTreatment } from '../src/domain/services/store.js';
import { nextWeekday, World } from './world.js';

/** The consultation's page is its home; leads leave the patients list (decisions/0235). */
describe('consultation home', () => {
    let w: World;
    let fileNo = 800;
    const formerPatient = async (mobile: string) => {
        const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'مینا', last_name: 'رضایی', mobile, file_no: ++fileNo, became_patient_at: new Date() }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };

    beforeAll(async () => {
        w = await World.build();
    });

    it('lists only patients with a file, and says how many consultees the search finds', async () => {
        const desk = await w.user(w.reception);
        const lead = await createLead(desk, { name: 'نیلوفر تازه', mobile: '09125554001' });
        const consultee = await convertLead(desk, lead, {});
        const patient = await formerPatient('09125554002');
        const page = await (await w.as(w.reception)).page('/patients?q=0912555400');
        const ids = page.body.props.patients.data.map((p: { id: number }) => p.id);
        expect(ids).toContain(patient);
        expect(ids).not.toContain(consultee);
        expect(page.body.props.consultees).toBe(1);
        expect(page.body.props.kinds).toBeUndefined();
        // The picker and the header search still find the consultee, marked by having no file number.
        const found = await (await w.as(w.reception)).get('/patients/search?q=نیلوفر');
        expect(found.body).toEqual([expect.objectContaining({ id: consultee, file_no: null })]);
    });

    it('opens a consultee on the consultation page, and the record itself with ?file=1', async () => {
        const desk = await w.user(w.reception);
        const lead = await createLead(desk, { name: 'سمیرا', mobile: '09125554010' });
        const consultee = await convertLead(desk, lead, {});
        const owner = await w.as(w.owner);
        const r = await owner.page(`/patients/${consultee}`);
        expect(r.status).toBe(302);
        expect(r.headers.location).toBe(`/leads/${lead}`);
        expect((await owner.page(`/patients/${consultee}?file=1`)).body.component).toBe('Patients/Show');
        // A patient opens their record, consultation or not.
        const patient = await formerPatient('09125554011');
        await startConsultation(desk, patient, {});
        expect((await owner.page(`/patients/${patient}`)).body.component).toBe('Patients/Show');
    });

    it('shows the consultation’s visits and steps on its page, and leaves them out of the record', async () => {
        const desk = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const lead = await createLead(desk, { name: 'هستی', mobile: '09125554020' });
        const consultee = await convertLead(desk, lead, {});
        await startTreatment(owner, consultee, { service_id: await w.serviceId('consultation'), clinician_id: w.clinicianStaffId });
        const visit = await bookAppointment(desk, { patient_id: consultee, appointment_type_id: await w.typeId('consult'), day: nextWeekday(2), start: '10:00' });

        const page = await (await w.as(w.owner)).page(`/leads/${lead}`);
        const file = page.body.props.consultation_file;
        expect(file.visits.map((v: { id: number }) => v.id)).toEqual([visit.id]);
        expect(file.work.open.length).toBeGreaterThan(0);
        expect(file.payments).toEqual([]);
        // Without `payments.record` the payments are left out, as on the record.
        const assistant = (await (await w.as(w.assistant)).page(`/leads/${lead}`)).body.props;
        expect(assistant.consultation_file.payments).toBeNull();

        const record = (await (await w.as(w.owner)).page(`/patients/${consultee}?file=1`)).body.props;
        expect(record.treatments.some((t: { is_consultation: boolean }) => t.is_consultation)).toBe(false);
        expect(record.processes).toHaveLength(0);
    });

    it('writes how a former patient’s consultation ended on their timeline', async () => {
        const desk = await w.user(w.reception);
        const patient = await formerPatient('09125554030');
        const lead = await startConsultation(desk, patient, { service_ids: [await w.serviceId('ortho_aligner')] });
        await setLeadStatus(desk, lead, { status: 'lost', reason: 'price' });
        const timeline = (await (await w.as(w.owner)).page(`/patients/${patient}`)).body.props.timeline;
        expect(timeline).toEqual(expect.arrayContaining([expect.objectContaining({ key: `lead-outcome:${lead}`, title: 'مشاورهٔ الاینر: انصراف', detail: 'هزینه زیاد است', warn: true })]));
    });
});
