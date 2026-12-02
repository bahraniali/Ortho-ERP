import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { db } from '../src/db/index.js';
import { setPolicy, policy } from '../src/domain/policies/policies.js';
import { lastLoggedCode } from '../src/domain/identity/sms.js';
import { createApp } from '../src/http/app.js';
import { freshDatabase, nextWeekday, World, xsrf } from './world.js';

describe('first install', () => {
    it('sends a fresh server to the installer, creates the first clinic, then closes the installer', async () => {
        await freshDatabase();
        const app = createApp();
        const agent = request.agent(app);
        const home = await agent.get('/');
        expect(home.status).toBe(302);
        expect(home.headers.location).toBe('/install');
        await agent.get('/install').expect(200);
        const bad = await agent.post('/install').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ clinic_name: 'مطب', owner_name: 'دکتر', owner_mobile: '123' });
        expect(bad.status).toBe(422);
        expect(bad.body.errors.owner_mobile).toBeTruthy();
        const form = { clinic_name: 'مطب لبخند', owner_name: 'دکتر سارا', owner_mobile: '۰۹۱۲۱۲۳۴۵۶۷', owner_is_clinician: true };
        const noPassword = await agent.post('/install').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send(form);
        expect(noPassword.body.errors.owner_password).toBeTruthy();
        const mismatch = await agent.post('/install').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ ...form, owner_password: 'lab-smile-2026', owner_password_confirm: 'lab-smile-2027' });
        expect(mismatch.body.errors.owner_password_confirm).toBeTruthy();
        const ok = await agent.post('/install').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ ...form, owner_password: 'lab-smile-2026', owner_password_confirm: 'lab-smile-2026' });
        expect([302, 303]).toContain(ok.status);
        const user = await db().selectFrom('users').select(['mobile', 'is_platform_admin']).executeTakeFirstOrThrow();
        expect(user).toEqual({ mobile: '09121234567', is_platform_admin: 1 });
        const types = await db().selectFrom('appointment_types').select('code').execute();
        expect(types).toHaveLength(10);
        await agent.get('/install').expect(404);
        expect((await agent.get('/')).headers.location).toBe('/login');
        // The owner signs in with the password; no SMS involved.
        const login = await agent.post('/login/password').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: '09121234567', password: 'lab-smile-2026' });
        expect([302, 303]).toContain(login.status);
        expect((await agent.get('/').set('X-Inertia', 'true')).body.component).toBe('Dashboard');
    });
});

