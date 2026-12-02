/**
 * Pages that only work live (desktop edition, decisions/0360, contract §9): the lab, Ortho.ir's
 * panel, the patient app, AI, the wallet's top-up and buying modules or packages all need a server
 * on the internet. On a clinic server without it they say «این بخش به اینترنت نیاز دارد» at once
 * instead of failing after a timeout.
 *
 * Rules it guarantees: only the desktop edition is ever stopped (a cloud server is on the internet,
 * and its pages keep today's errors); Ortho Core's reachability (domain/system/connectivity.ts,
 * remembered for a minute) stands for "the internet", because every live service is reached the
 * same way and Core is the one the clinic server always knows.
 * Never: block clinic work that runs on the clinic server's own data.
 */
import type { RequestHandler } from 'express';
import { HttpError } from '../lib/errors.js';
import { isDesktop } from '../domain/edition/edition.js';
import { coreReachable } from '../domain/system/connectivity.js';
import { back, expectsJson, flash } from './inertia.js';

/** What a live-only page says on a clinic server without internet (contract §9). */
export const NEEDS_INTERNET_MESSAGE = 'این بخش به اینترنت نیاز دارد';

/**
 * Route middleware: on the desktop edition without internet, a page answers 503 with the message
 * (the Error page), JSON answers 503 `{message}`, and a form goes back with the message as its
 * error; otherwise the route runs.
 */
export const needsInternet: RequestHandler = (req, res, next) => {
    if (!isDesktop()) return next();
    coreReachable().then((online) => {
        if (online) return next();
        if (expectsJson(req)) return void res.status(503).json({ message: NEEDS_INTERNET_MESSAGE });
        if (req.method === 'GET') return next(new HttpError(503, NEEDS_INTERNET_MESSAGE));
        flash(req, { error: NEEDS_INTERNET_MESSAGE });
        back(req, res);
    }, next);
};
