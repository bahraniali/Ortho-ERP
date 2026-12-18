/**
 * What every route behind ORTHO Lab's bridge shares (decisions/0025, 0033): the lab's per-call
 * token, the client address the lab vouches for, and the JSON error shape the lab passes on.
 *
 * Rules it guarantees:
 * - a token is HS256 over header.payload with LAB_SECRET, issuer `ortho-lab`, audience
 *   `ortho-clinic-app`, living at most five minutes; signatures are compared in constant time;
 * - a token with `scope: 'link'` names no account and is good only for the signed-link routes
 *   (http/appLinks.ts); an account token is never good there, and a link token never anywhere else.
 * Never: accept the clinic's own tokens to the lab (`iss: ortho-clinic`).
 */
import crypto from 'node:crypto';
import net from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { HttpError, ValidationError } from '../lib/errors.js';
import { errorSummary, logger } from '../lib/logger.js';
import { routeLabel } from './timing.js';

/** What the lab's token says. `scope: 'link'` carries `account_id: 0` and an empty mobile. */
export interface AppClaims {
    iss: 'ortho-lab';
    aud: 'ortho-clinic-app';
    clinic_id: number;
    account_id: number;
    mobile: string;
    /**
     * The clinic record the account was attached for, when the lab sends it (decisions/0389): the bridge then acts
     * only if that record holds this account. Optional, so a lab that does not send it keeps working.
     */
    clinic_patient_id?: number;
    scope?: 'link';
    iat: number;
    exp: number;
}

/** A token lives at most this long: each call is signed fresh by the lab. */
const MAX_TTL_SECONDS = 300;

const b64 = (s: string) => Buffer.from(s).toString('base64url');

/** The lab's side of the handshake (used by the lab's code and by tests): HS256 over header.payload. */
export function signAppToken(c: Pick<AppClaims, 'clinic_id' | 'account_id' | 'mobile' | 'scope' | 'clinic_patient_id'>, secret: string, ttlSeconds = 60, now = Math.floor(Date.now() / 1000)): string {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(JSON.stringify({ iss: 'ortho-lab', aud: 'ortho-clinic-app', ...c, iat: now, exp: now + ttlSeconds }));
    return `${head}.${body}.${crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
}

/** The claims of a valid, unexpired lab token, else null. Constant-time signature check. */
export function verifyAppToken(token: string, secret: string, now = Math.floor(Date.now() / 1000)): AppClaims | null {
    const parts = token.split('.');
    if (parts.length !== 3 || !secret) return null;
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url'));
    const sent = Buffer.from(parts[2]);
    if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) return null;
    try {
        const c = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as AppClaims;
        if (c.iss !== 'ortho-lab' || c.aud !== 'ortho-clinic-app') return null;
        if (!Number.isInteger(c.clinic_id) || !Number.isInteger(c.account_id) || typeof c.mobile !== 'string') return null;
        if (c.scope !== undefined && c.scope !== 'link') return null;
        if (c.clinic_patient_id !== undefined && !(Number.isInteger(c.clinic_patient_id) && c.clinic_patient_id > 0)) return null;
        // A missing or non-numeric iat made `exp - iat` NaN, which passed the TTL check (security audit 2026-11-09).
        if (!Number.isInteger(c.iat) || !Number.isInteger(c.exp) || c.exp < now || c.iat > now + 60 || c.exp - c.iat > MAX_TTL_SECONDS) return null;
        return c;
    } catch {
        return null;
    }
}

/** The bearer token of a request, or ''. */
export const bearerOf = (req: Request): string => req.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';

/**
 * The patient's own address as the lab forwards it in X-Client-Ip, read only after the lab's token
 * was checked (anyone else could write the header). Falls back to the caller's address, the lab's.
 */
export function clientIpOf(req: Request): string {
    const sent = req.get('x-client-ip')?.trim() ?? '';
    return net.isIP(sent) ? sent : (req.ip ?? '');
}

/** An async route handler whose errors reach the bridge's error handler. */
export const handle = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

/** The JSON error shape the lab passes on to the app: 422 with field errors, else status and message. */
export function bridgeErrors(err: unknown, req: Request, res: Response, _next: NextFunction) {
    if (err instanceof ValidationError) return void res.status(422).json({ message: err.message, errors: err.errors });
    if (err instanceof HttpError) return void res.status(err.status).json({ message: err.message === String(err.status) ? null : err.message });
    if ((err as { type?: string })?.type === 'entity.parse.failed') return void res.status(400).json({ message: 'bad_json' });
    if ((err as { type?: string })?.type === 'entity.too.large') return void res.status(413).json({ message: 'too_large' });
    // Never the URL or the raw error: the bridge's paths carry tokens and a database message can name a mobile
    // (security review 2026-12-18).
    logger.error({ route: routeLabel(req), ...errorSummary(err) }, 'app api error');
    res.status(500).json({ message: 'Server Error' });
}
