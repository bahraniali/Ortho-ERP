/**
 * The case-state push contract with ORTHO Lab (decisions/0352): real answers of the clinic's
 * POST /api/lab/v1/case-status to the requests the lab sends, recorded in fixtures/lab-status-contract.json. The lab
 * keeps an identical copy (its docs/clinic-status-contract.json) and checks there that its sender still sends the
 * recorded request shape and reads these answers (its server/test/clinicStatusContract.test.ts).
 *
 * Here each recorded request is replayed with a fresh token and must keep the recorded status and answer shape (keys
 * and value types). With `CONTRACT_WRITE=1` the exchanges are recorded instead; an old exchange is never edited, a
 * new one is appended with `since`, and the file is copied to the lab afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { signLabEventToken } from '../src/http/labEventsApi.js';
import { World } from './world.js';

const FILE = path.join(import.meta.dirname, 'fixtures', 'lab-status-contract.json');
const WRITE = process.env.CONTRACT_WRITE === '1';
const PATH = '/api/lab/v1/case-status';
const CASE_ID = 41;

interface Recorded {
    name: string;
    since: string;
    method: string;
    path: string;
    request: unknown;
    status: number;
    response: unknown;
}

/** The shape of a JSON value: scalar types and sorted object keys. */
function shapeOf(v: unknown): unknown {
    if (v === null) return 'null';
    if (Array.isArray(v)) return v.length ? [shapeOf(v[0])] : [];
    if (typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, shapeOf((v as Record<string, unknown>)[k])]));
    return typeof v;
}

const event = { event_id: '6b7d0c52-6f1e-4a51-9f3e-0d6c1a9c2b10', case_id: CASE_ID, code: 'C-0041', status: 'production', step: 'در حال ساخت.', reached_at: '2026-11-15T08:30:00.000Z' };
/** The exchanges this file records, in order (each depends on the ones before it). */
const PLAN: Array<{ name: string; request: Record<string, unknown>; status: number; secret?: string }> = [
    { name: 'case_status.accepted', request: event, status: 200 },
    { name: 'case_status.duplicate', request: event, status: 200 },
    { name: 'case_status.unknown_case', request: { ...event, event_id: '0f0e3c1a-2b6d-4c55-8a1e-7d9b3e2f4a60', case_id: 999 }, status: 404 },
    { name: 'case_status.invalid', request: { ...event, event_id: '9a3c4b5d-1e2f-4a6b-8c7d-0e1f2a3b4c5d', status: 'teleported' }, status: 422 },
    { name: 'case_status.unauthenticated', request: event, status: 401, secret: 'not-the-shared-secret' },
];

describe('the case-state push contract recorded for ORTHO Lab', () => {
    let w: World;
    const recorded: Recorded[] = [];
    const stored = WRITE ? new Map<string, Recorded>() : new Map((JSON.parse(fs.readFileSync(FILE, 'utf8')) as { exchanges: Recorded[] }).exchanges.map((e) => [e.name, e]));

    beforeAll(async () => {
        w = await World.build();
        const patient = await w.patient(w.clinicId, 'نگار');
        await db().insertInto('lab_orders').values({ clinic_id: w.clinicId, patient_id: patient, lab_case_id: CASE_ID, lab_code: 'C-0041', service: 'aligner', status: 'submitted', created_by: w.owner.id, created_at: new Date(), updated_at: new Date() }).execute();
    });
    afterAll(() => {
        if (WRITE) fs.writeFileSync(FILE, JSON.stringify({ about: 'Recorded answers of Ortho Clinic\'s POST /api/lab/v1/case-status to ORTHO Lab\'s pushes (decisions/0352); see server/test/labStatusContract.test.ts. Identical copy in ORTHO Lab: docs/clinic-status-contract.json.', exchanges: recorded }, null, 2) + '\n');
    });

    for (const step of PLAN) {
        it(`${step.name}: ${step.status}`, async () => {
            const sent = WRITE ? step.request : stored.get(step.name)?.request;
            expect(sent, `${step.name} is recorded`).toBeDefined();
            const raw = JSON.stringify(sent);
            const token = signLabEventToken(w.clinicId, raw, step.secret ?? config.lab.secret);
            const res = await request(w.app).post(PATH).set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/json').send(raw);
            expect(res.status, `${step.name}: ${JSON.stringify(res.body)}`).toBe(step.status);
            recorded.push({ name: step.name, since: '2026-11-15', method: 'POST', path: '/case-status', request: sent, status: res.status, response: res.body });
            if (!WRITE) expect(shapeOf(res.body), `${step.name}: the answer's shape changed`).toEqual(shapeOf(stored.get(step.name)!.response));
        });
    }
});
