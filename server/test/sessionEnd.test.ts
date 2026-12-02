import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { instanceView, versionGraph } from '../src/domain/bpms/engine.js';
import { addAction, openSession, signSession } from '../src/domain/clinical/sessions.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { generatePath, pathSessions, type Session } from '../src/domain/services/sessionShape.js';
import { createService, publishService, saveServiceDraft, startTreatment, startingTreatment, stopTreatment } from '../src/domain/services/store.js';
import { setRowState } from '../src/domain/treatments/fileRows.js';
import { startTreatmentPlan } from '../src/domain/treatments/planStart.js';
import { continueFromSession } from '../src/domain/treatments/continueSession.js';
import { defaultOutcome, finishTreatment, isOneVisitLoop } from '../src/domain/treatments/sessionEnd.js';
import { completeTask } from '../src/domain/tasks/tasks.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** The end of a one-visit treatment's session and «ادامه با درمان دیگر» (decisions/0313). */
const visit = (code: string, extra: Partial<Session> = {}): Session => ({ visit: code, name: code, repeat: 1, gap: null, open: null, defaults: {}, ...extra });

describe('a one-visit treatment\'s path (pure)', () => {
    it('always offers another session beside the end, and picks it when the signer chose none', () => {
        const g = generatePath(pathSessions([visit('filling')]));
        const stage = g.stages[0];
        expect(stage.outcomes.map((o) => o.next)).toEqual(['filling', null]);
        expect(isOneVisitLoop(g, stage)).toBe(true);
        expect(defaultOutcome(g, stage)).toBe('again');
    });

    it('leaves a list of several sessions as it is, and picks nothing between its answers', () => {
        const list = [visit('bond'), visit('adjust', { repeat: 'until_end' }), visit('debond')];
        expect(pathSessions(list)).toBe(list);
        const g = generatePath(list);
        expect(defaultOutcome(g, g.stages[1])).toBeNull();
        expect(defaultOutcome(g, g.stages[0])).toBe('done');
    });
});

