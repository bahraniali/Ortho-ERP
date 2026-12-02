/**
 * Filtered backups, saved filters and the weekly restore test (decisions/0346): which rows each choice keeps (with
 * what they depend on, never another clinic's), a filtered run read back, its readable ZIP, saved filters' schedule,
 * the restore test's schedule, its alert once per streak and the heartbeat.
 */
import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicPrefix, scoped, type BackupDestination } from '../src/domain/backup/destinations/index.js';
import { clinicReferences, closeOver, describeChoice, parseChoice, scopeForChoice, type FilteredChoice } from '../src/domain/backup/filtered.js';
import { openSnapshot } from '../src/domain/backup/reader.js';
import { runRestoreTest, startDueRestoreTest } from '../src/domain/backup/restoreTest.js';
import { recentRuns, runBackup } from '../src/domain/backup/runs.js';
import { saveFilter, startDueFilteredBackup, startFilteredBackup } from '../src/domain/backup/savedFilters.js';
import { backupHealth } from '../src/domain/backup/schedule.js';
import { readClinicData } from '../src/domain/backup/scope.js';
import { saveBackupSettings, type ActiveDestination } from '../src/domain/backup/settings.js';
import { verifyLatest } from '../src/domain/backup/verify.js';
import type { RawRow } from '../src/domain/clinic/clinicData.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const png = (n: number) => Buffer.concat([PNG, Buffer.alloc(8, n)]);

/** An in-memory destination; `failing` refuses writes. */
function memory() {
    const store = new Map<string, Uint8Array>();
    const m = { store, failing: false };
    const dest: BackupDestination = {
        kind: 'memory',
        put: async (k, b) => {
            if (m.failing) throw new Error('نوشتن در حافظه نشد.');
            store.set(k, new Uint8Array(b));
        },
        get: async (k) => {
            const v = store.get(k);
            if (!v) throw new Error(`missing ${k}`);
            return v;
        },
        has: async (k) => store.has(k),
        list: async (p) => [...store.keys()].filter((k) => k.startsWith(p)),
        remove: async (k) => void store.delete(k),
        check: async () => {},
    };
    return Object.assign(m, { dest });
}

describe('which rows a filtered backup keeps', () => {
    it('keeps the seeds, what belongs to them, and what they point at as bare rows', () => {
        const tables = [
            { table: 'patients', rows: [{ id: 1 }, { id: 2 }] },
            { table: 'appointments', rows: [{ id: 10, patient_id: 1, clinician_id: 5 }, { id: 11, patient_id: 2, clinician_id: 5 }, { id: 12, patient_id: 1, clinician_id: 5 }] },
            { table: 'appointment_events', rows: [{ id: 100, appointment_id: 10 }, { id: 101, appointment_id: 11 }] },
            { table: 'patient_tags', rows: [{ patient_id: 1, tag: 'vip' }] },
            { table: 'staff', rows: [{ id: 5 }, { id: 6 }] },
        ] as Array<{ table: string; rows: RawRow[] }>;
        const refs = [
            { table: 'appointments', column: 'patient_id', target: 'patients' },
            { table: 'appointments', column: 'clinician_id', target: 'staff' },
            { table: 'appointment_events', column: 'appointment_id', target: 'appointments' },
            { table: 'patient_tags', column: 'patient_id', target: 'patients' },
        ];
        const ids = (out: ReturnType<typeof closeOver>, t: string) => out.find((x) => x.table === t)!.rows.map((r) => r.id ?? r.tag);
        // Appointment 10: its event, its patient and doctor as bare rows; not patient 1's other appointment or tags.
        const one = closeOver(tables, new Map([['appointments', new Set([10])]]), refs);
        expect(ids(one, 'appointments')).toEqual([10]);
        expect(ids(one, 'appointment_events')).toEqual([100]);
        expect(ids(one, 'patients')).toEqual([1]);
        expect(ids(one, 'staff')).toEqual([5]);
        expect(ids(one, 'patient_tags')).toEqual([]);
        // Patient 1: the whole file (both appointments, their events, the tag row without an id).
        const file = closeOver(tables, new Map([['patients', new Set([1])]]), refs);
        expect(ids(file, 'appointments')).toEqual([10, 12]);
        expect(ids(file, 'appointment_events')).toEqual([100]);
        expect(ids(file, 'patient_tags')).toEqual(['vip']);
        expect(ids(file, 'patients')).toEqual([1]);
    });

    it('refuses a choice with nothing chosen, and describes one in Persian', () => {
        expect(() => parseChoice({ sets: {}, files: true })).toThrow();
        const c = parseChoice({ sets: { appointments: { period_from: '2026-11-01', period_to: '2026-11-30', status: '' } }, files: false });
        expect(c).toEqual({ sets: { appointments: { period_from: '2026-11-01', period_to: '2026-11-30' } }, files: false });
        expect(describeChoice(c)).toEqual(['نوبت‌ها — بازه: از 1405/08/10 تا 1405/09/09', 'بدون عکس‌ها و مدارک']);
    });
});

