import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addAction, openSession, signSession } from '../src/domain/clinical/sessions.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { adjustLedger, reverseEntry } from '../src/domain/payments/ledger.js';
import { patientTimeline } from '../src/domain/patients/timeline.js';
import { startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { endVisit, startWalkIn } from '../src/domain/visits/visits.js';
import { World } from './world.js';

/** The patient's timeline from the sections' own records (decisions/0068). */
describe('patient timeline', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    let n = 0;
    const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, ++n)]);
    const staff = () => ({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' as const });
    const all = { payments: true, lab: true, sessionLinks: true, letters: true };

    const story = async () => {
        const patient = await w.patient();
        const owner = await w.user(w.owner);
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        const session = await openSession(owner, visit, treatment);
        await addAction(owner, session, { code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r014' } });
        const version = (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;
        await signSession(owner, session, { version, outcome: 'done', reason: 'قرارداد کاغذی است' });
        await uploadDocument(staff(), patient, { kind: 'opg' }, png());
        await uploadDocument(staff(), patient, { kind: 'ceph' }, png());
        await uploadDocument(staff(), patient, { kind: 'id_card', treatment_id: 'none' }, png());
        return { patient, treatment, visit, session };
    };

    it('reads treatments, sessions and documents, newest first, a day\'s documents as one line', async () => {
        const { patient, treatment, session } = await story();
        const events = await patientTimeline(w.clinicId, patient, all);
        const kinds = events.map((e) => e.kind);
        expect(kinds).toContain('treatment');
        expect(events.find((e) => e.kind === 'session')).toMatchObject({ key: `session:${session}`, treatment_id: treatment, detail: expect.stringContaining('سیم'), link: { route: 'sessions.show', id: session } });
        const docs = events.filter((e) => e.kind === 'document');
        expect(docs).toHaveLength(2);
        expect(docs.find((e) => e.treatment_id === treatment)).toMatchObject({ title: '۲ مدرک ثبت شد', detail: expect.stringContaining('OPG') });
        expect(docs.find((e) => e.treatment_id === null)?.title).toMatch(/^مدرک: /);
        const times = events.map((e) => new Date(e.at).getTime());
        expect([...times].sort((a, b) => b - a)).toEqual(times);
    });

    it('marks a stop and an ended visit, and leaves out what the viewer may not see', async () => {
        const { patient, treatment, visit } = await story();
        await endVisit(await w.user(w.reception), visit, {});
        await stopTreatment(await w.user(w.owner), treatment, 'بیمار منصرف شد');
        const events = await patientTimeline(w.clinicId, patient, { payments: false, lab: false, sessionLinks: false, letters: false });
        expect(events.find((e) => e.key === `treatment-end:${treatment}`)).toMatchObject({ warn: true, title: expect.stringMatching(/^توقف درمان/) });
        expect(events.some((e) => e.kind === 'visit')).toBe(true);
        expect(events.find((e) => e.kind === 'session')?.link).toBeNull();
        expect(events.some((e) => e.kind === 'stage' && e.warn)).toBe(true);
        expect(await patientTimeline(w.otherClinicId, patient, all)).toEqual([]);
    });

    it('shows ledger rows other than payments, with the invoice number and treatment, only with the money right (decisions/0273)', async () => {
        const { patient, treatment } = await story();
        const finance = await w.user(w.finance);
        const charge = await adjustLedger(finance, patient, { kind: 'charge', amount: 2_000_000, note: 'قالب', treatment_id: treatment });
        const reversal = await reverseEntry(finance, charge, { reason: 'اشتباه ثبت شد' });
        const invoice = (await db().selectFrom('patient_invoices').select('number').where('ledger_id', '=', charge).where('series', '=', 'invoice').executeTakeFirstOrThrow()).number;
        const events = await patientTimeline(w.clinicId, patient, all);
        expect(events.find((e) => e.key === `ledger:${charge}`)).toMatchObject({ kind: 'ledger', title: 'هزینه ۲۰۰٬۰۰۰ تومان', detail: `صورت‌حساب ${invoice.toLocaleString('fa-IR')} · قالب`, treatment_id: treatment });
        expect(events.find((e) => e.key === `ledger:${reversal}`)).toMatchObject({ title: expect.stringMatching(/^برگرداندن این ردیف/), treatment_id: treatment });
        expect(events.some((e) => e.kind === 'ledger' && e.title.startsWith('پرداخت'))).toBe(false);
        expect((await patientTimeline(w.clinicId, patient, { ...all, payments: false })).some((e) => e.kind === 'ledger')).toBe(false);
    });

    it('sends the timeline with the patient page', async () => {
        const { patient } = await story();
        const page = await (await w.as(w.reception)).page(`/patients/${patient}`);
        expect(page.body.props.timeline.length).toBeGreaterThan(2);
        // Only a stage's own task (decisions/0267) links out; nothing else in this story has a page.
        expect(page.body.props.timeline.every((e: { link: { route: string } | null }) => e.link === null || e.link.route === 'tasks.show')).toBe(true);
    });
});
