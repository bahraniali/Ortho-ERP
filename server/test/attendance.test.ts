import net, { type AddressInfo } from 'node:net';
import http from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { runFintoSync } from '../src/domain/attendance/finto.js';
import { monthOf, monthReport } from '../src/domain/attendance/report.js';
import { zonedInstant } from '../src/lib/time.js';
import { World, type Person } from './world.js';
// The clinic's bridge and its ZKTeco driver, run against a fake device that speaks the device's protocol.
import { attendanceOnce, loadDriver, type AttendanceDriver } from '../../bridge/bridge.mjs';

/** «حضور و غیاب» (decisions/0336): settings, the device, the app's clock, corrections, the month and Finto. */
describe('staff attendance', () => {
    let w: World;
    let server: ReturnType<World['app']['listen']>;
    let base: string;
    const staffOf = async (p: Person) => (await db().selectFrom('staff').select('id').where('user_id', '=', p.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    const settings = (over: object = {}) => ({ enabled: true, source: 'device', networks: [], grace_min: 10, ...over });
    const at = (day: string, hhmm: string) => zonedInstant(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));

    beforeAll(async () => {
        w = await World.build();
        server = w.app.listen(0);
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => server.close());

    it('is off until a manager switches it on; the app needs the clinic\'s address and takes clock-ins only from it', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.page('/settings/attendance')).body.props.settings).toMatchObject({ enabled: false, source: 'device' });
        expect((await (await w.as(w.reception)).put('/settings/attendance', settings())).status).toBe(403);
        expect((await owner.put('/settings/attendance', settings({ source: 'app' }))).status).toBe(422);
        expect((await owner.put('/settings/attendance', settings({ source: 'app', networks: ['not-an-ip'] }))).status).toBe(422);
        expect((await owner.put('/settings/attendance', settings({ source: 'app', networks: ['10.1.2.0/24'] }))).status).toBe(303);

        const desk = await w.as(w.reception);
        expect((await desk.post('/attendance/clock', {})).status).toBe(422);
        expect((await owner.put('/settings/attendance', settings({ source: 'app', networks: ['127.0.0.1', '::1'] }))).status).toBe(303);
        expect((await desk.post('/attendance/clock', {})).status).toBe(303);
        expect((await desk.post('/attendance/clock', {})).status).toBe(422); // a double tap
        const mine = (await desk.page('/attendance/mine')).body.props;
        expect(mine).toMatchObject({ enabled: true, clock: true });
        expect(mine.today).toHaveLength(1);
        expect(mine.report.people).toHaveLength(1);
        expect((await desk.page('/attendance')).status).toBe(403);
    });

    it('takes the device\'s punches once from the bridge and from its USB file, and gives them to a person once matched', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.put('/settings/attendance', settings())).status).toBe(303);
        expect((await owner.post('/settings/devices', { name: 'رایانهٔ پذیرش', abilities: ['attendance'] })).status).toBe(303);
        const key = (await owner.page('/settings/devices')).body.props.flash.device_key as string;
        const punches = { punches: [{ user: '7', time: '2026-01-04 08:02:11' }, { user: '7', time: '2026-01-04 16:01:00' }, { user: '9', time: 'not a time' }] };
        const sent = await request(w.app).post('/api/device/v1/attendance/punches').set('Authorization', `Bearer ${key}`).send(punches);
        expect(sent.body).toEqual({ status: 'added', added: 2, unmatched: 2, skipped: 1 });
        expect((await request(w.app).post('/api/device/v1/attendance/punches').set('Authorization', `Bearer ${key}`).send(punches)).body.added).toBe(0);

        // The same punch from the USB file is the same punch; a new one is added.
        const file = Buffer.from('        7\t2026-01-04 08:02:11\t1\t0\t1\t0\n        7\t2026-01-05 08:30:00\t1\t0\t1\t0\njunk line\n');
        const up = await owner.raw('/attendance/file', file);
        expect(up.body).toEqual({ added: 1, unmatched: 1, skipped: 1 });

        const desk = await staffOf(w.reception);
        expect((await owner.page('/settings/attendance')).body.props.people.waiting).toEqual([expect.objectContaining({ device_user: '7', punches: 3 })]);
        expect((await owner.put('/settings/attendance/people', { device_user: '007', staff_id: desk })).status).toBe(303);
        expect((await owner.page('/settings/attendance')).body.props.people.waiting).toEqual([]);
        expect(await db().selectFrom('attendance_punches').select('id').where('staff_id', '=', desk).where('source', 'in', ['device', 'file']).execute()).toHaveLength(3);
        expect((await (await w.as(w.otherOwner)).put('/settings/attendance/people', { device_user: '7', staff_id: desk })).status).toBe(422);
    });

    it('reads punches with the bridge\'s ZKTeco driver from a device speaking its protocol', async () => {
        const device = await fakeZkDevice([
            { user: '15', time: '2026-01-10 07:58:09' },
            { user: '15', time: '2026-01-10 15:30:00' },
        ]);
        try {
            const driver = await loadDriver<AttendanceDriver>('zkteco', { host: '127.0.0.1', port: device.port });
            expect(await driver.readPunches()).toEqual([
                { user: '15', time: '2026-01-10 07:58:09' },
                { user: '15', time: '2026-01-10 15:30:00' },
            ]);
            const owner = await w.as(w.owner);
            expect((await owner.post('/settings/devices', { name: 'پل حضور', abilities: ['attendance'] })).status).toBe(303);
            const key = (await owner.page('/settings/devices')).body.props.flash.device_key as string;
            const state = `${process.env.TMPDIR ?? '/tmp'}/zk-state-${Date.now()}.json`;
            const cfg = { server: base, key, attendance: { state, first_days: 9999 } };
            expect(await attendanceOnce(cfg, driver)).toEqual({ sent: 2, added: 2, status: 'added' });
            expect(await attendanceOnce(cfg, driver)).toEqual({ sent: 0, added: 0, status: 'added' });
        } finally {
            device.close();
        }
    });

    it('reports the month: late, missing clock-out, absence and leave; a manager adds and voids with a reason', async () => {
        const owner = await w.as(w.owner);
        const assistant = await staffOf(w.assistant);
        await db().deleteFrom('working_hours').where('clinic_id', '=', w.clinicId).where('owner_type', '=', 'staff').where('owner_id', '=', assistant).execute();
        await db().insertInto('working_hours').values([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ clinic_id: w.clinicId, owner_type: 'staff', owner_id: assistant, weekday, start_min: 8 * 60, end_min: 16 * 60 }))).execute();
        await db().insertInto('schedule_blocks').values({ clinic_id: w.clinicId, owner_type: 'staff', owner_id: assistant, starts_at: at('2026-01-08', '00:00'), ends_at: at('2026-01-09', '00:00'), reason: 'مرخصی' }).execute();
        const add = (day: string, time: string) => owner.post('/attendance/punches', { staff_id: assistant, day, time, reason: 'ثبت آزمایشی' });
        expect((await owner.post('/attendance/punches', { staff_id: assistant, day: '2026-01-05', time: '08:25' })).status).toBe(422);
        for (const [day, time] of [['2026-01-05', '08:25'], ['2026-01-05', '16:00'], ['2026-01-06', '08:00'], ['2026-01-07', '۰۹:۰۰']] as const) expect((await add(day, time)).status).toBe(303);
        const wrong = (await db().selectFrom('attendance_punches').select('id').where('staff_id', '=', assistant).where('at', '=', at('2026-01-07', '09:00')).executeTakeFirstOrThrow()).id;
        expect((await owner.post(`/attendance/punches/${wrong}/void`, {})).status).toBe(422);
        expect((await (await w.as(w.otherOwner)).post(`/attendance/punches/${wrong}/void`, { reason: 'اشتباه' })).status).toBe(404);
        expect((await owner.post(`/attendance/punches/${wrong}/void`, { reason: 'اشتباه ثبت شد' })).status).toBe(303);

        // Switched on today: an earlier day counts only with punches; started on 2026-01-02, they all count.
        const before = await monthReport(w.clinicId, monthOf('2026-01-05'), assistant);
        expect(before.people[0]!.days.find((x) => x.day === '2026-01-07')).toMatchObject({ state: 'before', expected_min: 0 });
        expect(before.people[0]!.days.find((x) => x.day === '2026-01-05')).toMatchObject({ state: 'late' });
        await db().updateTable('attendance_settings').set({ started_on: '2026-01-02' }).where('clinic_id', '=', w.clinicId).execute();
        const report = await monthReport(w.clinicId, monthOf('2026-01-05'), assistant);
        const day = (d: string) => report.people[0]!.days.find((x) => x.day === d)!;
        expect(day('2026-01-01')).toMatchObject({ state: 'before' });
        expect(day('2026-01-05')).toMatchObject({ state: 'late', late_min: 25, worked_min: 455, expected_min: 480 });
        expect(day('2026-01-06')).toMatchObject({ state: 'missing', worked_min: 0 });
        expect(day('2026-01-07')).toMatchObject({ state: 'absent' });
        expect(day('2026-01-08')).toMatchObject({ state: 'leave', expected_min: 0 });
        expect(report.people[0]).toMatchObject({ late_days: 1, missing_days: 1, leave_days: 1 });
        expect((await owner.page(`/attendance?month=${monthOf('2026-01-05')}`)).body.props.report.people.length).toBeGreaterThan(1);
    });

    it('reads Finto\'s people and its daily timesheet for the matched ones, with the clinic\'s token in the header', async () => {
        const finto = await fakeFinto();
        const before = config.attendance.fintoUrl;
        config.attendance.fintoUrl = finto.url;
        try {
            const owner = await w.as(w.owner);
            expect((await owner.put('/settings/attendance', settings({ source: 'finto' }))).status).toBe(422);
            expect((await owner.put('/settings/attendance', settings({ source: 'finto', finto_token: 'secret-token' }))).status).toBe(303);
            expect(JSON.stringify((await owner.page('/settings/attendance')).body.props)).not.toContain('secret-token');
            expect(await runFintoSync()).toBe(0); // nobody matched yet
            const people = (await owner.page('/settings/attendance')).body.props.people.matched as Array<{ source: string; device_user: string; name: string; staff_id: number | null }>;
            expect(people.find((p) => p.source === 'finto')).toMatchObject({ device_user: 'f1', name: 'علی حامدی (565656)', staff_id: null });
            const desk = await staffOf(w.reception);
            expect((await owner.put('/settings/attendance/people', { source: 'finto', device_user: 'f1', staff_id: desk })).status).toBe(303);
            expect((await owner.post('/settings/attendance/finto-sync', {})).status).toBe(303);
            expect(finto.tokens.every((t) => t === 'secret-token')).toBe(true);
            const report = await monthReport(w.clinicId, monthOf('2025-12-22'), desk);
            const d = report.people[0]!.days.find((x) => x.day === '2025-12-22')!;
            expect(d).toMatchObject({ state: 'late', expected_min: 540, worked_min: 500, late_min: 40, overtime_min: 0 });
            expect(report.people[0]!.days.find((x) => x.day === '2025-12-23')).toMatchObject({ state: 'absent' });

            finto.reject = true;
            expect((await owner.post('/settings/attendance/finto-sync', {})).status).toBe(422);
            expect((await owner.page('/settings/attendance')).body.props.settings.finto.error).toContain('کلید');
        } finally {
            config.attendance.fintoUrl = before;
            finto.close();
        }
    });
});

