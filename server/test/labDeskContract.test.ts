/**
 * The lab desk contract (decisions/0034, 0035 and 0036): the clinic's lab client (domain/lab/desk.ts,
 * account.ts, people.ts and app/pairing.ts) against real answers of ORTHO Lab's `/api/clinic/v1`,
 * recorded by the lab's own test (its server/test/clinicDeskContract.test.ts) into
 * fixtures/lab-desk-contract.json (an identical copy of its docs/clinic-desk-contract.json).
 *
 * The lab checks that its answers keep the recorded shapes; this file checks that the clinic still
 * reads every part of them it shows: a renamed field turns into a missing value here.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import type { AppActor } from '../src/domain/app/actor.js';
import { labAccount, labSettings } from '../src/domain/lab/account.js';
import { deskCase, deskCases } from '../src/domain/lab/desk.js';
import { orderStatusOf } from '../src/domain/lab/orders.js';
import { lookUpLabPerson, signLookupToken } from '../src/domain/lab/people.js';
import { World } from './world.js';

interface Recorded {
    name: string;
    method: string;
    path: string;
    status: number;
    response: any;
}

const recorded = (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'lab-desk-contract.json'), 'utf8')) as { exchanges: Recorded[] }).exchanges;
const answer = (name: string) => recorded.find((e) => e.name === name)!;
const caseIdOf = (name: string) => Number(/\/cases\/(\d+)\/view/.exec(answer(name).path)![1]);

describe('the lab desk contract with ORTHO Lab', () => {
    let w: World;
    let server: ReturnType<express.Express['listen']>;
    const saved = { ...config.lab };
    const actor = (): AppActor => ({ clinic: { id: w.clinicId, name: 'مطب' }, doctor: { mobile: w.owner.mobile, name: 'دکتر' }, role: 'doctor', actorName: 'دکتر', doctorUserId: w.owner.id });

    beforeAll(async () => {
        w = await World.build();
        const app = express();
        // Answers with the recorded exchange for this method and path.
        app.use('/api/clinic/v1', (req, res) => {
            const e = recorded.find((x) => x.method === req.method && x.path === req.url);
            if (!e) return void res.status(500).json({ error: `no recorded ${req.method} ${req.url}` });
            res.status(e.status).json(e.response);
        });
        server = app.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        Object.assign(config.lab, { driver: 'http', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret: 'contract-secret' });
    });
    afterAll(async () => {
        Object.assign(config.lab, saved);
        await new Promise((r) => server.close(r));
    });

    it('lists the doctor\'s cases with their patient, service and step', async () => {
        const cases = await deskCases(actor());
        expect(cases.length).toBe(answer('cases.list').response.cases.length);
        for (const c of cases) expect(c).toMatchObject({ id: expect.any(Number), status: expect.any(String), step: expect.any(String), patient_name: expect.any(String), service: expect.any(String) });
        // A draft has no code until it is sent.
        for (const c of cases.filter((x) => x.status !== 'draft')) expect(c.code).toMatch(/^C-/);
    });

    it('reads a draft with its order form and the clinic record it came from', async () => {
        const v = await deskCase(actor(), caseIdOf('case.view.draft'));
        expect(v.case).toMatchObject({ status: 'draft', patient: 'نگار رضایی', service: expect.any(String), clinic_patient_id: 77 });
        expect(v.order_form).toMatchObject({ fields: expect.any(Array), addresses: [expect.objectContaining({ title: 'مطب ونک' })] });
        expect(v.requirements[0]).toEqual({ key: expect.any(String), label: expect.any(String), required: expect.any(Boolean) });
    });

    it('reads the steps, documents and the lab\'s request for records', async () => {
        const v = await deskCase(actor(), caseIdOf('case.view.records'));
        expect(v.steps.length).toBeGreaterThan(0);
        for (const s of v.steps) expect(s).toEqual({ key: expect.any(String), label: expect.any(String), status: expect.any(String) });
        for (const d of v.documents) expect(d).toMatchObject({ id: expect.any(Number), label: expect.any(String), name: expect.any(String), review_status: expect.any(String) });
        expect(v.messages).toEqual([expect.objectContaining({ kind: 'document_request', author: 'لابراتوار', from_doctor: false, resolved_at: null, body: 'لطفاً اسکن تازه بفرستید' })]);
    });

    it('reads a published plan with its price and installments in rials', async () => {
        const v = await deskCase(actor(), caseIdOf('case.view.proposal'));
        expect(v.can_decide).toBe(true);
        expect(v.plans).toEqual([
            expect.objectContaining({
                status: 'published',
                treatment_summary: 'بستن فضا',
                duration_weeks: 30,
                upper_stages: 14,
                price_rials: 10_000,
                installments: [{ label: 'پیش‌پرداخت', amount_rials: 5_000, due_days: 0 }, { label: 'قسط دوم', amount_rials: 5_000, due_days: 30 }],
                doctor_note: 'یادداشت',
            }),
        ]);
        expect(v.pay_on_approve).toEqual({ needed: true, package: false });
        expect(v.action_types).toHaveProperty('ipr');
    });

    it('reads the invoice and its installments while waiting for payment', async () => {
        const v = await deskCase(actor(), caseIdOf('case.view.payment'));
        const raw = answer('case.view.payment').response.billing.invoices[0];
        expect(v.billing!.invoices[0]).toMatchObject({ id: raw.id, number: raw.number, total_rials: raw.total * 10, due_rials: (raw.total - raw.paid) * 10 });
        expect(v.billing!.invoices[0].installments).toHaveLength(raw.installments.length);
        expect(v.billing!.invoices[0].installments[0]).toMatchObject({ id: raw.installments[0].id, label: raw.installments[0].label, blocking: true });
    });

    it('reads batches, shipments and clinical actions in production', async () => {
        const v = await deskCase(actor(), caseIdOf('case.view.production'));
        expect(v.production!.batches[0]).toMatchObject({ id: expect.any(Number), label: expect.any(String), status: expect.any(String) });
        expect(v.production!.shipments).toEqual([expect.objectContaining({ status: 'shipped', carrier: 'پست', tracking_code: 'TR-1', batches: [v.production!.batches[0].label] })]);
        expect(v.action_sets[0].items[0]).toEqual({ id: expect.any(Number), action_type: 'ipr', jaw: 'lower', stage_from: 3, stage_to: 3, teeth: [31, 41], doctor_instruction: 'IPR' });
    });

    it('reads the doctor\'s lab account and settings', async () => {
        const a = await labAccount(actor());
        expect(a.packages).toEqual([expect.objectContaining({ name: 'بسته ۵ تایی', service: expect.any(String), quantity: 5, remaining: 5, status: 'pending', invoice_id: expect.any(Number) })]);
        expect(a.on_sale).toEqual([expect.objectContaining({ price_rials: 50_000, unit_price_rials: 10_000, validity_days: 365 })]);
        expect(a.custom_on_sale).toEqual([{ service_id: expect.any(Number), service: expect.any(String), min_quantity: 5, max_quantity: 50, base_price_rials: 9_000 }]);
        expect(a.card).toMatchObject({ number: '6037990000000000' });
        const s = await labSettings(actor());
        expect(s.addresses[0]).toMatchObject({ title: 'مطب ونک', address: 'تهران، ونک' });
        expect(s.preferences).toHaveProperty('payment');
        expect(s.topics[0]).toEqual({ key: expect.any(String), label: expect.any(String), hours: expect.any(Number) });
        expect(s.requests[0]).toHaveProperty('body');
    });

    it('reads who a person is at the lab, with a token signed as the lab signs it', async () => {
        expect(await lookUpLabPerson({ sub: 'core-sub-contract', mobiles: [] })).toEqual({ doctor: { labDoctorId: expect.any(Number), mobile: expect.stringMatching(/^09\d{9}$/), name: expect.any(String) }, secretaryOf: [] });
        // The same vector as the lab's test/clinicPeople.test.ts.
        expect(signLookupToken({ sub: 'core-sub-1', mobiles: ['09120000001'] }, 'shared-vector-secret', 1760000000)).toBe(
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJvcnRoby1jbGluaWMiLCJhdWQiOiJwZW9wbGUubG9va3VwIiwic3ViIjoiY29yZS1zdWItMSIsIm1vYmlsZXMiOlsiMDkxMjAwMDAwMDEiXSwiaWF0IjoxNzYwMDAwMDAwLCJleHAiOjE3NjAwMDAwNjB9.5YFYMWFHkq13cZCik-Xh_ZpAqWfopTRXkfGr1e1sqoY',
        );
    });

    it('makes «اتصال اپلیکیشن» from the lab\'s pairing code', async () => {
        const account = Number(/\/patients\/(\d+)\/pair-code/.exec(answer('patient.pair_code').path)![1]);
        const patient = await w.patient();
        await db().updateTable('patients').set({ app_account_id: account, app_doctor_user_id: w.owner.id, app_treatment_type: 'fixed', app_attached_at: new Date() }).where('id', '=', patient).execute();
        const r = await (await w.as(w.reception)).post(`/patients/${patient}/app/pair-code`);
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ code: answer('patient.pair_code').response.code, link: answer('patient.pair_code').response.link });
    });

    it('reads a case\'s detail in the clinic\'s words for the periodic sync (since 2026-11-15, decisions/0352)', () => {
        const d = answer('case.detail.production').response;
        expect(d.status).toBe('active');
        expect(orderStatusOf(d, 'submitted')).toBe('production');
        expect(d.step).toEqual(expect.any(String));
    });
});
