/**
 * ORTHO Lab's pushes into the clinic (decisions/0352, owner's decision 2026-11-15: the lab's work status reaches the
 * clinic right away), at /api/lab/v1. Today one route: POST /case-status, a case's new state
 * (domain/lab/statusPush.ts).
 *
 * Rules it guarantees:
 * - every call carries a fresh HS256 token signed with the shared LAB_SECRET, like the patient app's bridge
 *   (http/appBridge.ts), but with its own audience `ortho-clinic-lab` so neither token is ever good for the other's
 *   routes; it names the clinic and holds the SHA-256 of the exact body bytes, so a token cannot carry another body;
 *   it lives at most five minutes and is compared in constant time;
 * - answers are JSON: 200 `{ ok, duplicate }`, 401 for a bad token, 404 `unknown_case`, 422 with field errors. The
 *   lab retries only a failure that may pass later (no answer, 5xx), so a 4xx here ends that event; the worker's
 *   periodic sync stays the fallback (domain/lab/readiness.ts).
 * Never: accept the clinic's own tokens (`iss: ortho-clinic`) or a patient-app token, or act for staff or a patient.
 */
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { config } from '../config.js';
import { receiveLabStatus } from '../domain/lab/statusPush.js';
import { runWithContext } from '../lib/context.js';
import { bearerOf, bridgeErrors, handle } from './appBridge.js';
import { throttle } from './router.js';

/** The audience of the lab's push tokens: distinct from the patient app's `ortho-clinic-app`. */
const AUDIENCE = 'ortho-clinic-lab';
/** A token lives at most this long: each push is signed fresh by the lab. */
const MAX_TTL_SECONDS = 300;

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sha256 = (raw: string | Buffer) => crypto.createHash('sha256').update(raw).digest('hex');

/** The lab's side of the handshake (the lab's statusPush.ts makes the same bytes; used by tests): HS256 over header.payload. */
export function signLabEventToken(clinicId: number, rawBody: string, secret: string, ttlSeconds = 60, now = Math.floor(Date.now() / 1000)): string {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(JSON.stringify({ iss: 'ortho-lab', aud: AUDIENCE, clinic_id: clinicId, body_sha256: sha256(rawBody), iat: now, exp: now + ttlSeconds }));
    return `${head}.${body}.${crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
}

/**
 * The clinic a valid, unexpired push token names for exactly these body bytes, else null. Pure; constant-time
 * signature check.
 */
export function verifyLabEventToken(token: string, rawBody: string | Buffer, secret: string, now = Math.floor(Date.now() / 1000)): { clinic_id: number } | null {
    const parts = token.split('.');
    if (parts.length !== 3 || !secret) return null;
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url'));
    const sent = Buffer.from(parts[2]);
    if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) return null;
    try {
        const c = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as Record<string, unknown>;
        if (c.iss !== 'ortho-lab' || c.aud !== AUDIENCE || !Number.isInteger(c.clinic_id) || c.body_sha256 !== sha256(rawBody)) return null;
        const iat = c.iat as number;
        const exp = c.exp as number;
        if (!Number.isInteger(iat) || !Number.isInteger(exp) || exp < now || iat > now + 60 || exp - iat > MAX_TTL_SECONDS) return null;
        return { clinic_id: c.clinic_id as number };
    } catch {
        return null;
    }
}

/** POST /case-status — one case's new state; see domain/lab/statusPush.ts `receiveLabStatus`. */
async function caseStatus(req: Request, res: Response) {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const who = verifyLabEventToken(bearerOf(req), raw, config.lab.secret);
    if (!who) return void res.status(401).json({ message: 'Unauthenticated.' });
    let body: unknown;
    try {
        body = JSON.parse(raw.toString('utf8'));
    } catch {
        return void res.status(400).json({ message: 'bad_json' });
    }
    const moved = await runWithContext({ userId: null, clinicId: who.clinic_id, ip: req.ip ?? null }, () => receiveLabStatus(who.clinic_id, body));
    res.json({ ok: true, duplicate: moved.duplicate });
}

/** The /api/lab/v1 router: mounted before sessions and CSRF, since the lab's token is the credential. */
export function labEventsApi(): express.Router {
    const r = express.Router();
    // The token covers the raw bytes, so the body is read as bytes and parsed only after the check.
    r.post('/case-status', throttle(600, 1, () => 'lab'), express.raw({ type: '*/*', limit: '16kb' }), handle(caseStatus));
    r.use(bridgeErrors);
    return r;
}
