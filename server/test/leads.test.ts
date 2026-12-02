import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { isSealed } from '../src/lib/crypto.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «متقاضیان» (decisions/0023): enquiries, follow-ups, labels and turning into a patient. */
describe('leads', () => {
    let w: World;
    const today = localDate();
    const idFrom = (location: string) => Number(location.split('/').pop());

    beforeAll(async () => {
        w = await World.build();
    });

    it('reception adds an enquiry with labels and a first note; one open lead per mobile', async () => {
        const desk = await w.as(w.reception);
        expect((await desk.post('/leads', { name: '', source: 'phone' })).status).toBe(422);
        expect((await desk.post('/leads', { name: 'نگار', mobile: '123' })).status).toBe(422);
        const r = await desk.post('/leads', { name: 'نگار رضایی', mobile: '۰۹۱۲۳۴۵۶۷۸۹', source: 'instagram', interest: 'الاینر', tags: ['بزرگسال', 'الاینر', 'الاینر'], next_follow_up_on: today, note: 'دندان نیش بالا جلو آمده.' });
        expect(r.status).toBe(303);
        const id = idFrom(r.headers.location);
        const lead = await db().selectFrom('leads').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
        expect(lead).toMatchObject({ clinic_id: w.clinicId, mobile: '09123456789', status: 'new', source: 'instagram' });
        const note = await db().selectFrom('lead_notes').select('body').where('lead_id', '=', id).executeTakeFirstOrThrow();
        expect(isSealed(note.body)).toBe(true);
        expect((await desk.post('/leads', { name: 'دوباره', mobile: '09123456789' })).status).toBe(422);
        const audits = await db().selectFrom('audit_logs').select('data').where('action', '=', 'lead.created').execute();
        expect(JSON.stringify(audits)).not.toContain('نگار');

        const page = await desk.page('/leads?view=list');
        expect(page.body.component).toBe('Leads/Index');
        expect(page.body.props.leads[0]).toMatchObject({ id, tags: ['الاینر', 'بزرگسال'], due: true });
        expect(page.body.props.summary).toMatchObject({ due: 1, tags: ['الاینر', 'بزرگسال'] });
        expect(page.body.props.summary.counts.new).toBe(1);
        expect((await desk.page('/leads?view=list&tag=کودک')).body.props.leads).toHaveLength(0);
        expect((await desk.page('/leads?view=list&q=0912345')).body.props.leads).toHaveLength(1);

        const show = await desk.page(`/leads/${id}`);
        expect(show.body.component).toBe('Leads/Show');
        expect(show.body.props.notes[0].body).toBe('دندان نیش بالا جلو آمده.');
    });

    it('logs calls, moves along the path, and needs a reason to close as lost', async () => {
        const desk = await w.as(w.reception);
        const id = idFrom((await desk.post('/leads', { name: 'پویا', mobile: '09121111111' })).headers.location);
        expect((await desk.post(`/leads/${id}/notes`, { kind: 'call', body: 'تماس گرفتم، فردا خبر می‌دهد.', next_follow_up_on: '2099-01-01' })).status).toBe(303);
        expect(await db().selectFrom('leads').select(['status', 'next_follow_up_on']).where('id', '=', id).executeTakeFirstOrThrow()).toEqual({ status: 'contacted', next_follow_up_on: '2099-01-01' });
        expect((await desk.post(`/leads/${id}/status`, { status: 'lost' })).status).toBe(422);
        expect((await desk.post(`/leads/${id}/status`, { status: 'won' })).status).toBe(422);
        expect((await desk.post(`/leads/${id}/status`, { status: 'lost', reason: 'price' })).status).toBe(303);
        const closed = await db().selectFrom('leads').select(['status', 'outcome_reason', 'next_follow_up_on']).where('id', '=', id).executeTakeFirstOrThrow();
        expect(closed).toEqual({ status: 'lost', outcome_reason: 'price', next_follow_up_on: null });
        const kinds = (await db().selectFrom('lead_notes').select('kind').where('lead_id', '=', id).orderBy('id').execute()).map((n) => n.kind);
        expect(kinds).toEqual(['call', 'status', 'status']);
        // A closed lead frees its mobile for a new enquiry.
        expect((await desk.post('/leads', { name: 'پویا', mobile: '09121111111' })).status).toBe(303);
    });

    it('turns into a new patient, or links an existing one of this clinic only', async () => {
        const desk = await w.as(w.reception);
        const id = idFrom((await desk.post('/leads', { name: 'سارا محمدی نیا', mobile: '09122222222' })).headers.location);
        const r = await desk.post(`/leads/${id}/convert`, {});
        expect(r.status).toBe(303);
        const patientId = idFrom(r.headers.location);
        expect(await db().selectFrom('patients').select(['clinic_id', 'first_name', 'last_name', 'mobile']).where('id', '=', patientId).executeTakeFirstOrThrow()).toEqual({ clinic_id: w.clinicId, first_name: 'سارا محمدی', last_name: 'نیا', mobile: '09122222222' });
        // A light record: the lead stays open until a treatment starts (decisions/0137).
        expect(await db().selectFrom('leads').select(['status', 'patient_id']).where('id', '=', id).executeTakeFirstOrThrow()).toEqual({ status: 'new', patient_id: patientId });
        expect((await desk.post(`/leads/${id}/convert`, {})).status).toBe(422);

        const existing = await w.patient();
        await db().updateTable('patients').set({ mobile: '09123333333' }).where('id', '=', existing).execute();
        const other = await w.patient(w.otherClinicId);
        const id2 = idFrom((await desk.post('/leads', { name: 'مینا', mobile: '09123333333' })).headers.location);
        expect((await desk.page(`/leads/${id2}`)).body.props.matching_patients).toEqual([{ id: existing, name: 'مینا کریمی', mobile: '09123333333' }]);
        expect((await desk.post(`/leads/${id2}/convert`, { patient_id: other })).status).toBe(422);
        expect((await desk.post(`/leads/${id2}/convert`, { patient_id: existing })).headers.location).toContain(`/patients/${existing}`);
    });

    it('keeps clinics apart and follows permissions', async () => {
        const desk = await w.as(w.reception);
        const id = idFrom((await desk.post('/leads', { name: 'جدا', mobile: '09124444444' })).headers.location);
        const other = await w.as(w.otherOwner);
        expect((await other.page(`/leads/${id}`)).status).toBe(404);
        expect((await other.put(`/leads/${id}`, { name: 'x' })).status).toBe(404);
        expect((await other.page('/leads?view=list')).body.props.leads).toHaveLength(0);
        const finance = await w.as(w.finance);
        expect((await finance.page('/leads?view=list')).status).toBe(200);
        expect((await finance.post('/leads', { name: 'x' })).status).toBe(403);
        expect((await desk.put(`/leads/${id}`, { name: 'جدا', assigned_to: w.otherOwner.id })).status).toBe(422);
        expect((await desk.put(`/leads/${id}`, { name: 'جدا شده', assigned_to: w.reception.id, tags: ['کودک'] })).status).toBe(303);
        expect((await desk.page('/leads?view=list&tag=کودک')).body.props.leads.map((l: { id: number }) => l.id)).toEqual([id]);
    });
});
