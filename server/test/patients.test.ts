import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { loadHistory, RECORD_NOTE } from '../src/domain/medical/medical.js';
import { sealLegacyPatients } from '../src/domain/patients/patients.js';
import { blindIndex, isSealed } from '../src/lib/crypto.js';
import { World } from './world.js';

describe('patient privacy', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('stores the national code and clinical notes encrypted and shows them decrypted', async () => {
        const as = await w.as(w.reception);
        const r = await as.post('/patients', { first_name: 'سارا', last_name: 'احمدی', mobile: '09121112233', national_code: '۰۰۱۲۳۴۵۶۷۸', medical_alerts: 'حساسیت به نیکل', notes: 'ترس از دندانپزشکی' });
        expect([302, 303]).toContain(r.status);
        const row = await db().selectFrom('patients').selectAll().where('mobile', '=', '09121112233').executeTakeFirstOrThrow();
        for (const v of [row.national_code, row.notes]) expect(isSealed(v)).toBe(true);
        // A medical alert given with the record goes to its history, sealed with the answers (decisions/0299).
        expect(row.medical_alerts).toBeNull();
        const history = await db().selectFrom('patient_medical').select('answers').where('patient_id', '=', row.id).executeTakeFirstOrThrow();
        expect(isSealed(history.answers)).toBe(true);
        expect((await loadHistory(w.clinicId, row.id)).answers[RECORD_NOTE]?.detail).toBe('حساسیت به نیکل');
        expect(row.national_code).not.toContain('0012345678');
        expect(row.national_code_hash).toBe(blindIndex('0012345678'));

        const page = await as.page(`/patients/${row.id}`);
        expect(page.body.props.patient).toMatchObject({ national_code: '0012345678', notes: 'ترس از دندانپزشکی' });
        expect(page.body.props.patient.national_code_hash).toBeUndefined();

        const found = await as.json('/patients/search?q=0012345678');
        expect(found.body.map((p: { id: number }) => p.id)).toContain(row.id);
        const dup = await as.post('/patients', { first_name: 'دیگر', last_name: 'کسی', national_code: '0012345678' });
        expect(dup.status).toBe(422);
        expect(dup.body.errors.national_code).toBeTruthy();
    });

    it('records who opened a patient record', async () => {
        const id = await w.patient();
        const as = await w.as(w.assistant);
        expect((await as.page(`/patients/${id}`)).status).toBe(200);
        const log = await db().selectFrom('audit_logs').select(['user_id', 'clinic_id']).where('action', '=', 'patient.viewed').where('subject_id', '=', id).execute();
        expect(log).toEqual([{ user_id: w.assistant.id, clinic_id: w.clinicId }]);
    });

    it('audits a real opening once, not the partial reloads of the open record, and keeps them to the clinic (review 2026-11-15)', async () => {
        const id = await w.patient();
        const as = await w.as(w.owner);
        const views = async () => (await db().selectFrom('audit_logs').select('id').where('action', '=', 'patient.viewed').where('subject_id', '=', id).execute()).length;
        expect((await as.page(`/patients/${id}`)).status).toBe(200);
        expect(await views()).toBe(1);
        const ledger = await as.page(`/patients/${id}`).set('X-Inertia-Partial-Component', 'Patients/Show').set('X-Inertia-Partial-Data', 'ledger');
        expect(ledger.status).toBe(200);
        expect(Object.keys(ledger.body.props)).toEqual(expect.arrayContaining(['ledger']));
        expect(ledger.body.props.patient).toBeUndefined();
        const documents = await as.page(`/patients/${id}`).set('X-Inertia-Partial-Component', 'Patients/Show').set('X-Inertia-Partial-Data', 'documents,treatments');
        expect(documents.body.props.documents).toEqual([]);
        expect(await views()).toBe(1);
        expect((await as.page(`/patients/${id}`)).status).toBe(200);
        expect(await views()).toBe(2);
        const elsewhere = await w.patient(w.otherClinicId);
        expect((await as.page(`/patients/${elsewhere}`).set('X-Inertia-Partial-Component', 'Patients/Show').set('X-Inertia-Partial-Data', 'ledger')).status).toBe(404);
    });

    it('encrypts records written before encryption', async () => {
        const r = await db().insertInto('patients').values({ clinic_id: w.clinicId, first_name: 'قدیمی', last_name: 'بیمار', national_code: '1234567890', notes: 'یادداشت قدیمی' }).executeTakeFirstOrThrow();
        expect(await sealLegacyPatients()).toBeGreaterThanOrEqual(1);
        const row = await db().selectFrom('patients').selectAll().where('id', '=', Number(r.insertId)).executeTakeFirstOrThrow();
        expect(isSealed(row.national_code) && isSealed(row.notes)).toBe(true);
        expect(row.national_code_hash).toBe(blindIndex('1234567890'));
        expect(await sealLegacyPatients()).toBe(0);
    });

    it('keeps an encrypted medical history that raises alerts and needs a clinician review', async () => {
        const id = await w.patient(w.clinicId, 'رها');
        const reception = await w.as(w.reception);
        expect((await reception.put(`/patients/${id}/medical`, { answers: { bleeding: { yes: true, detail: 'وارفارین' }, nickel_allergy: { yes: false }, medications: { detail: '' } } })).status).toBe(303);
        const row = await db().selectFrom('patient_medical').selectAll().where('patient_id', '=', id).executeTakeFirstOrThrow();
        expect(isSealed(row.answers)).toBe(true);
        expect(row.answers).not.toContain('وارفارین');

        const page = await reception.page(`/patients/${id}`);
        expect(page.body.props.medical.alerts).toEqual([expect.objectContaining({ code: 'bleeding', severity: 'critical', detail: 'وارفارین' })]);
        expect(page.body.props.medical.complete).toBe(false);
        expect(page.body.props.medical.reviewed_at).toBeNull();
        const found = await reception.json('/patients/search?q=رها');
        expect(found.body[0].alerts[0].code).toBe('bleeding');

        // Only a clinician (or the owner) confirms the review; editing again clears it.
        expect((await reception.post(`/patients/${id}/medical/review`)).status).toBe(403);
        const owner = await w.as(w.owner);
        expect((await owner.post(`/patients/${id}/medical/review`)).status).toBe(303);
        expect((await db().selectFrom('patient_medical').select('reviewed_by').where('patient_id', '=', id).executeTakeFirstOrThrow()).reviewed_by).toBe(w.owner.id);
        await reception.put(`/patients/${id}/medical`, { answers: { bleeding: { yes: false } } });
        expect((await db().selectFrom('patient_medical').select('reviewed_at').where('patient_id', '=', id).executeTakeFirstOrThrow()).reviewed_at).toBeNull();
    });

    it('lets the clinic edit its question list', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post('/settings/medical-items', { code: 'asthma', label: 'آسم', kind: 'yes_no', severity: 'warn' })).status).toBe(303);
        expect((await owner.post('/settings/medical-items', { code: 'asthma', label: 'تکراری', kind: 'yes_no', severity: 'warn' })).status).toBe(422);
        const other = await db().selectFrom('medical_items').select('id').where('clinic_id', '=', w.otherClinicId).where('code', '=', 'asthma').executeTakeFirst();
        expect(other).toBeUndefined();
        expect((await (await w.as(w.reception)).post('/settings/medical-items', { code: 'x_y', label: 'نه', kind: 'text', severity: 'info' })).status).toBe(403);
    });
});
