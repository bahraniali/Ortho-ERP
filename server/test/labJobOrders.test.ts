import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { savePrintLayout } from '../src/domain/clinic/appearance.js';
import { addAction, openSession, signSession } from '../src/domain/clinical/sessions.js';
import { chartPicture, keepDrawnPicture } from '../src/domain/clinical/toothChart.js';
import { jobOrder, jobPage, prefillOrder, saveJobOrder, signJobOrder } from '../src/domain/labwork/jobOrders.js';
import { moveJob, patientJobs } from '../src/domain/labwork/jobs.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { documentFile, listDocuments } from '../src/domain/patients/documents.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** The doctor's generated lab order (decisions/0291): prefilled, signed before sending, opened by link, kept fixed. */
describe('lab orders', () => {
    let w: World;
    let serviceId: number;
    let typeId: number;
    let slot = 0;

    const ORDER_FIELDS = [
        { key: 'jaw', label: 'فک', type: 'jaw', required: true },
        { key: 'bracket', label: 'نوع براکت', type: 'choice', required: false, options: [{ value: 'metal', label: 'فلزی' }, { value: 'ceramic', label: 'سرامیکی' }] },
        { key: 'colour', label: 'رنگ پلاک', type: 'choice', required: true, options: [{ value: 'blue', label: 'آبی' }, { value: 'pink', label: 'صورتی' }] },
        { key: 'note', label: 'توضیح', type: 'textarea', required: false },
    ];

    /** A patient on the treatment, past its first two stages, with a signed «adjustment» session: the job is made. */
    const jobOfNewPatient = async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const treatment = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'upper', bracket: 'ceramic', months: '18' } });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        const stage = await w.openStage(patient);
        const start = new Date(Date.now() + 600_000 + slot++ * 1_800_000);
        const r = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, stage_instance_id: stage.id, appointment_type_id: typeId, clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1_200_000), status: 'confirmed' }).executeTakeFirstOrThrow();
        await changeStatus(await w.user(w.reception), Number(r.insertId), 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).id;
        const session = await openSession(await w.user(w.assistant), visit, treatment);
        await addAction(await w.user(w.assistant), session, { code: 'rebond', details: { teeth: [11], reason: 'debonded' } });
        const version = (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;
        await signSession(owner, session, { version, outcome: 'continue' });
        const [job] = await patientJobs(w.clinicId, patient);
        return { patient, job };
    };

    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        serviceId = await w.serviceId('ortho_fixed');
        typeId = await w.typeId('adjustment');
        const lab = await saveLab(owner, null, { name: 'لابراتوار ارتو', phone: '09121112233' });
        await saveLabPrice(owner, lab, null, { name: 'پلاک هاولی', price: 8_000_000, turnaround_days: 5 });
        const price = (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', lab).executeTakeFirstOrThrow()).id;
        const definition = (await serviceDetail(w.clinicId, serviceId)).definition;
        const works = { enabled: true, works: [{ key: 'hawley', name: 'پلاک هاولی', lab_id: lab, price_id: price, order_after: ['adjustment'], order_fields: ORDER_FIELDS }] };
        expect(await saveServiceDraft(owner, serviceId, { ...definition, lab: works })).toEqual({});
        await publishService(owner, serviceId);
    });

    it('prefills the order from the session form first, then the start answers, then the field default', () => {
        const fields = [{ key: 'jaw', label: 'فک', type: 'jaw' as const, required: true, options: [] }, { key: 'colour', label: 'رنگ', type: 'choice' as const, required: false, options: [{ value: 'blue', label: 'آبی' }], default: 'blue' }];
        expect(prefillOrder(fields, [{ jaw: 'lower' }, { jaw: 'upper' }])).toEqual({ jaw: 'lower', colour: 'blue' });
        expect(prefillOrder(fields, [{}, { jaw: 'upper', colour: 'gold' }])).toEqual({ jaw: 'upper' });
    });

    it('makes the job with its order prefilled from the start answers, waiting for the doctor', async () => {
        const { job } = await jobOfNewPatient();
        expect(job).toMatchObject({ status: 'ready', status_label: 'در انتظار دستور پزشک', order: 'draft' });
        expect(job.next).not.toContain('sent');
        const order = await jobOrder(w.clinicId, job.id);
        expect(order).toMatchObject({ status: 'draft', values: { jaw: 'upper', bracket: 'ceramic' }, signed: null, link: null });
        expect(order!.lines).toEqual([['فک', 'فک بالا'], ['نوع براکت', 'سرامیکی']]);
    });

    it('needs the doctor\'s signature, with every required field, before the job is sent', async () => {
        const { job } = await jobOfNewPatient();
        const owner = await w.user(w.owner);
        await expect(moveJob(owner, job.id, { to: 'sent', confirm_unpaid: true })).rejects.toMatchObject({ errors: { to: expect.stringContaining('دستور پزشک') } });
        await saveJobOrder(await w.user(w.assistant), job.id, { values: { jaw: 'upper', note: 'پیچ وسط' } });
        await expect(signJobOrder(await w.user(w.reception), job.id, { values: { jaw: 'upper', colour: 'blue' } })).rejects.toMatchObject({ status: 403 });
        await expect(signJobOrder(owner, job.id, { values: { jaw: 'upper' } })).rejects.toMatchObject({ errors: { 'details.colour': expect.any(String) } });
        const signed = await signJobOrder(owner, job.id, { values: { jaw: 'upper', colour: 'pink', note: 'پیچ وسط' } });
        expect(signed.link).toMatch(/\/o\/[A-Za-z0-9_-]{20,}$/);
        await expect(saveJobOrder(owner, job.id, { values: { jaw: 'lower' } })).rejects.toMatchObject({ errors: { order: expect.any(String) } });
        expect((await patientJobs(w.clinicId, job.patient.id))[0]).toMatchObject({ status_label: 'آماده ارسال', order: 'signed' });
        await moveJob(owner, job.id, { to: 'sent', confirm_unpaid: true });
        expect(await db().selectFrom('audit_logs').select('action').where('action', '=', 'lab_order.signed').execute()).toHaveLength(1);
    });

    it('opens by link without signing in, marks the order seen, and refuses a wrong link', async () => {
        const { job, patient } = await jobOfNewPatient();
        const { link, document_id } = await signJobOrder(await w.user(w.owner), job.id, { values: { jaw: 'upper', colour: 'blue' } });
        const path = new URL(link).pathname;
        const page = await request(w.app).get(path);
        expect(page.status).toBe(200);
        expect(page.headers['content-security-policy']).toContain('sandbox');
        expect(page.text).toContain('رنگ پلاک');
        expect(page.text).toContain('آبی');
        expect((await jobOrder(w.clinicId, job.id))!.seen_at).not.toBeNull();
        expect(await db().selectFrom('audit_logs').select('action').where('action', '=', 'lab_order.viewed').where('subject_id', '=', patient).execute()).toHaveLength(1);
        expect((await request(w.app).get('/o/not-a-real-token-at-all-xx')).status).toBe(404);
        const doc = (await listDocuments(w.clinicId, patient)).find((d) => d.id === document_id)!;
        expect(doc).toMatchObject({ kind: 'lab_order', lab_order: { job_id: job.id, sent_at: null, back_at: null } });
        expect(doc.lab_order!.seen_at).not.toBeNull();
        expect((await listDocuments(w.clinicId, patient, { forPatient: true })).some((d) => d.id === document_id)).toBe(false);
    });

    it('keeps the signed copy in the documents unchanged when the letterhead changes', async () => {
        const { job } = await jobOfNewPatient();
        const owner = await w.user(w.owner);
        const { document_id } = await signJobOrder(owner, job.id, { values: { jaw: 'upper', colour: 'blue' } });
        const before = (await documentFile(w.clinicId, document_id)).body.toString('utf8');
        expect(before).toContain('امضا و مهر');
        await savePrintLayout(owner, { tagline: 'سربرگ تازهٔ مطب' });
        const after = (await documentFile(w.clinicId, document_id)).body.toString('utf8');
        expect(after).toBe(before);
        expect(after).not.toContain('سربرگ تازهٔ مطب');
        // The print page of a signed order is that copy; an unsigned one is drawn today, in the new letterhead.
        expect(await jobPage(w.clinicId, job.id)).toBe(before);
        const { job: other } = await jobOfNewPatient();
        const draft = await jobPage(w.clinicId, other.id);
        expect(draft).toContain('سربرگ تازهٔ مطب');
        expect(draft).toContain('پیش‌نویس');
    });

    it('prints the teeth on the patient\'s chart once the server holds its picture, else on the arch (decisions/0326)', async () => {
        const { patient, job } = await jobOfNewPatient();
        await db().updateTable('lab_jobs').set({ teeth: JSON.stringify([16]) }).where('id', '=', job.id).execute();
        expect(await jobPage(w.clinicId, job.id)).toContain('class="arch"');
        const doctor = await w.user(w.owner);
        const { stamp } = await chartPicture(doctor, patient);
        const picture = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 664 524"><svg data-tooth="16" x="10" y="40" width="30" height="120" viewBox="0 0 40 70"><path d="M0 0h5"/></svg></svg>';
        expect(await keepDrawnPicture(doctor, patient, { view: 'normal', stamp, picture })).toBe(true);
        const page = await jobPage(w.clinicId, job.id);
        expect(page).toContain('class="chart"');
        expect(page).toContain('<rect x="8" y="38"');
        expect(page).not.toContain('class="arch"');
    });
});