describe('signed-in staff', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('signs in with a one-time code and refuses a wrong one', async () => {
        const agent = request.agent(w.app);
        await agent.get('/login').expect(200);
        await agent.post('/login/code').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: '09120000002' });
        const wrong = await agent.post('/login').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: '09120000002', code: '00000' });
        expect(wrong.status).toBe(422);
        const ok = await agent.post('/login').set('X-XSRF-TOKEN', xsrf(agent)).set('Accept', 'application/json').send({ mobile: '09120000002', code: lastLoggedCode.get('09120000002') });
        expect([302, 303]).toContain(ok.status);
        const page = await agent.get('/').set('X-Inertia', 'true');
        expect(page.body.component).toBe('Dashboard');
        expect(page.body.props.auth.clinic.role).toBe('reception');
    });

    it('rejects a post without the CSRF token', async () => {
        const agent = request.agent(w.app);
        await agent.get('/login');
        const r = await agent.post('/login/code').set('Accept', 'application/json').send({ mobile: '09120000002' });
        expect(r.status).toBe(419);
    });

    it('renders every staff page for the owner', async () => {
        const as = await w.as(w.owner);
        const patient = await w.patient();
        const service = await w.serviceId('ortho_fixed');
        const process = (await db().selectFrom('process_definitions').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', 'ortho_fixed').executeTakeFirstOrThrow()).id;
        const pages: Array<[string, string]> = [
            ['/', 'Dashboard'],
            ['/patients', 'Patients/Index'],
            ['/patients/create', 'Patients/Form'],
            [`/patients/${patient}`, 'Patients/Show'],
            [`/patients/${patient}/edit`, 'Patients/Form'],
            ['/calendar', 'Calendar'],
            ['/tasks', 'Tasks/Index'],
            ['/services', 'Services/Index'],
            [`/services/${service}`, 'Services/Edit'],
            ['/processes', 'Processes/Index'],
            [`/processes/${process}`, 'Processes/Edit'],
            ['/settings/clinic', 'Settings/Clinic'],
            ['/settings/staff', 'Settings/Staff'],
            ['/settings/schedule', 'Settings/Schedule'],
            ['/settings/appointment-types', 'Settings/AppointmentTypes'],
            ['/settings/policies', 'Settings/Policies'],
            ['/settings/medical', 'Settings/Medical'],
            ['/payments', 'Payments'],
            ['/settings', 'Settings/Index'],
        ];
        for (const [url, component] of pages) {
            const r = await as.page(url);
            expect(r.status, url).toBe(200);
            expect(r.body.component, url).toBe(component);
        }
    });

    it('limits each role to its work', async () => {
        const assistant = await w.as(w.assistant);
        const patient = await w.patient();
        const booking = { patient_id: patient, appointment_type_id: await w.typeId('consult'), day: nextWeekday(6), start: '09:00' };
        expect((await assistant.post('/appointments', booking)).status).toBe(403);
        expect((await assistant.page('/settings/policies')).status).toBe(403);
        expect((await assistant.page(`/patients/${patient}`)).status).toBe(200);
        const finance = await w.as(w.finance);
        expect((await finance.page('/patients/create')).status).toBe(403);
        expect((await finance.page('/processes')).status).toBe(403);
        const reception = await w.as(w.reception);
        const r = await reception.post('/appointments', booking);
        expect([302, 303]).toContain(r.status);
    });

    it('keeps clinics apart', async () => {
        const patientA = await w.patient();
        const other = await w.as(w.otherOwner);
        expect((await other.page(`/patients/${patientA}`)).status).toBe(404);
        const list = await other.page('/patients');
        expect(list.body.props.patients.data.some((p: { id: number }) => p.id === patientA)).toBe(false);
        const booking = await other.post('/appointments', { patient_id: patientA, appointment_type_id: await w.typeId('consult', w.otherClinicId), day: nextWeekday(6), start: '10:00' });
        expect(booking.status).toBe(422);
        expect(booking.body.errors.patient_id).toBeTruthy();
        const typeA = await w.typeId('consult');
        expect((await other.put(`/settings/appointment-types/${typeA}`, { code: 'consult', name: 'هک', duration_min: 5 })).status).toBe(404);
        const search = await other.json('/patients/search?q=مینا');
        expect(search.body).toEqual([]);
    });

    it('switches between clinics for a person who works in both', async () => {
        const owner = await w.user(w.otherOwner, w.otherClinicId);
        const { addStaff } = await import('../src/domain/clinic/setup.js');
        await addStaff(owner, { name: 'reception', mobile: w.reception.mobile, role: 'reception' });
        const as = await w.as(w.reception);
        const before = await as.page('/');
        expect(before.body.props.auth.memberships).toHaveLength(2);
        const r = await as.post('/clinic/switch', { clinic_id: w.otherClinicId });
        expect([302, 303]).toContain(r.status);
        const after = await as.page('/');
        expect(after.body.props.auth.clinic.id).toBe(w.otherClinicId);
        expect((await as.post('/clinic/switch', { clinic_id: 99999 })).status).toBe(403);
    });

    it('lets the owner set policies per clinic, validated, without touching other clinics', async () => {
        const as = await w.as(w.owner);
        expect((await as.put('/settings/policies', { key: 'cancel.patient', value: { mode: 'until', hours: 24, max_reschedules: 1 } })).status).toBe(303);
        expect(await policy(w.clinicId, 'cancel.patient')).toEqual({ mode: 'until', hours: 24, max_reschedules: 1 });
        expect(await policy(w.otherClinicId, 'cancel.patient')).toEqual({ mode: 'until', hours: 48, max_reschedules: 2 });
        expect((await as.put('/settings/policies', { key: 'booking.hold_minutes', value: 500 })).status).toBe(422);
        expect((await as.put('/settings/policies', { key: 'no.such', value: 1 })).status).toBe(422);
        // A service-level value wins over the clinic's.
        const service = await w.serviceId('ortho_fixed');
        await setPolicy(w.clinicId, 'service', service, 'payment.gate', { mode: 'immediate', deadline_hours: 0 }, w.owner.id);
        expect((await policy(w.clinicId, 'payment.gate', { serviceId: service })).mode).toBe('immediate');
        expect((await policy(w.clinicId, 'payment.gate')).mode).toBe('deadline');
    });

    it('answers free times as JSON for the booking form', async () => {
        const as = await w.as(w.owner);
        const day = nextWeekday(6, 9);
        const r = await as.json(`/calendar/slots?type=${await w.typeId('adjustment')}&from=${day}&to=${day}`);
        expect(r.status).toBe(200);
        expect(r.body[0].slots[0]).toMatchObject({ start: 540 });
    });

    it('simulates a draft process graph as JSON', async () => {
        const as = await w.as(w.owner);
        const row = await db().selectFrom('process_definitions as d').innerJoin('process_versions as v', 'v.id', 'd.current_version_id').select('v.graph').where('d.clinic_id', '=', w.clinicId).where('d.code', '=', 'ortho_fixed').executeTakeFirstOrThrow();
        const graph = typeof row.graph === 'string' ? JSON.parse(row.graph) : row.graph;
        const r = await as.post('/processes/simulate', { graph, repeat: 2 });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body[0]).toMatchObject({ key: 'contract' });
    });
});
