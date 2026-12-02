/**
 * Refuses changes to a clinic of the multi-clinic cloud that is being handed to, or has moved to, its own clinic
 * server (decisions/0367, contract §11.3). Mounted after the signed-in user is known and before the routes.
 *
 * Rules: reads (GET, HEAD, OPTIONS) always pass, so staff can still look; signing in and out pass; any other
 * request of a staff or portal session of that clinic is answered 423 JSON or with the message as a flash error
 * and a redirect back. A write costs one primary-key read on the cloud, nothing elsewhere.
 * Never: decide from the request body.
 */
import type { RequestHandler } from 'express';
import { frozenMessage } from '../domain/handover/hold.js';
import { back, expectsJson, flash } from './inertia.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Sign-in and sign-out, staff and portal: a person must be able to leave and come back to read. */
const ALWAYS = [/^\/login(\/|$)/, /^\/logout$/, /^\/portal\/login(\/|$)/, /^\/portal\/logout$/];

/** The guard; see the module header. Side effect: a flash message on refusal. */
export const handoverGuard: RequestHandler = async (req, res, next) => {
    try {
        if (READ_METHODS.has(req.method) || ALWAYS.some((p) => p.test(req.path))) return next();
        const message = await frozenMessage(req.authUser?.clinic?.clinicId ?? req.portal?.clinicId);
        if (!message) return next();
        if (expectsJson(req)) return void res.status(423).json({ message, error: 'clinic_moving' });
        flash(req, { error: message });
        back(req, res);
    } catch (e) {
        next(e);
    }
};