describe('ending a session and continuing with another treatment (database)', () => {
    let w: World;
    let owner: AuthUser;
    let reception: AuthUser;
    let filling: number;
    let rct: number;
    let typeId: number;
    let slot = 0;

    /** A single-session treatment priced at `price`, published. */
    const single = async (name: string, price: number) => {
        const id = await createService(owner, { name, category: 'restorative' }, await startingTreatment(w.clinicId, name, null));
        const draft = await db().selectFrom('service_versions').select('definition').where('service_id', '=', id).where('status', '=', 'draft').executeTakeFirstOrThrow();
        const def = readJson<Record<string, any>>(draft.definition, {});
        expect(await saveServiceDraft(owner, id, { ...def, sessions: [{ ...def.sessions[0], repeat: 1 }], pricing: { ...def.pricing, base: price, levels: (def.pricing.levels ?? []).map((l: Record<string, unknown>) => ({ ...l, amount: price, unit: 'treatment' })) } })).toEqual({});
        await publishService(owner, id);
        return { id, visit: def.sessions[0].visit as string };
    };

    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
        reception = await w.user(w.reception);
        const f = await single('ترمیم آزمون', 20_000_000);
        filling = f.id;
        rct = (await single('عصب‌کشی آزمون', 40_000_000)).id;
        typeId = await w.typeId(f.visit);
    });

    const start = async () => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ birth_date: '1990-01-01' }).where('id', '=', patient).execute();
        const treatment = await startTreatment(owner, patient, { service_id: filling, clinician_id: w.clinicianStaffId, zero_price_ok: true });
        const inst = await db().selectFrom('process_instances').select('id').where('treatment_id', '=', treatment).executeTakeFirstOrThrow();
        return { patient, treatment, inst: inst.id };
    };
    /** A checked-in visit on the patient's open stage with a session for the treatment, one action written. */
    const session = async (t: { patient: number; treatment: number }) => {
        const stage = await w.openStage(t.patient);
        const at = new Date(Date.now() + 600_000 + slot++ * 1_800_000);
        const r = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: t.patient, stage_instance_id: stage.id, appointment_type_id: typeId, clinician_id: w.clinicianStaffId, day: localDate(), starts_at: at, ends_at: new Date(at.getTime() + 1_200_000), status: 'confirmed' }).executeTakeFirstOrThrow();
        await changeStatus(reception, Number(r.insertId), 'checked_in');
        const visitId = (await db().selectFrom('visits').select('id').where('appointment_id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).id;
        const s = await openSession(await w.user(w.assistant), visitId, t.treatment);
        await addAction(await w.user(w.assistant), s, { code: 'note', details: { text: 'ترمیم' } });
        return s;
    };
    const sign = async (s: number, outcome?: string) => signSession(owner, s, { version: (await db().selectFrom('clinical_sessions').select('version').where('id', '=', s).executeTakeFirstOrThrow()).version, ...(outcome ? { outcome } : {}) });
    const statusOf = async (treatment: number) => (await db().selectFrom('patient_treatments').select('status').where('id', '=', treatment).executeTakeFirstOrThrow()).status;
    const openTask = (ref: string) => db().selectFrom('tasks').select(['id', 'title', 'assignee_role', 'assignee_staff_id']).where('open_ref', '=', ref).executeTakeFirst();

    it('goes round again when the doctor did not end it, with reception\'s booking task, until the desk ends it', async () => {
        const t = await start();
        const g = await versionGraph((await db().selectFrom('process_instances').select('process_version_id').where('id', '=', t.inst).executeTakeFirstOrThrow()).process_version_id);
        expect(g.stages[0].outcomes).toHaveLength(2);
        await sign(await session(t));
        expect(await statusOf(t.treatment)).toBe('active');
        const next = await w.openStage(t.patient);
        expect(next.iteration).toBe(2);
        const task = await openTask(`stage:${next.id}:book`);
        expect(task).toMatchObject({ assignee_role: 'reception' });
        expect(task!.title).toMatch(/نوبت جلسهٔ بعد/);

        await finishTreatment(reception, t.treatment, { note: 'کار تمام بود' });
        expect(await statusOf(t.treatment)).toBe('completed');
        expect(await openTask(`stage:${next.id}:book`)).toBeUndefined();
    });

    it('ends when the doctor chose «پایان درمان» at the signature', async () => {
        const t = await start();
        await sign(await session(t), 'done');
        expect(await statusOf(t.treatment)).toBe('completed');
    });

    it('adds the doctor\'s own next treatment to the file for reception, or starts it at once', async () => {
        const t = await start();
        const s = await session(t);
        const later = await continueFromSession(owner, s, { who: 'self', service_id: rct, teeth: [36] });
        const row = await db().selectFrom('treatment_plan_rows').select(['state', 'origin', 'amount', 'treatment_id']).where('id', '=', later.rowId!).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ state: 'proposed', origin: 'session', treatment_id: null });
        expect(Number(row.amount)).toBe(40_000_000);
        expect((await openTask(`plan_row:${later.rowId}`))?.title).toMatch(/عصب‌کشی آزمون/);

        const t2 = await start();
        const now = await continueFromSession(owner, await session(t2), { who: 'self', service_id: rct, teeth: [46], start_now: true });
        expect(now.started).toBe(true);
        const started = await db().selectFrom('treatment_plan_rows').select(['state', 'treatment_id']).where('id', '=', now.rowId!).executeTakeFirstOrThrow();
        expect(started.state).toBe('started');
        expect(await statusOf(started.treatment_id!)).toBe('active');
    });

    it('holds the treatment for a colleague\'s referral the patient returns from, then asks reception to book the return', async () => {
        const t = await start();
        await sign(await session(t));
        const s = (await db().selectFrom('clinical_sessions').select('id').where('treatment_id', '=', t.treatment).executeTakeFirstOrThrow()).id;
        const colleague = await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).where('id', '=', w.clinicianStaffId).executeTakeFirstOrThrow();
        const made = await continueFromSession(owner, s, { who: 'colleague', clinician_id: colleague.id, service_id: rct, teeth: [36], returns: true, note: 'عصب درگیر است' });
        const view = await instanceView(owner, t.inst);
        expect(view.open[0].plan_wait).toBe(true);
        expect(view.open[0].wait_label).toMatch(/منتظر ارجاع عصب‌کشی آزمون دندان 36/);
        expect(await openTask(`stage:${view.open[0].id}:book`)).toBeUndefined();
        expect((await openTask(`referral:${made.referralId}:colleague`))?.assignee_staff_id).toBe(colleague.id);

        const bundle = (await db().selectFrom('treatment_plan_rows').select('bundle_id').where('id', '=', made.rowId!).executeTakeFirstOrThrow()).bundle_id;
        await startTreatmentPlan(owner, bundle, { rows: [made.rowId], zero_price_ok: true });
        const row = await db().selectFrom('treatment_plan_rows').select('treatment_id').where('id', '=', made.rowId!).executeTakeFirstOrThrow();
        await finishTreatment(owner, row.treatment_id!, {});
        expect((await db().selectFrom('treatment_referrals').select('status').where('id', '=', made.referralId!).executeTakeFirstOrThrow()).status).toBe('done');
        const after = await instanceView(owner, t.inst);
        expect(after.open[0].plan_wait).toBe(false);
        expect((await openTask(`stage:${after.open[0].id}:book`))?.title).toMatch(/برگشت بیمار/);
        expect(await openTask(`referral:${made.referralId}:colleague`)).toBeUndefined();
    });

    it('follows an external referral with reception\'s task; closing it records the referral and asks for the return', async () => {
        const t = await start();
        const s = await session(t);
        await sign(s, 'done');
        const made = await continueFromSession(owner, s, { who: 'external', to_name: 'دکتر اندو', note: 'درمان ریشه', teeth: [36], returns: true });
        const follow = await openTask(`referral:${made.referralId}`);
        expect(follow).toMatchObject({ assignee_role: 'reception' });
        await completeTask(reception, follow!.id);
        expect((await db().selectFrom('treatment_referrals').select('status').where('id', '=', made.referralId!).executeTakeFirstOrThrow()).status).toBe('done');
        // The referring treatment had ended: the return is a task of its own.
        expect((await openTask(`referral:${made.referralId}:return`))?.title).toMatch(/برگشت بیمار/);
    });

    it('cancels a colleague\'s referral whose row the patient declined, or whose treatment stopped, and frees the wait', async () => {
        const t = await start();
        await sign(await session(t));
        const s = (await db().selectFrom('clinical_sessions').select('id').where('treatment_id', '=', t.treatment).executeTakeFirstOrThrow()).id;
        const colleague = await db().selectFrom('staff').select('id').where('clinic_id', '=', w.clinicId).where('is_clinician', '=', 1).executeTakeFirstOrThrow();
        const made = await continueFromSession(owner, s, { who: 'colleague', clinician_id: colleague.id, service_id: rct, teeth: [37], returns: true });
        const bundle = (await db().selectFrom('treatment_plan_rows').select('bundle_id').where('id', '=', made.rowId!).executeTakeFirstOrThrow()).bundle_id;
        await setRowState(owner, bundle, made.rowId!, { state: 'declined', reason: 'price' });
        expect((await db().selectFrom('treatment_referrals').select('status').where('id', '=', made.referralId!).executeTakeFirstOrThrow()).status).toBe('cancelled');
        expect((await instanceView(owner, t.inst)).open[0].plan_wait).toBe(false);

        const second = await continueFromSession(owner, s, { who: 'colleague', clinician_id: colleague.id, service_id: rct, teeth: [47], returns: true, start_now: true });
        const row = await db().selectFrom('treatment_plan_rows').select('treatment_id').where('id', '=', second.rowId!).executeTakeFirstOrThrow();
        await stopTreatment(owner, row.treatment_id!, 'بیمار منصرف شد');
        expect((await db().selectFrom('treatment_referrals').select('status').where('id', '=', second.referralId!).executeTakeFirstOrThrow()).status).toBe('cancelled');
    });

    it('lets only a doctor or the manager continue a session', async () => {
        const t = await start();
        const s = await session(t);
        await expect(continueFromSession(reception, s, { who: 'self', service_id: rct })).rejects.toMatchObject({ status: 403 });
        await expect(continueFromSession(owner, s, { who: 'external' })).rejects.toMatchObject({ errors: { to_name: expect.any(String) } });
    });
});