/** A ZKTeco device on port 0 that answers connect, sizes, a buffered read of the log in one chunk, free and exit. */
async function fakeZkDevice(punches: Array<{ user: string; time: string }>) {
    const pack = (t: string) => {
        const [d, h] = t.split(' ');
        const [y, mo, da] = d!.split('-').map(Number);
        const [hh, mi, ss] = h!.split(':').map(Number);
        return ((((y! - 2000) * 12 + (mo! - 1)) * 31 + (da! - 1)) * 24 + hh!) * 3600 + mi! * 60 + ss!;
    };
    const records = Buffer.concat(punches.map((p) => {
        const r = Buffer.alloc(40);
        r.writeUInt16LE(1, 0);
        r.write(p.user, 2, 'latin1');
        r.writeUInt32LE(pack(p.time), 27);
        return r;
    }));
    const log = Buffer.concat([Buffer.alloc(4), records]);
    log.writeUInt32LE(records.length, 0);
    const reply = (command: number, data = Buffer.alloc(0)) => {
        const body = Buffer.alloc(8 + data.length);
        body.writeUInt16LE(command, 0);
        body.writeUInt16LE(77, 4);
        data.copy(body, 8);
        const head = Buffer.from([0x50, 0x50, 0x82, 0x7d, 0, 0, 0, 0]);
        head.writeUInt32LE(body.length, 4);
        return Buffer.concat([head, body]);
    };
    const srv = net.createServer((s) => {
        let pending = Buffer.alloc(0);
        s.on('data', (chunk) => {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= 8 && pending.readUInt32LE(4) + 8 <= pending.length) {
                const len = pending.readUInt32LE(4);
                const command = pending.readUInt16LE(8);
                pending = pending.subarray(8 + len);
                if (command === 50) {
                    const sizes = Buffer.alloc(80);
                    sizes.writeInt32LE(punches.length, 32);
                    s.write(reply(2000, sizes));
                } else if (command === 1503) {
                    const size = Buffer.alloc(5);
                    size.writeUInt32LE(log.length, 1);
                    s.write(reply(2000, size));
                } else if (command === 1504) {
                    const prep = Buffer.alloc(4);
                    prep.writeUInt32LE(log.length, 0);
                    // Split the frames across writes, as a real network does.
                    const all = Buffer.concat([reply(1500, prep), reply(1501, log), reply(2000)]);
                    s.write(all.subarray(0, 11));
                    s.write(all.subarray(11));
                } else s.write(reply(2000));
            }
        });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    return { port: (srv.address() as AddressInfo).port, close: () => srv.close() };
}

/** Finto's web service on port 0, answering as its guide shows; `reject` answers 401. */
async function fakeFinto() {
    const state = { tokens: [] as string[], reject: false };
    const srv = http.createServer((req, res) => {
        state.tokens.push(String(req.headers.token ?? ''));
        res.setHeader('content-type', 'application/json');
        if (state.reject) return void res.writeHead(401).end('{}');
        if (req.method === 'GET' && req.url?.startsWith('/persons')) return void res.end(JSON.stringify({ data: [{ id: 'f1', first_name: 'علی', last_name: 'حامدی', personnel_code: '565656', is_active: true }] }));
        if (req.method === 'POST' && /\/\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}\/timesheet$/.test(req.url ?? '')) {
            const hm = (h: string, m: string) => ({ hour: h, minute: m });
            const day = (date: string, over: object) => ({ date, day: 'دوشنبه', holiday: { is_holiday: false, text: null }, absence: 0, present_time: hm('00', '00'), shift_duty_time: hm('09', '00'), total_time: hm('00', '00'), absent_time: hm('00', '00'), add_work_time: hm('00', '00'), total_add_work_time: hm('00', '00'), vacation_time: hm('00', '00'), sick_leave_time: hm('00', '00'), unpaid_vacation_time: hm('00', '00'), entrances: [], ...over });
            return void res.end(JSON.stringify({ data: [{ person_id: 'f1', personnel_code: '565656', person_name: 'علی حامدی', timesheet: [day('1404/10/01', { total_time: hm('08', '20'), absent_time: hm('00', '40') }), day('1404/10/02', { absence: 1 })] }] }));
        }
        res.writeHead(404).end('{}');
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    return Object.assign(state, { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => srv.close() });
}
