/**
 * The signed-link screens of the patient app (decisions/0033): a visit's reminder (`r`, «می‌آیم» /
 * «لغو نوبت») and a waitlist offer (`w`, «قبول» / «نمی‌خواهم»), opened at
 * my.ortho.ir/<kind>/<clinic>.<token> and forwarded by ORTHO Lab to /api/app/v1/links/<kind>/<token>.
 *
 * Rules it guarantees:
 * - no account: the lab's token carries `scope: 'link'` and the clinic; the signed link token stays
 *   the permission for that one visit or offer, checked here exactly as on the clinic's own
 *   /r and /w pages (same functions, same signature key);
 * - a link of another clinic answers 404, as a forged one does;
 * - the same limits as the clinic's pages, per patient address (60 views, 20 answers per 10 minutes);
 * - answers are audited as on the clinic's pages, in the link's clinic and from the patient's address.
 * Never: accept an account token here, or show more than the link's own visit or offer.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import { config } from '../config.js';
import { cancelFromReminder, confirmFromReminder, reminderClinicId, reminderView } from '../domain/messaging/reminders.js';
import { acceptOffer, declineOffer, offerClinicId, offerView } from '../domain/scheduling/waitlist.js';
import { runWithContext } from '../lib/context.js';
import { HttpError } from '../lib/errors.js';
import { bearerOf, bridgeErrors, clientIpOf, handle, verifyAppToken } from './appBridge.js';
import { throttle } from './router.js';

interface LinkRequest extends Request {
    linkClinicId: number;
}

const tokenOf = (req: Request) => String(req.params.token);
const clinicOf = (req: Request) => (req as LinkRequest).linkClinicId;
const perPatient = (req: Request) => `link${clientIpOf(req)}`;
const views = throttle(60, 10, perPatient);
const answers = throttle(20, 10, perPatient);

/** Only the lab's link-scoped token; runs the rest in the clinic's audit context from the patient's address. */
function linkAuth(req: Request, res: Response, next: NextFunction) {
    const c = verifyAppToken(bearerOf(req), config.lab.secret);
    if (!c || c.scope !== 'link') return void res.status(401).json({ message: 'Unauthenticated.' });
    (req as LinkRequest).linkClinicId = c.clinic_id;
    runWithContext({ userId: null, clinicId: c.clinic_id, ip: clientIpOf(req) || null }, () => next());
}

/** 404 unless the link is genuine and belongs to the clinic the lab named. */
async function ownReminder(req: Request): Promise<string> {
    if ((await reminderClinicId(tokenOf(req))) !== clinicOf(req)) throw new HttpError(404);
    return tokenOf(req);
}
async function ownOffer(req: Request): Promise<string> {
    if ((await offerClinicId(tokenOf(req))) !== clinicOf(req)) throw new HttpError(404);
    return tokenOf(req);
}

/**
 * The /api/app/v1/links router:
 * - GET  /r/:token — `{ clinic, visit, upcoming, confirmed_by_patient, can_cancel, cancel_hours }`;
 * - POST /r/:token/confirm — «می‌آیم» (audited `appointment.patient_confirmed`); answers the fresh view;
 * - POST /r/:token/cancel — cancel under `cancel.patient` (422 when too late); answers the fresh view;
 * - GET  /w/:token — `{ clinic, offer, can_answer }`;
 * - POST /w/:token/accept — books or moves the visit (422 when the time is gone; audited `waitlist.accepted`);
 * - POST /w/:token/decline — stays on the list.
 * Errors: 401 without a link token, 404 for a forged, stale or other clinic's link, 429 over the limits.
 */
export function appLinks(): express.Router {
    const r = express.Router();
    r.use(linkAuth);
    r.get('/r/:token', views, handle(async (req, res) => res.json(await reminderView(await ownReminder(req)))));
    r.post('/r/:token/confirm', answers, handle(async (req, res) => {
        await confirmFromReminder(await ownReminder(req));
        res.json(await reminderView(tokenOf(req)));
    }));
    r.post('/r/:token/cancel', answers, handle(async (req, res) => {
        await cancelFromReminder(await ownReminder(req));
        res.json(await reminderView(tokenOf(req)));
    }));
    r.get('/w/:token', views, handle(async (req, res) => res.json(await offerView(await ownOffer(req)))));
    r.post('/w/:token/accept', answers, handle(async (req, res) => {
        await acceptOffer(await ownOffer(req));
        res.json(await offerView(tokenOf(req)));
    }));
    r.post('/w/:token/decline', answers, handle(async (req, res) => {
        await declineOffer(await ownOffer(req));
        res.json(await offerView(tokenOf(req)));
    }));
    r.use((_req, res) => void res.status(404).json({ message: 'not_found' }));
    r.use(bridgeErrors);
    return r;
}