describe('filtered backups (decisions/0346)', () => {
    let w: World;
    let a: number;
    let b: number;
    let theirs: number;
    let docA: number;
    let apptA: number;
    const by = () => ({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' as const });
    const activeOf = (m: ReturnType<typeof memory>, ref: string): ActiveDestination => ({ ref, label: 'حافظهٔ آزمایشی', kind: 'memory', open: async () => scoped(m.dest, clinicPrefix(w.clinicId)) });
    const appointment = async (patient: number, day: string, clinicId = w.clinicId) => {
        const at = zonedInstant(day, 10 * 60);
        const r = await db().insertInto('appointments').values({ clinic_id: clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment', clinicId), clinician_id: clinicId === w.clinicId ? w.clinicianStaffId : null, day, starts_at: at, ends_at: new Date(at.getTime() + 1800_000), status: 'confirmed', source: 'staff' }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const tableOf = (data: Awaited<ReturnType<typeof readClinicData>>, t: string) => data.tables.find((x) => x.table === t)!.rows;
    const choose = async (choice: FilteredChoice) => readClinicData(w.clinicId, await scopeForChoice(w.clinicId, choice));

    beforeAll(async () => {
        w = await World.build();
        a = await w.patient(w.clinicId, 'آرش');
        b = await w.patient(w.clinicId, 'بهار');
        theirs = await w.patient(w.otherClinicId, 'دیگری');
        await db().updateTable('patients').set({ file_no: 701 }).where('id', '=', a).execute();
        await db().updateTable('patients').set({ file_no: 702 }).where('id', '=', b).execute();
        await db().updateTable('patients').set({ file_no: 701 }).where('id', '=', theirs).execute();
        await db().insertInto('patient_tags').values([{ patient_id: a, clinic_id: w.clinicId, tag: 'vip' }, { patient_id: theirs, clinic_id: w.otherClinicId, tag: 'vip' }]).execute();
        docA = await uploadDocument(by(), a, { kind: 'opg' }, png(1));
        await uploadDocument(by(), b, { kind: 'opg' }, png(2));
        apptA = await appointment(a, '2026-11-10');
        await appointment(b, '2026-12-10');
        await appointment(theirs, '2026-11-10', w.otherClinicId);
    });

    it('appointments in a period: those visits, their patients and types as bare rows, no patient files', async () => {
        const data = await choose({ sets: { appointments: { period_from: '2026-11-01', period_to: '2026-11-30' } }, files: true });
        expect(tableOf(data, 'appointments').map((r) => r.id)).toEqual([apptA]);
        expect(tableOf(data, 'patients').map((r) => r.id)).toEqual([a]);
        expect(tableOf(data, 'appointment_types').map((r) => r.id)).toEqual([await w.typeId('adjustment')]);
        expect(tableOf(data, 'staff').map((r) => r.id)).toEqual([w.clinicianStaffId]);
        expect(tableOf(data, 'documents')).toEqual([]);
        expect(tableOf(data, 'patient_tags')).toEqual([]);
        expect(data.files).toEqual([]);
    });

    it('patients by tag: their whole file with their files, nothing of others; without pictures the rows stay', async () => {
        const data = await choose({ sets: { patients: { tag: 'vip' } }, files: true });
        expect(tableOf(data, 'patients').map((r) => r.id)).toEqual([a]);
        expect(tableOf(data, 'appointments').map((r) => r.id)).toEqual([apptA]);
        expect(tableOf(data, 'documents').map((r) => r.id)).toEqual([docA]);
        expect(tableOf(data, 'patient_tags')).toHaveLength(1);
        expect(data.files.map((f) => f.rowId)).toEqual([docA]);
        expect(data.tables.every((t) => t.rows.every((r) => r.clinic_id === w.clinicId))).toBe(true);
        const bare = await choose({ sets: { patients: { tag: 'vip' } }, files: false });
        expect(tableOf(bare, 'documents').map((r) => r.id)).toEqual([docA]);
        expect(bare.files).toEqual([]);
    });

    it('is self-consistent: every reference of a kept row points at a kept row', async () => {
        const data = await choose({ sets: { appointments: {}, payments: {}, treatments: {} }, files: true });
        const refs = await clinicReferences(data.tables.map((t) => t.table));
        const kept = new Map(data.tables.map((t) => [t.table, new Set(t.rows.map((r) => Number(r.id)))]));
        const dangling: string[] = [];
        for (const ref of refs) for (const row of data.tables.find((t) => t.table === ref.table)!.rows) {
            const v = row[ref.column];
            if (v === null || v === undefined) continue;
            const live = await db().selectFrom(ref.target as 'patients').select('id').where('id', '=', Number(v)).where('clinic_id', '=', w.clinicId).executeTakeFirst();
            if (live && !kept.get(ref.target)!.has(Number(v))) dangling.push(`${ref.table}.${ref.column}=${v}`);
        }
        expect(dangling).toEqual([]);
    });

    it('a filtered run is marked filtered in the snapshot and the history, holds only its rows, and is not what verification of full backups picks', async () => {
        const m = memory();
        const dest = [activeOf(m, 'd950')];
        const full = await runBackup(w.clinicId, { trigger: 'manual', destinations: dest });
        expect(full.status).toBe('ok');
        const started = await startFilteredBackup(w.clinicId, { choice: { sets: { patients: { tag: 'vip' } }, files: true }, userId: w.owner.id, destinations: dest, now: new Date(Date.now() + 5000) });
        const r = await started.done;
        expect(r.status).toBe('ok');
        const opened = await openSnapshot(scoped(m.dest, clinicPrefix(w.clinicId)));
        expect(opened.header.kind).toBe('filtered');
        expect(opened.manifest).toMatchObject({ kind: 'filtered', filters: { sets: { patients: { tag: 'vip' } }, files: true } });
        const patients = JSON.parse(strFromU8(opened.entries['data/patients.json'])) as RawRow[];
        expect(patients.map((p) => p.id)).toEqual([a]);
        expect(opened.files.map((f) => f.rowId)).toEqual([docA]);
        expect((await opened.readFile(opened.files[0])).equals(png(1))).toBe(true);
        const run = (await recentRuns(w.clinicId)).find((x) => x.id === r.runId)!;
        expect(run).toMatchObject({ kind: 'filtered', description: ['بیماران — برچسب: vip', 'با عکس‌ها و مدارک'] });
        const verified = await verifyLatest(w.clinicId, { destinations: dest, kind: 'full' });
        expect(verified[0]).toMatchObject({ ok: true, snapshot: full.snapshot });
    });

    it('downloads a filtered choice as the readable ZIP, marked filtered, owners only, audited', async () => {
        const choice = JSON.stringify({ sets: { appointments: { period_from: '2026-11-01', period_to: '2026-11-30' } }, files: true });
        const owner = await w.as(w.owner);
        const res = await owner.get(`/settings/export/download?choice=${encodeURIComponent(choice)}`).buffer(true).parse((r, cb) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
        expect(res.status).toBe(200);
        expect(res.headers['content-disposition']).toContain('filtered');
        const files = unzipSync(new Uint8Array(res.body as Buffer));
        expect(JSON.parse(strFromU8(files['manifest.json']))).toMatchObject({ kind: 'filtered' });
        expect((JSON.parse(strFromU8(files['data/patients.json'])) as RawRow[]).map((p) => p.id)).toEqual([a]);
        const audited = await db().selectFrom('audit_logs').select('data').where('action', '=', 'clinic.exported').orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(audited.data).toMatchObject({ kind: 'filtered', choice: ['نوبت‌ها — بازه: از 1405/08/10 تا 1405/09/09', 'با عکس‌ها و مدارک'] });
        expect((await owner.get(`/settings/export/download?choice=${encodeURIComponent('{"sets":{}}')}`).set('Accept', 'application/json')).status).toBe(422);
    });

    it('runs a saved daily filter once a day after the night\'s full backup, and a weekly one once a week', async () => {
        const owner = await w.user(w.owner);
        await saveBackupSettings(owner, { enabled: true, hour: 2, keep_daily: null, keep_weekly: null, keep_monthly: null, recovery_copy: true });
        const m = memory();
        const dest = [activeOf(m, 'd951')];
        const resolve = async (clinicId: number) => (clinicId === w.clinicId ? dest : []);
        const daily = await saveFilter(owner, null, { name: 'بیماران ویژه', schedule: 'daily', choice: { sets: { patients: { tag: 'vip' } }, files: false } });
        const at = (day: string, minutes: number) => zonedInstant(day, minutes);
        expect(await startDueFilteredBackup(at('2027-02-01', 60), resolve)).toBeNull();
        // The full backup of the day comes first.
        expect(await startDueFilteredBackup(at('2027-02-01', 2 * 60 + 5), resolve)).toBeNull();
        expect((await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest, now: at('2027-02-01', 2 * 60 + 1) })).status).toBe('ok');
        const first = await startDueFilteredBackup(at('2027-02-01', 2 * 60 + 10), resolve);
        expect(first).toMatchObject({ clinicId: w.clinicId, filterId: daily });
        expect((await first!.done).status).toBe('ok');
        expect(await startDueFilteredBackup(at('2027-02-01', 5 * 60), resolve)).toBeNull();
        const run = await db().selectFrom('backup_runs').select(['kind', 'filter_id', 'trigger']).where('id', '=', first!.runId).executeTakeFirstOrThrow();
        expect(run).toEqual({ kind: 'filtered', filter_id: daily, trigger: 'schedule' });

        await saveFilter(owner, daily, { name: 'بیماران ویژه', schedule: 'weekly', choice: { sets: { patients: { tag: 'vip' } }, files: false } });
        await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest, now: at('2027-02-02', 2 * 60 + 1) });
        expect(await startDueFilteredBackup(at('2027-02-02', 3 * 60), resolve)).toBeNull();
        await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest, now: at('2027-02-08', 2 * 60 + 1) });
        const weekly = await startDueFilteredBackup(at('2027-02-08', 3 * 60), resolve);
        expect(weekly?.filterId).toBe(daily);
        await weekly!.done;
        // Another clinic's filter id is not found.
        await expect(startFilteredBackup(w.otherClinicId, { filterId: daily })).rejects.toThrow();
        await saveBackupSettings(owner, { enabled: true, hour: null, keep_daily: null, keep_weekly: null, keep_monthly: null, recovery_copy: true });
    });

    it('saves filters on the page and refuses an empty choice', async () => {
        const owner = await w.as(w.owner);
        const bad = await owner.post('/settings/backup/filters').set('Accept', 'application/json').send({ name: 'خالی', schedule: 'none', choice: { sets: {}, files: true } });
        expect(bad.status).toBe(422);
        const page = await owner.page('/settings/backup');
        expect(page.body.props.filters.length).toBeGreaterThan(0);
        expect(page.body.props.filterOptions.sets.map((s: { key: string }) => s.key)).toEqual(['patients', 'appointments', 'payments', 'leads', 'treatments']);
        expect(page.body.props.restoreTest).toHaveProperty('hour');
    });
});

