import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addActions, openSession } from '../src/domain/clinical/sessions.js';
import { myGaps } from '../src/domain/completion/gaps.js';
import { dayReport, visitCards } from '../src/domain/completion/visitWizard.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «ثبت گروهی»: unrecorded visits written late, one card after another or several at once (decisions/0083). */
describe('the unrecorded visits wizard', () => {
    let w: World;
    let patient: number;
    let treatment: number;
    const day = (n: number) => addDays(localDate(), n);

    /** A visit of the patient with the clinic's doctor, `n` days from today. */
    const visit = async (p: number, n: number, status: 'open' | 'done' = 'done') => {
        const r = await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: p, kind: 'walk_in', status, day: day(n), clinician_id: w.clinicianStaffId, arrived_at: zonedInstant(day(n), 600) }).executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const start = async (p: number) => {
        await startTreatment(await w.user(w.owner), p, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        return (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', p).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    };
    const sessionOfVisit = (v: number) => db().selectFrom('clinical_sessions').selectAll().where('visit_id', '=', v).executeTakeFirst();

    let written: number;
    let older: number;
    let recent: number;
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        treatment = await start(patient);
        // Five days ago the visit was written at the chair.
        written = await visit(patient, -5, 'open');
        const s = await openSession(await w.user(w.owner), written, treatment);
        await addActions(await w.user(w.owner), s, { actions: [{ code: 'note', details: { text: 'تعویض سیم و بستن الاستیک' } }] });
        await db().updateTable('visits').set({ status: 'done' }).where('id', '=', written).execute();
        older = await visit(patient, -10);
        recent = await visit(patient, -1);
    });

    it('shows each card with what the last sessions did, and counts each day', async () => {
        const { cards, total } = await visitCards(await w.user(w.owner), {});
        expect(total).toBe(2);
        const card = cards.find((c) => c.gap.ref.visit_id === recent)!;
        expect(card.previous[0]).toMatchObject({ day: day(-5), lines: [expect.stringContaining('تعویض سیم')] });
        expect(cards.find((c) => c.gap.ref.visit_id === older)!.previous).toEqual([]);
        const report = await dayReport(await w.user(w.owner));
        expect(report.find((d) => d.day === day(-5))).toEqual({ day: day(-5), recorded: 1, unrecorded: 0 });
        expect(report.find((d) => d.day === day(-1))).toEqual({ day: day(-1), recorded: 0, unrecorded: 1 });
        expect((await (await w.as(w.owner)).get('/completion/visits')).status).toBe(200);
        expect((await (await w.as(w.reception)).get('/completion/visits')).status).toBe(403);
    });

    it('writes «مثل دفعهٔ قبل» as a draft for the doctor, in the open stage only when nothing later was written', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.post(`/completion/visits/${older}/record`, { mode: 'previous' })).status).toBe(422); // nothing before it
        expect((await owner.post(`/completion/visits/${recent}/record`, { mode: 'previous' })).status).toBe(303);
        const s = (await sessionOfVisit(recent))!;
        expect(s).toMatchObject({ status: 'draft', treatment_id: treatment });
        expect(s.stage_instance_id).not.toBeNull();
        // The assistant writes the older one with a note; a later visit has a session, so no stage is touched.
        expect((await (await w.as(w.assistant)).post(`/completion/visits/${older}/record`, { mode: 'note', text: 'بازدید کوتاه، بدون تغییر' })).status).toBe(303);
        expect((await sessionOfVisit(older))!.stage_instance_id).toBeNull();
        const gaps = (await myGaps(await w.user(w.owner))).gaps.filter((g) => g.patient.id === patient).map((g) => g.type);
        expect(gaps).not.toContain('visit_unrecorded');
        expect(gaps.filter((t) => t === 'session_unsigned')).toHaveLength(3); // both late ones and the one written at the chair wait for the signature
        expect((await (await w.as(w.otherOwner)).post(`/completion/visits/${recent}/record`, { mode: 'note', text: 'هک' })).status).toBe(404);
    });

    it('writes several cards at once and names the ones it could not write', async () => {
        const first = await w.patient(w.clinicId, 'سارا');
        await start(first);
        const a = await visit(first, -2);
        const two = await w.patient(w.clinicId, 'نگار');
        await start(two);
        await startTreatment(await w.user(w.owner), two, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'upper', bracket: 'metal', months: '6' } }).catch(() => undefined);
        const b = await visit(two, -2);
        const twoTreatments = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', two).where('status', '=', 'active').execute()).length > 1;
        const r = await (await w.as(w.owner)).post('/completion/visits/batch', { visit_ids: [a, b], mode: 'note', text: 'کنترل ماهانه' });
        expect(r.status).toBe(303);
        expect(await sessionOfVisit(a)).toBeTruthy();
        expect(!!(await sessionOfVisit(b))).toBe(!twoTreatments); // two treatments: the card asks which one
    });
});
