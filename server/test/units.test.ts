import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { changeStatus, completeVisit } from '../src/domain/scheduling/booking.js';
import { seatVisit, unitStates, unseatVisit } from '../src/domain/visits/units.js';
import { dayStamp, dayVisits, endVisit, startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Units: seating, moving and freeing (decisions/0050). */
describe('units', () => {
    let w: World;
    let chairs: number[];
    beforeAll(async () => {
        w = await World.build();
        const owner = await w.as(w.owner);
        for (const name of ['یونیت ۱', 'یونیت ۲', 'یونیت ۳', 'یونیت ۴']) await owner.post('/settings/resources', { kind: 'chair', name });
        chairs = (await db().selectFrom('resources').select('id').where('clinic_id', '=', w.clinicId).where('is_active', '=', 1).orderBy('sort').orderBy('id').execute()).map((r) => r.id);
    });

    const errors = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    const walkIn = async () => startWalkIn(await w.user(w.reception), { patient_id: await w.patient(), kind: 'walk_in' });
    const unitOf = async (visit: number) => (await dayVisits(w.clinicId, localDate())).find((v) => v.id === visit)!.unit;

    it('seats a visit, moves it and frees the unit, keeping each seating as history', async () => {
        const assistant = await w.user(w.assistant);
        const visit = await walkIn();
        await seatVisit(assistant, visit, chairs[0]);
        expect(await unitOf(visit)).toMatchObject({ id: chairs[0] });
        await seatVisit(assistant, visit, chairs[1]);
        expect(await unitOf(visit)).toMatchObject({ id: chairs[1] });
        expect((await unitStates(w.clinicId)).find((u) => u.id === chairs[0])!.visit).toBeNull();
        await unseatVisit(assistant, visit);
        expect(await unitOf(visit)).toBeNull();
        const rows = await db().selectFrom('unit_assignments').select(['resource_id', 'released_at']).where('visit_id', '=', visit).orderBy('id').execute();
        expect(rows.map((r) => [r.resource_id, r.released_at !== null])).toEqual([[chairs[0], true], [chairs[1], true]]);
        expect((await errors(unseatVisit(assistant, visit))).visit).toBeTruthy();
    });

    it('holds one patient per unit, even when two desks seat at once', async () => {
        const assistant = await w.user(w.assistant);
        const [a, b] = [await walkIn(), await walkIn()];
        const results = await Promise.allSettled([seatVisit(assistant, a, chairs[0]), seatVisit(assistant, b, chairs[0])]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const loser = results[0].status === 'fulfilled' ? b : a;
        expect((await errors(seatVisit(assistant, loser, chairs[0]))).resource_id).toMatch(/پر/);
        const winner = loser === a ? b : a;
        await endVisit(await w.user(w.reception), winner, {});
        expect((await unitStates(w.clinicId)).find((u) => u.id === chairs[0])!.visit).toBeNull();
        await seatVisit(assistant, loser, chairs[0]);
        await unseatVisit(assistant, loser);
    });

    it('frees the unit when the appointment\'s visit ends, and refuses closed visits and foreign units', async () => {
        const reception = await w.user(w.reception);
        const start = new Date(Date.now() + 3600_000);
        const ins = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: await w.patient(), appointment_type_id: await w.typeId('consult'), day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1800_000), status: 'confirmed' })
            .executeTakeFirstOrThrow();
        const appointment = Number(ins.insertId);
        await changeStatus(reception, appointment, 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', appointment).executeTakeFirstOrThrow()).id;
        await seatVisit(reception, visit, chairs[1]);
        await completeVisit(await w.user(w.owner), appointment);
        expect((await unitStates(w.clinicId)).find((u) => u.id === chairs[1])!.visit).toBeNull();
        expect((await errors(seatVisit(reception, visit, chairs[1]))).visit).toMatch(/بسته/);
        const otherChair = (await db().selectFrom('resources').select('id').where('clinic_id', '=', w.otherClinicId).executeTakeFirstOrThrow()).id;
        expect((await errors(seatVisit(reception, await walkIn(), otherChair))).resource_id).toBeTruthy();
    });

    it('lets those with visits.seat seat from «امروز», and shows the units there', async () => {
        const visit = await walkIn();
        expect((await (await w.as(w.finance)).post(`/visits/${visit}/seat`, { resource_id: chairs[0] })).status).toBe(403);
        expect((await (await w.as(w.assistant)).post(`/visits/${visit}/seat`, { resource_id: chairs[0] })).status).toBe(303);
        const page = await (await w.as(w.assistant)).page('/today');
        expect(page.body.props.units.find((u: { id: number }) => u.id === chairs[0]).visit).toMatchObject({ id: visit });
        expect(page.body.props.can_seat).toBe(true);
        expect(page.body.props.can_manage).toBe(false);
    });

    it('changes the day\'s fingerprint on every change the board shows, and only then (decisions/0051)', async () => {
        const assistant = await w.user(w.assistant);
        const stamps: string[] = [];
        const take = async () => stamps.push(await dayStamp(w.clinicId, localDate()));
        await take();
        await take();
        const visit = await walkIn();
        await take();
        await seatVisit(assistant, visit, chairs[2]);
        await take();
        await seatVisit(assistant, visit, chairs[3]);
        await take();
        await unseatVisit(assistant, visit);
        await take();
        await endVisit(await w.user(w.reception), visit, {});
        await take();
        expect(stamps[0]).toBe(stamps[1]);
        expect(new Set(stamps.slice(1)).size).toBe(stamps.length - 1);
        const r = await (await w.as(w.finance)).json('/today/stamp.json');
        expect(r.body).toEqual({ stamp: stamps.at(-1) });
    });
});