describe('the weekly restore test (decisions/0346)', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('records the result, tells owners once per failing streak, turns the heartbeat bad, and runs once a week at the quiet hour', async () => {
        await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, await w.patient(), { kind: 'opg' }, png(9));
        const m = memory();
        const dest: ActiveDestination[] = [{ ref: 'd960', label: 'حافظه', kind: 'memory', open: async () => scoped(m.dest, clinicPrefix(w.clinicId)) }];
        const resolve = async (clinicId: number) => (clinicId === w.clinicId ? dest : []);
        const alerts = async () => Number((await db().selectFrom('notifications').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', w.clinicId).where('event', '=', 'backup.test_failed').executeTakeFirstOrThrow()).n);
        expect((await runBackup(w.clinicId, { trigger: 'schedule', destinations: dest })).status).toBe('ok');

        const good = await runRestoreTest(w.clinicId, { destinations: dest });
        expect(good).toMatchObject({ ok: true, results: [{ ok: true, filesChecked: 1 }] });
        expect(await backupHealth(new Date(), resolve)).toMatchObject({ check: 'ok' });

        // An object changed at the destination: the test finds it, the owners hear once, the heartbeat goes bad.
        const objectKey = [...m.store.keys()].find((k) => k.includes('/objects/'))!;
        const original = m.store.get(objectKey)!;
        m.store.set(objectKey, new Uint8Array([...original.slice(0, -1), original[original.length - 1] ^ 1]));
        const before = await alerts();
        expect((await runRestoreTest(w.clinicId, { destinations: dest })).ok).toBe(false);
        expect((await runRestoreTest(w.clinicId, { destinations: dest })).ok).toBe(false);
        expect(await alerts()).toBe(before + 1);
        expect(await backupHealth(new Date(), resolve)).toMatchObject({ check: 'bad', metrics: { backup_failing_clinics: 1 } });
        m.store.set(objectKey, original);
        expect((await runRestoreTest(w.clinicId, { destinations: dest })).ok).toBe(true);
        expect(await backupHealth(new Date(), resolve)).toMatchObject({ check: 'ok' });

        // Scheduled: due at the quiet hour (backup hour 2 + 3 = 05:00) once the last test is a week old.
        await db().updateTable('backup_settings').set({ restore_test_at: zonedInstant('2027-03-01', 5 * 60 + 10) }).where('clinic_id', '=', w.clinicId).execute();
        expect(await startDueRestoreTest(zonedInstant('2027-03-05', 5 * 60 + 30), resolve)).toBeNull();
        expect(await startDueRestoreTest(zonedInstant('2027-03-08', 4 * 60), resolve)).toBeNull();
        const due = await startDueRestoreTest(zonedInstant('2027-03-08', 5 * 60 + 5), resolve);
        expect(due?.clinicId).toBe(w.clinicId);
        expect((await due!.done)?.ok).toBe(true);
        expect(await startDueRestoreTest(zonedInstant('2027-03-08', 6 * 60), resolve)).toBeNull();
        const audited = await db().selectFrom('audit_logs').select('id').where('action', '=', 'backup.restore_tested').execute();
        expect(audited.length).toBeGreaterThanOrEqual(5);
    });
});
