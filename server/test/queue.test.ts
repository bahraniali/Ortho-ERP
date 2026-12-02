import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { loadAuthUser } from '../src/domain/identity/users.js';
import { callDoctor, doctorQueue, finishCall, startCall, withdrawCall } from '../src/domain/visits/queue.js';
import { seatVisit, unseatVisit } from '../src/domain/visits/units.js';
import { endVisit, startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** The doctor's queue (decisions/0052). */
describe('doctor queue', () => {
    let w: World;
    let chairs: number[];
    let secondDoctor: { userId: number; staffId: number };
    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        for (const name of ['یونیت ۱', 'یونیت ۲', 'یونیت ۳', 'یونیت ۴', 'یونیت ۵']) await (await w.as(w.owner)).post('/settings/resources', { kind: 'chair', name });
        chairs = (await db().selectFrom('resources').select('id').where('clinic_id', '=', w.clinicId).where('is_active', '=', 1).orderBy('id').execute()).map((r) => r.id);
        await addStaff(owner, { name: 'دکتر رضا کریمی', mobile: '09120000005', role: 'clinician', is_clinician: true });
        const s = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.id as user_id']).where('u.mobile', '=', '09120000005').executeTakeFirstOrThrow();
        secondDoctor = { userId: s.user_id, staffId: s.id };
    });

    const errors = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    let nextChair = 0;
    const seated = async (kind: 'walk_in' | 'emergency' = 'walk_in') => {
        const reception = await w.user(w.reception);
        const visit = await startWalkIn(reception, { patient_id: await w.patient(), kind, reason: kind === 'emergency' ? 'سیم' : null });
        await seatVisit(reception, visit, chairs[nextChair++ % chairs.length]);
        return visit;
    };
    const second = async () => (await loadAuthUser(secondDoctor.userId, w.clinicId))!;

    it('calls the doctor only to a seated visit, once at a time', async () => {
        const assistant = await w.user(w.assistant);
        const waiting = await startWalkIn(await w.user(w.reception), { patient_id: await w.patient(), kind: 'walk_in' });
        expect((await errors(callDoctor(assistant, waiting, {}))).visit).toMatch(/یونیت/);
        await seatVisit(assistant, waiting, chairs[4]);
        const call = await callDoctor(assistant, waiting, { note: 'سیم‌ها بسته شد' });
        expect((await errors(callDoctor(assistant, waiting, {}))).visit).toMatch(/صدا زده/);
        await withdrawCall(assistant, call);
        await endVisit(await w.user(w.reception), waiting, {});
    });

    it('orders emergencies first, then by calling time', async () => {
        const assistant = await w.user(w.assistant);
        const first = await seated();
        const later = await seated();
        const urgent = await seated('emergency');
        for (const v of [first, later, urgent]) await callDoctor(assistant, v, {});
        expect((await doctorQueue(w.clinicId)).map((q) => q.visit_id)).toEqual([urgent, first, later]);
        expect((await doctorQueue(w.clinicId))[0]).toMatchObject({ emergency: true, status: 'waiting', unit: expect.any(String) });
        for (const v of [first, later, urgent]) await endVisit(await w.user(w.reception), v, {});
        expect(await doctorQueue(w.clinicId)).toEqual([]);
    });

    it('lets only a clinician take a call, and only the doctor asked for', async () => {
        const assistant = await w.user(w.assistant);
        const visit = await seated();
        const call = await callDoctor(assistant, visit, { clinician_id: secondDoctor.staffId });
        expect((await errors(startCall(assistant, call))).call).toMatch(/پزشک/);
        expect((await errors(startCall(await w.user(w.owner), call))).call).toMatch(/پزشک دیگری/);
        await startCall(await second(), call);
        expect((await errors(finishCall(await w.user(w.owner), call))).call).toMatch(/پزشک دیگری/);
        await finishCall(await second(), call);
        const row = await db().selectFrom('queue_calls').select(['status', 'started_by']).where('id', '=', call).executeTakeFirstOrThrow();
        expect(row).toEqual({ status: 'done', started_by: secondDoctor.staffId });
        // The patient stays on the unit after the doctor; a second call is allowed.
        await callDoctor(assistant, visit, {});
        await endVisit(await w.user(w.reception), visit, {});
    });

    it('withdraws the call when the patient leaves the unit or the visit closes', async () => {
        const assistant = await w.user(w.assistant);
        const visit = await seated();
        const call = await callDoctor(assistant, visit, {});
        await unseatVisit(assistant, visit);
        expect((await db().selectFrom('queue_calls').select('status').where('id', '=', call).executeTakeFirstOrThrow()).status).toBe('cancelled');
        await seatVisit(assistant, visit, chairs[0]);
        const again = await callDoctor(assistant, visit, {});
        await startCall(await w.user(w.owner), again);
        await endVisit(await w.user(w.reception), visit, {});
        expect((await db().selectFrom('queue_calls').select('status').where('id', '=', again).executeTakeFirstOrThrow()).status).toBe('cancelled');
    });

    it('works from «امروز»: the assistant calls, the doctor starts and finishes', async () => {
        const visit = await seated();
        expect((await (await w.as(w.finance)).post(`/visits/${visit}/call`, {})).status).toBe(403);
        expect((await (await w.as(w.assistant)).post(`/visits/${visit}/call`, {})).status).toBe(303);
        const page = await (await w.as(w.owner)).page('/today');
        const entry = page.body.props.queue.find((q: { visit_id: number }) => q.visit_id === visit);
        expect(page.body.props.me).toMatchObject({ staff_id: w.clinicianStaffId, is_clinician: true });
        expect((await (await w.as(w.reception)).post(`/calls/${entry.id}/start`, {})).status).toBe(422);
        expect((await (await w.as(w.owner)).post(`/calls/${entry.id}/start`, {})).status).toBe(303);
        expect((await (await w.as(w.owner)).post(`/calls/${entry.id}/finish`, {})).status).toBe(303);
    });
});
