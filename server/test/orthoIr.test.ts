import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { resetModuleCache } from '../src/domain/app/modules.js';
import { resetPackageCatalog } from '../src/domain/clinic/packages.js';
import { startFakeCore } from './fakeCore.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { zonedInstant } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

/** Ortho.ir's first-visit bookings into the clinic (decisions/0026, 0309), with modules from a fake Core. */
describe('Ortho.ir bookings', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string; signIn: boolean };
    const SECRET = 'whsec_' + 'a'.repeat(32);
    const base = { via: null, ends_at: null, pitch: '', plan: null, prices: [] };
    const setOrthoIr = (state: 'active' | 'not_for_residents') => {
        core.api.modules = [
            { ...base, key: 'app', label: 'اپلیکیشن', state: 'active' },
            { ...base, key: 'clinic', label: 'مطب کامل', state: 'active' },
            { ...base, key: 'ortho_ir', label: 'Ortho.ir', state },
        ];
        resetModuleCache();
    };
    let hookPath = '';
    const deliver = (appointment: object, secret = SECRET, path = hookPath) => {
        const raw = JSON.stringify({ event: 'appointment.updated', sentAt: new Date().toISOString(), appointment });
        const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');
        return request(w.app).post(path).set('content-type', 'application/json').set('x-ortho-signature', `sha256=${sig}`).send(raw);
    };
    const visit = (over: object = {}) => ({ id: 'appt-1', patientName: 'نرگس احمدی', phone: '09121234567', status: 'confirmed', slotStart: '2099-01-03T06:30:00.000Z', durationMinutes: 30, ...over });

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        resetPackageCatalog();
        await db().updateTable('users').set({ platform_sub: 'sub-owner' }).where('id', '=', w.owner.id).execute();
        await (await w.as(w.owner)).post('/settings/messaging/connect');
        setOrthoIr('active');
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        resetPackageCatalog();
        resetModuleCache();
        await core.close();
    });

    it('gives the owner an address and keeps the secret sealed', async () => {
        const owner = await w.as(w.owner);
        const page = await owner.page('/settings/ortho-ir');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('Settings/OrthoIr');
        expect(page.body.props.connection.connected).toBe(false);
        hookPath = new URL(page.body.props.connection.webhook_url).pathname;
        expect((await owner.put('/settings/ortho-ir', { webhook_secret: 'nope' })).status).toBe(422);
        expect((await owner.put('/settings/ortho-ir', { webhook_secret: SECRET, clinician_id: w.clinicianStaffId })).status).toBe(303);
        const row = await db().selectFrom('clinics').select('ortho_ir_webhook_secret').where('id', '=', w.clinicId).executeTakeFirstOrThrow();
        expect(row.ortho_ir_webhook_secret).not.toContain(SECRET);
        expect((await owner.page('/settings/ortho-ir')).body.props.connection.connected).toBe(true);
        expect((await (await w.as(w.reception)).page('/settings/ortho-ir')).status).toBe(403);
    });

    const at = (day: string, start: string) => zonedInstant(day, Number(start.slice(0, 2)) * 60 + Number(start.slice(3))).toISOString();
    const visitOf = async (externalId: string) => db().selectFrom('external_visits').selectAll().where('clinic_id', '=', w.clinicId).where('external_id', '=', externalId).executeTakeFirstOrThrow();
    const appointment = async (id: number | null) => db().selectFrom('appointments').selectAll().where('id', '=', id!).executeTakeFirstOrThrow();

    it('books a signed visit as a real consultation appointment through the booking core, once (decisions/0309)', async () => {
        expect((await deliver(visit(), 'whsec_wrong')).status).toBe(401);
        expect((await deliver(visit(), SECRET, '/hooks/ortho-ir/unknown')).status).toBe(404);
        const day = nextWeekday(2);
        const v1 = visit({ slotStart: at(day, '10:00'), deposit: { amount: 200000, currency: 'IRT', status: 'paid', refId: 'ZP-1' } });
        expect((await deliver(v1)).status).toBe(200);
        expect((await deliver(v1)).status).toBe(200);
        const leads = await db().selectFrom('leads').select(['id', 'name', 'mobile', 'source', 'status', 'external_ref', 'patient_id']).where('clinic_id', '=', w.clinicId).execute();
        expect(leads).toHaveLength(1);
        expect(leads[0]).toMatchObject({ name: 'نرگس احمدی', mobile: '09121234567', source: 'ortho_ir', status: 'booked', external_ref: 'ortho-ir:appt-1' });
        // The record is a consultee made for the lead (no file number), never another patient found by mobile.
        const patient = await db().selectFrom('patients').select(['first_name', 'last_name', 'mobile', 'file_no']).where('id', '=', leads[0].patient_id!).executeTakeFirstOrThrow();
        expect(patient).toEqual({ first_name: 'نرگس', last_name: 'احمدی', mobile: '09121234567', file_no: null });

        const row = await visitOf('appt-1');
        expect(row.block_id).toBeNull();
        expect(row.conflict).toBeNull();
        const appt = await appointment(row.appointment_id);
        expect(appt).toMatchObject({ patient_id: leads[0].patient_id, lead_id: leads[0].id, clinician_id: w.clinicianStaffId, status: 'confirmed', source: 'ortho_ir', appointment_type_id: await w.typeId('consult') });
        expect(appt.starts_at.toISOString()).toBe(at(day, '10:00'));
        expect(await db().selectFrom('appointments').select('id').where('clinic_id', '=', w.clinicId).execute()).toHaveLength(1);
        expect(await db().selectFrom('schedule_blocks').select('id').where('clinic_id', '=', w.clinicId).execute()).toHaveLength(0);
        const events = await db().selectFrom('domain_events').select('type').where('subject_id', '=', appt.id).where('type', '=', 'appointment.booked').execute();
        expect(events).toHaveLength(1);

        // The deposit paid there is a credit on that appointment, in rials, written once.
        const pays = await db().selectFrom('payments').select(['amount', 'method', 'status', 'appointment_id', 'ref_id']).where('clinic_id', '=', w.clinicId).execute();
        expect(pays).toEqual([{ amount: 2_000_000, method: 'ortho_ir', status: 'paid', appointment_id: appt.id, ref_id: 'ZP-1' }]);
        const ledger = await db().selectFrom('patient_ledger').select(['kind', 'effect']).where('patient_id', '=', appt.patient_id).execute();
        expect(ledger).toEqual([{ kind: 'payment', effect: -2_000_000 }]);

        // Moved there: the appointment moves through the booking core and keeps its deposit.
        await deliver({ ...v1, slotStart: at(day, '11:00') }).expect(200);
        const moved = await visitOf('appt-1');
        expect(moved.appointment_id).not.toBe(appt.id);
        const now = await appointment(moved.appointment_id);
        expect(now).toMatchObject({ status: 'confirmed', source: 'ortho_ir', rescheduled_from_id: appt.id });
        expect(now.starts_at.toISOString()).toBe(at(day, '11:00'));
        expect((await appointment(appt.id)).status).toBe('cancelled_by_patient');
        expect((await db().selectFrom('payments').select('appointment_id').where('method', '=', 'ortho_ir').executeTakeFirstOrThrow()).appointment_id).toBe(now.id);

        // Cancelled there: the appointment is cancelled and the lead closes with Ortho.ir's reason.
        await deliver({ ...v1, slotStart: at(day, '11:00'), status: 'cancelled', deposit: { amount: 200000, currency: 'IRT', status: 'refunded', refId: 'ZP-1' } }).expect(200);
        expect((await appointment(now.id)).status).toBe('cancelled_by_patient');
        expect(await db().selectFrom('leads').select(['status', 'outcome_reason', 'outcome_note']).where('id', '=', leads[0].id).executeTakeFirstOrThrow()).toEqual({ status: 'lost', outcome_reason: 'other', outcome_note: 'لغو در ارتو' });
        // Ortho.ir gave the deposit back: finance is asked once to write it in the ledger.
        await deliver({ ...v1, slotStart: at(day, '11:00'), status: 'cancelled', deposit: { amount: 200000, currency: 'IRT', status: 'refunded', refId: 'ZP-1' } }).expect(200);
        expect(await db().selectFrom('tasks').select(['assignee_role as role', 'title']).where('clinic_id', '=', w.clinicId).where('source_ref', 'like', 'ortho-ir:%:deposit-return').execute()).toEqual([{ role: 'finance', title: 'بیعانهٔ ارتو به بیمار برگشت' }]);
        const audits = await db().selectFrom('audit_logs').select('data').where('action', '=', 'ortho_ir.visit').execute();
        expect(JSON.stringify(audits)).not.toContain('نرگس');
    });

    it('never books over the calendar: a clash is a task for reception and the lead is not «نوبت گرفت»', async () => {
        const day = nextWeekday(3);
        const desk = await w.user(w.reception);
        await bookAppointment(desk, { patient_id: await w.patient(), appointment_type_id: await w.typeId('consult'), day, start: '10:00', clinician_id: w.clinicianStaffId });
        await deliver(visit({ id: 'appt-clash', patientName: 'سمانه نیکو', phone: '09127778888', slotStart: at(day, '10:00') })).expect(200);
        const row = await visitOf('appt-clash');
        expect(row.appointment_id).toBeNull();
        expect(row.conflict).toBeTruthy();
        expect((await db().selectFrom('leads').select('status').where('id', '=', row.lead_id!).executeTakeFirstOrThrow()).status).toBe('new');
        // Nothing half-made: no record for the lead while the booking failed.
        expect((await db().selectFrom('leads').select('patient_id').where('id', '=', row.lead_id!).executeTakeFirstOrThrow()).patient_id).toBeNull();
        const task = () => db().selectFrom('tasks').select(['assignee_role as role', 'title', 'lead_id', 'status']).where('source_ref', '=', `ortho-ir:${row.id}:unbooked`).execute();
        expect(await task()).toEqual([{ role: 'reception', title: 'نوبت ارتو در تقویم ثبت نشد', lead_id: row.lead_id, status: 'open' }]);

        // Ortho.ir moves it to a free time: booked, and the task is done.
        await deliver(visit({ id: 'appt-clash', patientName: 'سمانه نیکو', phone: '09127778888', slotStart: at(day, '12:00') })).expect(200);
        const booked = await visitOf('appt-clash');
        expect(booked.appointment_id).not.toBeNull();
        expect(booked.conflict).toBeNull();
        expect((await task())[0].status).toBe('done');
        expect((await db().selectFrom('leads').select('status').where('id', '=', row.lead_id!).executeTakeFirstOrThrow()).status).toBe('booked');
    });

    it('keeps a block from before 0309 readable until the visit changes, then books it instead', async () => {
        const day = nextWeekday(2);
        const startsAt = new Date(at(day, '12:00'));
        const block = await db().insertInto('schedule_blocks').values({ clinic_id: w.clinicId, owner_type: 'staff', owner_id: w.clinicianStaffId, starts_at: startsAt, ends_at: new Date(startsAt.getTime() + 30 * 60_000), reason: 'مشاورهٔ اول از ارتو: لیلا', created_by: null }).executeTakeFirstOrThrow();
        const lead = await db().insertInto('leads').values({ clinic_id: w.clinicId, name: 'لیلا کامی', mobile: '09124443333', source: 'ortho_ir', interest: 'مشاورهٔ اول (ارتو)', status: 'booked', external_ref: 'ortho-ir:appt-old' }).executeTakeFirstOrThrow();
        await db().insertInto('external_visits').values({ clinic_id: w.clinicId, source: 'ortho_ir', external_id: 'appt-old', name: 'لیلا کامی', phone: '09124443333', starts_at: startsAt, ends_at: new Date(startsAt.getTime() + 30 * 60_000), status: 'confirmed', lead_id: Number(lead.insertId), block_id: Number(block.insertId) }).execute();
        const list = (await (await w.as(w.owner)).page('/settings/ortho-ir')).body.props.visits;
        expect(list.find((v: { name: string }) => v.name === 'لیلا کامی')).toMatchObject({ block_id: Number(block.insertId), appointment_id: null });

        await deliver(visit({ id: 'appt-old', patientName: 'لیلا کامی', phone: '09124443333', slotStart: at(day, '12:00') })).expect(200);
        const row = await visitOf('appt-old');
        expect(row.conflict).toBeNull();
        expect(row.block_id).toBeNull();
        expect(await db().selectFrom('schedule_blocks').select('id').where('id', '=', Number(block.insertId)).execute()).toHaveLength(0);
        expect((await appointment(row.appointment_id)).starts_at.toISOString()).toBe(at(day, '12:00'));
    });

    it('asks reception when no clinician is chosen or Ortho.ir sent no time', async () => {
        await deliver(visit({ id: 'appt-untimed', patientName: 'رضا', phone: '09126665555', status: 'requested', slotStart: null, preferredDate: '2099-01-05' })).expect(200);
        const untimed = await visitOf('appt-untimed');
        expect(untimed.appointment_id).toBeNull();
        expect(untimed.conflict).toContain('2099-01-05');
        await db().updateTable('clinics').set({ ortho_ir_clinician_id: null }).where('id', '=', w.clinicId).execute();
        await deliver(visit({ id: 'appt-nodoc', patientName: 'رضا', phone: '09126665555', slotStart: at(nextWeekday(2), '13:00') })).expect(200);
        expect((await visitOf('appt-nodoc')).conflict).toContain('پزشک');
        await db().updateTable('clinics').set({ ortho_ir_clinician_id: w.clinicianStaffId }).where('id', '=', w.clinicId).execute();
    });

    it('joins an open lead with the same mobile and keeps nothing without the module', async () => {
        const desk = await w.as(w.reception);
        await desk.post('/leads', { name: 'کاوه', mobile: '09125556666', source: 'phone' });
        await deliver(visit({ id: 'appt-2', patientName: 'کاوه رضایی', phone: '09125556666' })).expect(200);
        const rows = await db().selectFrom('leads').select(['external_ref', 'source']).where('mobile', '=', '09125556666').execute();
        expect(rows).toEqual([{ external_ref: 'ortho-ir:appt-2', source: 'phone' }]);

        setOrthoIr('not_for_residents');
        const r = await deliver(visit({ id: 'appt-3' }));
        expect(r.body).toEqual({ ok: true, kept: false });
        expect(await db().selectFrom('external_visits').select('id').where('external_id', '=', 'appt-3').execute()).toHaveLength(0);
        expect((await (await w.as(w.owner)).page('/settings/ortho-ir')).status).toBe(403);
        setOrthoIr('active');
    });
});
