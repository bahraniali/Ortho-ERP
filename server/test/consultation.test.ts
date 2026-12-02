import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { consultationOf, consultQuote, consultTypesForLead, saveConsultation } from '../src/domain/crm/consultation.js';
import { creditableConsultFees, creditConsultFees } from '../src/domain/crm/consultFeeCredit.js';
import { convertLead, createLead } from '../src/domain/crm/leads.js';
import { depositPlan, depositToken, depositView, startDepositPayment, takeDeposit } from '../src/domain/payments/consultDeposit.js';
import { balance } from '../src/domain/payments/gate.js';
import { missingConsulteeDocs } from '../src/domain/patients/consulteeDocs.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { bookAppointment, bookAsPatient, changeStatus, completeVisit, rescheduleAppointment } from '../src/domain/scheduling/booking.js';
import { ValidationError } from '../src/lib/errors.js';
import { nextWeekday, World } from './world.js';

/** «مشاورهٔ این درمان» (decisions/0308): each treatment's consultation visit, fee and documents; deposit; fee credit. */
describe('consultation per treatment', () => {
    let w: World;
    let aligner: number;
    let fixed: number;
    let implantType: number;
    let mobile = 9125553000;
    const errors = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    /** A lead asking about these treatments, with its light record; returns the patient and lead. */
    const consultee = async (services: number[]) => {
        const desk = await w.user(w.reception);
        const lead = await createLead(desk, { name: 'متقاضی مشاوره', mobile: `0${++mobile}`, service_ids: services });
        return { patient: await convertLead(desk, lead, {}), lead };
    };
    const notices = async (patientId: number, kind: string) => db().selectFrom('patient_notices').select(['text', 'notice_key']).where('patient_id', '=', patientId).where('kind', '=', kind).execute();
    let week = 0;
    /** A free morning: each booking on a Saturday of its own. */
    const nextSlot = () => ({ day: nextWeekday(6, 2 + 7 * week++), start: '09:00' });

    beforeAll(async () => {
        w = await World.build();
        aligner = await w.serviceId('ortho_aligner');
        fixed = await w.serviceId('ortho_fixed');
        const t = await db().insertInto('appointment_types').values({ clinic_id: w.clinicId, code: 'consult_long', name: 'مشاورهٔ مفصل', duration_min: 45, fee: 3_000_000 }).executeTakeFirstOrThrow();
        implantType = Number(t.insertId);
        // A wallet, so messages queue (the worker sends them through Core).
        await db().updateTable('clinics').set({ core_account_id: 'acc-consult' }).where('id', '=', w.clinicId).execute();
        // The clinic's default for consultations without settings (World switches it off for other tests).
        await setPolicy(w.clinicId, 'clinic', 0, 'consultee.documents', { mode: 'block', kinds: ['opg'] }, w.owner.id);
    });

    it('saves a treatment’s consultation, checks it, and goes back to the clinic’s defaults', async () => {
        const owner = await w.user(w.owner);
        expect(await consultationOf(w.clinicId, aligner)).toBeNull();
        expect(await errors(saveConsultation(owner, aligner, { documents: ['no_such_kind'] }))).toHaveProperty('documents');
        expect(await errors(saveConsultation(owner, aligner, { appointment_type_id: await w.typeId('consult', w.otherClinicId) }))).toHaveProperty('appointment_type_id');
        await expect(saveConsultation(owner, await w.serviceId('ortho_aligner', w.otherClinicId), { documents: [] })).rejects.toMatchObject({ status: 404 });
        await saveConsultation(owner, aligner, { appointment_type_id: implantType, fee: '5000000', documents: ['cbct', 'opg'] });
        expect(await consultationOf(w.clinicId, aligner)).toEqual({ appointment_type_id: implantType, fee: 5_000_000, documents: ['cbct', 'opg'] });
        await saveConsultation(owner, fixed, { documents: [] });
        await saveConsultation(owner, fixed, null);
        expect(await consultationOf(w.clinicId, fixed)).toBeNull();
        // The treatment without documents: its consultation needs none, unlike the clinic's default OPG.
        await saveConsultation(owner, fixed, { fee: '', documents: [] });
        expect(await consultationOf(w.clinicId, fixed)).toEqual({ appointment_type_id: null, fee: null, documents: [] });
    });

    it('takes the documents, visit and fee from the treatments a lead asks about', async () => {
        const one = await consultee([aligner]);
        const none = await consultee([fixed]);
        const both = await consultee([aligner, fixed]);
        const asked = await consultee([]);
        const q = await consultQuote(db(), w.clinicId, one.patient, implantType);
        expect(q).toMatchObject({ consultation: true, fee: 5_000_000, feeOverride: 5_000_000 });
        expect(q.missing).toHaveLength(2);
        expect((await consultQuote(db(), w.clinicId, none.patient, await w.typeId('consult'))).missing).toEqual([]);
        expect((await consultQuote(db(), w.clinicId, both.patient, implantType)).missing).toHaveLength(2);
        // No treatment asked: the clinic's policy (an OPG), and the type's own fee.
        expect(await consultQuote(db(), w.clinicId, asked.patient, implantType)).toMatchObject({ fee: 3_000_000, feeOverride: null, missing: ['OPG'] });
        expect((await consultQuote(db(), w.clinicId, one.patient, await w.typeId('adjustment'))).consultation).toBe(false);
        // Check-in asks for the same documents.
        const docs = await missingConsulteeDocs(w.clinicId, [one.patient, none.patient]);
        expect(docs.missing.get(one.patient)).toHaveLength(2);
        expect(docs.missing.has(none.patient)).toBe(false);
        // «نوبت مشاوره» on the lead opens on the treatment's visit.
        expect((await consultTypesForLead(w.clinicId, one.lead))[0].id).toBe(implantType);
        expect((await consultTypesForLead(w.clinicId, none.lead))[0].id).toBe(await w.typeId('consult'));
    });

    it('warns at booking, asks the patient once by message, and keeps the quoted fee through a move and the charge', async () => {
        const desk = await w.user(w.reception);
        const { patient, lead } = await consultee([aligner]);
        const { day, start } = nextSlot();
        const r = await bookAppointment(desk, { patient_id: patient, appointment_type_id: implantType, day, start });
        expect(r.warnings.join(' ')).toMatch(/CBCT|OPG/);
        expect((await db().selectFrom('leads').select('status').where('id', '=', lead).executeTakeFirstOrThrow()).status).toBe('booked');
        expect((await db().selectFrom('appointments').select('fee').where('id', '=', r.id).executeTakeFirstOrThrow()).fee).toBe(5_000_000);
        const sent = await notices(patient, 'consult_docs');
        expect(sent).toHaveLength(1);
        expect(sent[0].text).toMatch(/همراه بیاورید/);

        // A later change of the treatment's fee does not touch the booked visit; a move keeps it.
        await saveConsultation(await w.user(w.owner), aligner, { appointment_type_id: implantType, fee: 6_000_000, documents: ['cbct', 'opg'] });
        const moved = await rescheduleAppointment(desk, r.id, nextSlot());
        expect((await balance(db(), moved)).fee).toBe(5_000_000);
        expect(await notices(patient, 'consult_docs')).toHaveLength(1);
        await completeVisit(desk, moved);
        const charge = await db().selectFrom('patient_ledger').select('amount').where('ref', '=', `appointment:${moved}`).executeTakeFirstOrThrow();
        expect(Number(charge.amount)).toBe(5_000_000);
    });

    it('blocks a booking without the documents when the clinic says so, past it only with a reason', async () => {
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.documents_booking', 'block', w.owner.id);
        const desk = await w.user(w.reception);
        const { patient } = await consultee([aligner]);
        const at = nextSlot();
        expect(await errors(bookAppointment(desk, { patient_id: patient, appointment_type_id: implantType, ...at }))).toHaveProperty('override_reason');
        const p = await db().selectFrom('patients').select('mobile').where('id', '=', patient).executeTakeFirstOrThrow();
        expect(await errors(bookAsPatient({ kind: 'patient', clinicId: w.clinicId, mobile: p.mobile! }, { patient_id: patient, appointment_type_id: implantType, ...at }))).toHaveProperty('start');
        const r = await bookAppointment(desk, { patient_id: patient, appointment_type_id: implantType, ...at, override_reason: 'تلفنی گفت عکس دارد' });
        const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'appointment.override').where('subject_id', '=', r.id).executeTakeFirstOrThrow();
        expect(readJson<{ kinds: string[] }>(audit.data, { kinds: [] }).kinds).toContain('document');
        // A treatment that needs nothing books without a word.
        const free = await consultee([fixed]);
        expect((await bookAppointment(desk, { patient_id: free.patient, appointment_type_id: await w.typeId('consult'), ...nextSlot() })).warnings).toEqual([]);
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.documents_booking', 'warn', w.owner.id);
    });

    it('takes a deposit at the desk or by link as the clinic’s policy says', async () => {
        const desk = await w.user(w.reception);
        const { patient } = await consultee([aligner]);
        const visit = { patient_id: patient, appointment_type_id: implantType };
        // Off by default: nothing is asked.
        expect(await depositPlan(desk, { ...visit, deposit: 'now' })).toBeNull();
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.deposit', { mode: 'required', percent: 50 }, w.owner.id);
        expect(await errors(depositPlan(desk, visit))).toHaveProperty('deposit');
        const assistant = await w.user(w.assistant);
        expect(await errors(depositPlan(assistant, { ...visit, deposit: 'now' }))).toHaveProperty('deposit');

        const now = await depositPlan(desk, { ...visit, deposit: 'now', deposit_method: 'pos' });
        expect(now).toEqual({ choice: 'now', method: 'pos', amount: 3_000_000 });
        const a = await bookAppointment(desk, { ...visit, ...nextSlot() });
        expect(await takeDeposit(desk, a.id, now!)).toMatch(/دریافت شد/);
        expect(await balance(db(), a.id)).toMatchObject({ fee: 6_000_000, paid: 3_000_000 });
        // The deposit is a credit until the visit: no charge yet.
        expect(await db().selectFrom('patient_ledger').select('id').where('ref', '=', `appointment:${a.id}`).executeTakeFirst()).toBeUndefined();

        const other = await consultee([aligner]);
        const link = await depositPlan(desk, { patient_id: other.patient, appointment_type_id: implantType, deposit: 'link' });
        const b = await bookAppointment(desk, { patient_id: other.patient, appointment_type_id: implantType, ...nextSlot() });
        expect(await takeDeposit(desk, b.id, link!)).toMatch(/فرستاده شد/);
        const sms = await notices(other.patient, 'consult_deposit');
        expect(sms[0].text).toContain(`/d/${depositToken(b.id)}`);
        const view = await depositView(depositToken(b.id));
        expect(view).toMatchObject({ due: 3_000_000, payable: true });
        await expect(depositView(`${b.id}.forged`)).rejects.toMatchObject({ status: 404 });
        expect(await startDepositPayment(depositToken(b.id), 'http://localhost/portal/pay/callback')).toMatch(/^http/);
        const pending = await db().selectFrom('payments').select(['amount', 'status', 'return_url']).where('appointment_id', '=', b.id).executeTakeFirstOrThrow();
        expect(pending).toMatchObject({ amount: 3_000_000, status: 'pending' });
        expect(pending.return_url).toContain(`/d/${depositToken(b.id)}`);
        // A cancelled visit's link pays nothing.
        await changeStatus(desk, b.id, 'cancelled_by_clinic', 'بیمار منصرف شد');
        expect((await depositView(depositToken(b.id))).payable).toBe(false);
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.deposit', { mode: 'off', percent: 100 }, w.owner.id);
    });

    it('answers the booking form, books with a deposit, saves a treatment’s consultation and opens the deposit page over HTTP', async () => {
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.deposit', { mode: 'optional', percent: 100 }, w.owner.id);
        const desk = await w.as(w.reception);
        const { patient } = await consultee([aligner]);
        const q = await desk.json(`/appointments/consultation.json?patient=${patient}&type=${implantType}`).expect(200);
        expect(q.body).toMatchObject({ consultation: true, fee: 6_000_000, documents_mode: 'warn', deposit: { mode: 'optional', amount: 6_000_000, link: true, now: true } });
        expect(q.body.missing).toHaveLength(2);
        expect((await desk.json(`/appointments/consultation.json?patient=${patient}&type=${await w.typeId('consult', w.otherClinicId)}`)).status).toBe(404);

        await desk.post('/appointments', { patient_id: patient, appointment_type_id: implantType, ...nextSlot(), deposit: 'now', deposit_method: 'cash' }).expect((r) => expect([302, 303]).toContain(r.status));
        const a = await db().selectFrom('appointments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(await balance(db(), a.id)).toMatchObject({ paid: 6_000_000 });

        const page = await (await w.as(w.owner)).page(`/d/${depositToken(a.id)}`).expect(200);
        expect(page.body).toMatchObject({ component: 'Portal/Deposit', props: { due: 0, payable: false } });
        expect((await (await w.as(w.owner)).get(`/d/${a.id}.forged`)).status).toBe(404);

        const owner = await w.as(w.owner);
        await owner.put(`/services/${fixed}/consultation`, { appointment_type_id: implantType, fee: 1_000_000, documents: ['photos'] }).expect((r) => expect([302, 303]).toContain(r.status));
        expect(await consultationOf(w.clinicId, fixed)).toEqual({ appointment_type_id: implantType, fee: 1_000_000, documents: ['photos'] });
        await owner.put(`/services/${fixed}/consultation`, { reset: true });
        expect(await consultationOf(w.clinicId, fixed)).toBeNull();
        expect((await desk.put(`/services/${fixed}/consultation`, { reset: true })).status).toBe(403);
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.deposit', { mode: 'off', percent: 100 }, w.owner.id);
    });

    it('takes a paid consultation fee off the first activated treatment only when the clinic says so, once', async () => {
        const desk = await w.user(w.reception);
        const { patient } = await consultee([fixed]);
        const a = await bookAppointment(desk, { patient_id: patient, appointment_type_id: implantType, ...nextSlot() });
        await takeDeposit(desk, a.id, { choice: 'now', method: 'cash', amount: 3_000_000 });
        await completeVisit(desk, a.id);
        expect(await creditableConsultFees(db(), w.clinicId, patient)).toEqual([]);
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.fee_credit', 'on', w.owner.id);
        expect(await creditableConsultFees(db(), w.clinicId, patient)).toEqual([{ appointmentId: a.id, amount: 3_000_000 }]);
        // The activation itself is the treatment file's (decisions/0305); a bare treatment row stands in for it here.
        const version = await db().selectFrom('service_versions').select('id').where('service_id', '=', fixed).orderBy('id', 'desc').executeTakeFirstOrThrow();
        const treatment = Number((await db().insertInto('patient_treatments').values({ clinic_id: w.clinicId, patient_id: patient, service_id: fixed, service_version_id: version.id, form_data: '{}' }).executeTakeFirstOrThrow()).insertId);
        const credit = () => transaction((tx) => creditConsultFees(tx, { clinicId: w.clinicId, patientId: patient, treatmentId: treatment, actor: w.owner.id }));
        expect(await credit()).toBe(3_000_000);
        expect(await credit()).toBe(0);
        const row = await db().selectFrom('patient_ledger').select(['kind', 'amount', 'treatment_id']).where('ref', '=', `consult_credit:${a.id}`).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ kind: 'discount', treatment_id: treatment });
        await setPolicy(w.clinicId, 'clinic', 0, 'consult.fee_credit', 'off', w.owner.id);
    });
});
