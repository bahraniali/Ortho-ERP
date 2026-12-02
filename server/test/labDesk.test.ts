import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { saveModules } from '../src/domain/app/modules.js';
import { safeFile } from '../src/domain/lab/desk.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
// After index.js, which registers every fake file.
import { fakeCases } from '../src/domain/lab/fake/cases.js';
import { fakeDesk } from '../src/domain/lab/fake/desk.js';
import { World } from './world.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex');

/** «لابراتوار» desk (decisions/0034): the lab's doctor panel in the clinic, against the fake lab. */
describe('lab desk', () => {
    let w: World;
    let caseId: number;
    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        await saveModules(w.clinicId, { app: true, lab: true });
        const patient = await w.patient();
        await db().updateTable('patients').set({ mobile: '09350000002' }).where('id', '=', patient).execute();
        const owner = await w.as(w.owner);
        expect((await owner.post(`/patients/${patient}/lab-orders`, { service: 'aligner', document_ids: [] })).status).toBe(303);
        caseId = fakeCases().rows[0].id;
        fakeCases().rows[0].documents.push({ name: 'photos-1.png', mime: 'image/png', base64: PNG.toString('base64') });
    });

    it('opens at /lab for any staff member, lists the doctor\'s cases and shows one in rials', async () => {
        const reception = await w.as(w.reception);
        const home = await reception.get('/lab');
        expect(home.status).toBe(302);
        expect(home.headers.location).toBe('/lab/cases');
        const list = await reception.page('/lab/cases');
        expect(list.status).toBe(200);
        expect(list.body.props.cases).toMatchObject([{ id: caseId, status: 'draft' }]);
        expect(list.body.props.cases[0].patient_name).toContain('مینا');
        const page = await reception.page(`/lab/cases/${caseId}`);
        expect(page.body.component).toBe('Lab/Case');
        expect(page.body.props.billing.invoices[0]).toMatchObject({ total_rials: 10_000, due_rials: 10_000, installments: [{ id: 31, amount_rials: 10_000 }] });
        expect(page.body.props.billing.credit_rials).toBe(2000);
        expect(page.body.props.can_decide).toBe(false);
        expect(page.body.props.canPay).toBe(false);
        expect((await (await w.as(w.owner)).page(`/lab/cases/${caseId}`)).body.props.can_decide).toBe(true);
        expect((await reception.page('/lab/cases/999')).status).toBe(404);
    });

    it('is hidden without the lab module', async () => {
        await saveModules(w.clinicId, { app: true, lab: false });
        expect((await (await w.as(w.owner)).page('/lab/cases')).status).toBe(404);
        await saveModules(w.clinicId, { app: true, lab: true });
    });

    it('writes to the lab, sends and relays files, and fills in the draft', async () => {
        const reception = await w.as(w.reception);
        expect((await reception.post(`/lab/cases/${caseId}/messages`, { body: '' })).status).toBe(422);
        expect((await reception.post(`/lab/cases/${caseId}/messages`, { body: 'اسکن فردا می‌رسد' })).status).toBe(303);
        expect(fakeDesk().messages[0].body).toContain('اسکن فردا می‌رسد');

        const file = await reception.get(`/lab/cases/${caseId}/documents/1`);
        expect(file.status).toBe(200);
        expect(file.headers['content-type']).toContain('image/png');
        expect(file.headers['x-content-type-options']).toBe('nosniff');
        expect((await reception.raw(`/lab/cases/${caseId}/documents?name=scan-2.png&kind=scan`, PNG, 'image/png')).status).toBe(200);
        expect(fakeCases().rows[0].documents).toHaveLength(2);
        expect((await reception.delete(`/lab/cases/${caseId}/documents/2`)).status).toBe(303);
        expect(fakeCases().rows[0].documents).toHaveLength(1);

        expect((await reception.put(`/lab/cases/${caseId}/order`, { order_data: { chief_request: 'فاصله' } })).status).toBe(303);
        expect(fakeDesk().orders[caseId]).toEqual({ chief_request: 'فاصله' });
        const audits = await db().selectFrom('audit_logs').select('data').where('action', 'like', 'lab.case_%').execute();
        expect(JSON.stringify(audits)).not.toContain('فاصله');
    });

    it('relays only safe types inline', () => {
        expect(safeFile({ body: Buffer.alloc(0), mime: 'text/html', name: 'x.html' })).toMatchObject({ mime: 'application/octet-stream', inline: false });
        expect(safeFile({ body: Buffer.alloc(0), mime: 'image/svg+xml', name: 'x.svg' }).inline).toBe(false);
        expect(safeFile({ body: Buffer.alloc(0), mime: 'video/mp4', name: 'x.mp4' }).inline).toBe(true);
    });

    it('leaves decisions, unapproving and money to the clinician or the owner', async () => {
        const reception = await w.as(w.reception);
        const owner = await w.as(w.owner);
        expect((await reception.post(`/lab/cases/${caseId}/action-sets/7/decision`, { decision: 'approve', key: 'k-recept-01' })).status).toBe(403);
        expect((await reception.post(`/lab/cases/${caseId}/action-sets/7/decision`, { decision: 'question', body: 'چند میلی‌متر؟', key: 'k-recept-02' })).status).toBe(303);
        expect((await owner.post(`/lab/cases/${caseId}/action-sets/7/decision`, { decision: 'approve', key: 'k-owner-001' })).status).toBe(303);
        expect(fakeDesk().decisions.map((d) => d.decision)).toEqual(['question', 'approve']);
        expect((await reception.post(`/lab/cases/${caseId}/unapprove`)).status).toBe(403);
        expect((await owner.post(`/lab/cases/${caseId}/unapprove`)).status).toBe(303);
        expect((await owner.post(`/lab/cases/${caseId}/revise`, { reason: 'ریفاینمنت' })).status).toBe(422);

        expect((await reception.post('/lab/packages', { package_id: 4, accept_terms: true })).status).toBe(403);
        expect((await owner.post('/lab/packages', { package_id: 4 })).status).toBe(422);
        const bought = await owner.post('/lab/packages', { package_id: 4, accept_terms: true });
        expect(bought.status).toBe(303);
        expect(bought.headers.location).toBe('/lab/finance');
        expect((await reception.raw('/lab/invoices/3/card?reference=R1&paid_on=2026-10-01', PNG, 'image/png')).status).toBe(403);
        expect((await owner.raw('/lab/invoices/3/card?reference=R1&paid_on=2026-10-01&name=r.png', PNG, 'image/png')).status).toBe(200);
        expect(fakeDesk().cardPayments).toEqual([{ invoice_id: 3, reference: 'R1', receipt: true }]);
        expect((await owner.post('/lab/installments/31/credit')).status).toBe(303);
        const audits = (await db().selectFrom('audit_logs').select('action').where('action', 'in', ['lab.package_bought', 'lab.invoice_card_reported', 'lab.credit_used', 'lab.plan_unapproved']).execute()).map((a) => a.action);
        expect(audits.sort()).toEqual(['lab.credit_used', 'lab.invoice_card_reported', 'lab.package_bought', 'lab.plan_unapproved']);
    });

    it('follows batches and parcels and orders again', async () => {
        const reception = await w.as(w.reception);
        expect((await reception.post(`/lab/cases/${caseId}/batches/5/approve`)).status).toBe(303);
        expect((await reception.post(`/lab/cases/${caseId}/batches/5/request-date`, { date: 'فردا' })).status).toBe(422);
        expect((await reception.post(`/lab/cases/${caseId}/batches/5/request-date`, { date: '2026-12-01' })).status).toBe(303);
        expect((await reception.post(`/lab/cases/${caseId}/shipments/9/delivered`)).status).toBe(303);
        expect((await reception.post(`/lab/cases/${caseId}/records-supplied`, {})).status).toBe(303);
        expect(fakeDesk().events).toEqual(['unapprove', 'batch', 'date', 'delivered', 'records']);
        const again = await reception.post(`/lab/cases/${caseId}/reorder`);
        expect(again.status).toBe(303);
        const newId = fakeCases().rows[fakeCases().rows.length - 1].id;
        expect(again.headers.location).toBe(`/lab/cases/${newId}`);
        expect((await reception.delete(`/lab/cases/${newId}`)).status).toBe(303);
        expect(fakeCases().rows.find((r) => r.id === newId)).toBeUndefined();
        const video = await reception.get(`/lab/cases/${caseId}/plans/1/video`);
        expect(video.status).toBe(200);
        expect(video.headers['content-type']).toContain('video/mp4');
    });

    it('keeps addresses, preferences and support requests at the lab', async () => {
        const reception = await w.as(w.reception);
        const owner = await w.as(w.owner);
        expect((await reception.post('/lab/addresses', { title: 'مطب', address: '' })).status).toBe(422);
        expect((await reception.post('/lab/addresses', { title: 'مطب', address: 'تهران، ونک' })).status).toBe(303);
        const id = fakeDesk().addresses[0].id;
        expect((await reception.put(`/lab/addresses/${id}`, { title: 'مطب ونک', address: 'تهران' })).status).toBe(303);
        expect(fakeDesk().addresses[0].title).toBe('مطب ونک');
        expect((await reception.put('/lab/preferences', { payment: 'cash' })).status).toBe(403);
        expect((await owner.put('/lab/preferences', { designer_note: 'اتچمنت کم', payment: 'cash' })).status).toBe(303);
        expect((await reception.post('/lab/support', { topic: 'shipping', body: 'کی؟', case_id: caseId })).status).toBe(303);
        const page = await owner.page('/lab/account');
        expect(page.body.component).toBe('Lab/Account');
        expect(page.body.props.account.on_sale[0]).toMatchObject({ id: 4, price_rials: 50_000 });
        expect(page.body.props.settings).toMatchObject({ preferences: { designer_note: 'اتچمنت کم', payment: 'cash' }, requests: [{ topic: 'shipping' }] });
        expect((await reception.delete(`/lab/addresses/${id}`)).status).toBe(303);
        expect(fakeDesk().addresses).toEqual([]);
    });

    it('works for the doctor the desk picked, only among this clinic\'s clinicians', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/lab/doctor', { doctor: 999_999 })).status).toBe(404);
        const doctors = (await owner.page('/lab/cases')).body.props.doctors as Array<{ id: number }>;
        expect((await owner.post('/lab/doctor', { doctor: doctors[0].id })).status).toBe(303);
    });
});
