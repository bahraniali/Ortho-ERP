/**
 * The patient app's bridge into the clinic (owner's scenario S7, decisions/0025): ORTHO Lab serves
 * the app and forwards a patient's visits, booking, cancelling and paying here, at /api/app/v1.
 *
 * Every call carries a short-lived HS256 token the lab signs with the shared LAB_SECRET
 * (`iss: ortho-lab`, `aud: ortho-clinic-app`, the clinic and the app account). The account must be
 * attached to a patient of that clinic; the patient then acts as in the portal, for themselves only
 * (`PortalIdentity.appPatientId`), under the same clinic policies.
 *
 * Since decisions/0033 the app also has what the web portal had: documents (list, view, upload),
 * card-to-card payment with its receipt, a guardian acting for the children whose records carry the
 * account's mobile (header `X-Clinic-Patient`, the portal's guardian rights), and the signed-link
 * screens under /links (http/appLinks.ts).
 *
 * Guarantees: JSON in and out (files as bytes), no session or cookies; nothing about another
 * patient or clinic; a payment's return address is only ever the app's own origin; opening a
 * document is audited (`document.viewed`), uploads are stored encrypted as in the portal.
 * Never: accept the clinic's own tokens to the lab (`iss: ortho-clinic`) or the lab's link tokens
 * here, or act for staff.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { moduleOn } from '../domain/app/modules.js';
import { patientJourney } from '../domain/bpms/journey.js';
import { DOCUMENT_LABELS, PATIENT_KINDS, documentFile, listDocuments, uploadDocument } from '../domain/patients/documents.js';
import { attachReceipt, clinicPaymentMethods, paymentOptions, startOnlinePayment, submitCardPayment } from '../domain/payments/payments.js';
import { bookingLock, lockMessage } from '../domain/payments/bookingLock.js';
import { patientPlans, startInstallmentPayment } from '../domain/payments/plans.js';
import { appOffers, chooseInApp } from '../domain/services/offerChoice.js';
import { appFile, chooseFileRow } from '../domain/treatments/fileApp.js';
import { appPeople, appointmentOf, portalBook, portalCancel, portalHome, portalJoinWaitlist, portalLeaveWaitlist, portalMove, portalMoveSlots, portalSlots, requirePerson, type PortalIdentity } from '../domain/portal/portal.js';
import { isMirror } from '../domain/edition/edition.js';
import { BOOKING_REQUESTED, requestPortalBooking } from '../domain/sync/commandIntake.js';
import { runWithContext } from '../lib/context.js';
import { HttpError, ValidationError } from '../lib/errors.js';
import { bearerOf, bridgeErrors, handle, verifyAppToken } from './appBridge.js';
import { appLinks } from './appLinks.js';
import { patientClub } from '../domain/club/club.js';
import { sendFile } from './controllers/portal.js';
import { route } from './routeTable.js';
import { throttle, upload } from './router.js';

export { signAppToken, verifyAppToken } from './appBridge.js';

/** Where a payment may send the patient back: the app's own origins (LAB_URL's, plus LAB_APP_ORIGINS). */
export function allowedReturnUrl(url: unknown): string | null {
    if (typeof url !== 'string' || url.length > 500) return null;
    try {
        const u = new URL(url);
        const origins = [new URL(config.lab.url).origin, ...config.lab.appOrigins];
        return origins.includes(u.origin) ? u.toString() : null;
    } catch {
        return null;
    }
}

interface AppRequest extends Request {
    appWho: PortalIdentity & { appPatientId: number };
    /** The lab's account, its mobile and the patient the clinic attached it to. */
    appAccount: { id: number; mobile: string; attachedPatientId: number };
}

const who = (req: Request) => (req as AppRequest).appWho;
const idOf = (req: Request, name: string) => {
    const n = Number(req.params[name]);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(404);
    return n;
};
const bodyOf = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body : {});
const startOf = (req: Request) => (typeof req.query.start === 'string' ? req.query.start : undefined);
const queryText = (req: Request, key: string) => (typeof req.query[key] === 'string' ? (req.query[key] as string) : '');
/** Limits per app account: every call comes from the lab's address, so the address says nothing. */
const perAccount = (req: Request) => `app${(req as AppRequest).appAccount.id}`;

/**
 * Check the token and find the patient behind the app account; runs the rest in that clinic's audit
 * context. The account's patient is the one record holding it (and, when the token names `clinic_patient_id`,
 * that record). `X-Clinic-Patient` picks another person from GET /people (a guardian's child); without it
 * the account acts for its attached patient. 401 for a bad or link-scoped token, 404 `not_attached`
 * for an account with no patient here, 404 for a person the account may not act for.
 */
async function authenticate(req: Request, res: Response, next: NextFunction) {
    try {
        const c = verifyAppToken(bearerOf(req), config.lab.secret);
        if (!c || c.scope) return void res.status(401).json({ message: 'Unauthenticated.' });
        // One record holds an account (unique key, decisions/0389): never "the first row" of several. A link the
        // migration found shared (`app_link_conflict`) signs no one in until staff detach it.
        const p = await db()
            .selectFrom('patients as p')
            .innerJoin('clinics as c', 'c.id', 'p.clinic_id')
            .select(['p.id'])
            .where('p.clinic_id', '=', c.clinic_id)
            .where('p.app_account_id', '=', c.account_id)
            .where('p.app_link_conflict', '=', 0)
            .$if(c.clinic_patient_id !== undefined, (q) => q.where('p.id', '=', c.clinic_patient_id!))
            .where('c.is_active', '=', 1)
            .executeTakeFirst();
        if (!p) return void res.status(404).json({ message: 'not_attached' });
        const picked = Number(req.get('x-clinic-patient') ?? p.id);
        let appWho: AppRequest['appWho'] = { clinicId: c.clinic_id, mobile: c.mobile, appPatientId: p.id };
        if (picked !== p.id) {
            const person = (await appPeople(c.clinic_id, c.mobile, p.id)).find((x) => x.patient_id === picked);
            if (!person) return void res.status(404).json({ message: 'not_yours' });
            appWho = { ...appWho, appPatientId: person.patient_id, appRights: { relation: person.relation, can_book: person.can_book, can_pay: person.can_pay } };
        }
        (req as AppRequest).appWho = appWho;
        (req as AppRequest).appAccount = { id: c.account_id, mobile: c.mobile, attachedPatientId: p.id };
        runWithContext({ userId: null, clinicId: c.clinic_id, portalMobile: c.mobile, ip: req.ip ?? null }, () => next());
    } catch (e) {
        next(e);
    }
}

/** Booking, moving and the waitlist are the full clinic's; a clinic with the app only answers 403. */
async function clinicModule(req: Request, res: Response, next: NextFunction) {
    try {
        if (!(await moduleOn(who(req).clinicId, 'clinic'))) return void res.status(403).json({ message: 'module_off' });
        next();
    } catch (e) {
        next(e);
    }
}

/**
 * GET /home — the patient's visits (upcoming and the last 90 days), stages they may book, waitlist
 * entries, what they owe (visits waiting for payment, open installments), whether online and
 * card-to-card payment and booking are on, the person acted for with their rights, and
 * `booking_lock` (decisions/0078): null, or `{ level: warn|block, message, amount, installment_ids }`
 * when an installment is overdue; at `block` a new booking is refused until it is paid.
 */
async function home(req: Request, res: Response) {
    const w = who(req);
    const [h, clinic, methods, plans, booking, lock, journey] = await Promise.all([
        portalHome(w),
        db().selectFrom('clinics').select(['name', 'phone']).where('id', '=', w.clinicId).executeTakeFirstOrThrow(),
        clinicPaymentMethods(w.clinicId),
        patientPlans(w.clinicId, w.appPatientId),
        moduleOn(w.clinicId, 'clinic'),
        bookingLock(db(), w.clinicId, w.appPatientId, null),
        patientJourney(w.clinicId, w.appPatientId),
    ]);
    const installments = plans
        .filter((p) => p.status === 'active')
        .flatMap((p) => p.installments.filter((i) => i.remaining > 0).map((i) => ({ ...i, plan: p.title })));
    res.json({
        clinic: { name: clinic.name, phone: clinic.phone },
        person: h.people[0] ?? null,
        booking,
        online_payment: methods.zarinpal,
        card_payment: !!methods.card,
        visits: h.appointments,
        // «مسیر درمان من» (decisions/0109): the lab passes /home on as it is, so the app reads it here.
        journey,
        to_book: booking ? h.to_book : [],
        waitlist: h.waitlist,
        installments,
        booking_lock: lock && { level: lock.level, message: lockMessage(lock), amount: lock.amount, installment_ids: lock.installments.map((i) => i.id) },
    });
}

/** GET /people — everyone this account may act for here (the attached patient first), for the app's switcher. */
async function people(req: Request, res: Response) {
    const a = (req as AppRequest).appAccount;
    const list = await appPeople(who(req).clinicId, a.mobile, a.attachedPatientId);
    res.json({ people: list.map((p) => ({ id: p.patient_id, name: p.name, relation: p.relation, can_book: p.can_book, can_pay: p.can_pay, attached: p.attached })) });
}

/** POST /visits/:visit/pay and /installments/:installment/pay share the gateway callback and the return check. */
function returnUrlOf(req: Request): string {
    const url = allowedReturnUrl(bodyOf(req).return_url);
    if (!url) throw ValidationError.of('return_url', 'نشانی بازگشت معتبر نیست.');
    return url;
}
const callbackUrl = () => `${config.appUrl}${route('portal.pay.callback')}`;

/** Documents (decisions/0033): the list, one file, and a patient's upload, as in the web portal. */
const documents = {
    /** GET /documents — the person's documents (payment receipts left out) and the kinds a patient may send. */
    async list(req: Request, res: Response) {
        const w = who(req);
        res.json({ documents: await listDocuments(w.clinicId, w.appPatientId, { forPatient: true }), kinds: PATIENT_KINDS.map((k) => ({ value: k, label: DOCUMENT_LABELS[k] ?? k })) });
    },
    /** GET /documents/:document — the decrypted bytes, never cached. Audited (`document.viewed`). 404 for anyone else's. */
    async show(req: Request, res: Response) {
        const w = who(req);
        sendFile(res, await documentFile(w.clinicId, idOf(req, 'document'), [w.appPatientId], { forPatient: true }));
    },
    /**
     * POST /documents?kind=&title= — the file as the raw body (images and PDFs, 16 MB, checked by its
     * bytes), stored encrypted and marked pending until staff accept it. 201 `{ id }`; 422 for a bad kind or file.
     */
    async store(req: Request, res: Response) {
        const w = who(req);
        const id = await uploadDocument({ clinicId: w.clinicId, userId: null, source: 'patient' }, w.appPatientId, { kind: queryText(req, 'kind'), title: queryText(req, 'title') || null }, req.body, { kinds: PATIENT_KINDS });
        res.status(201).json({ id });
    },
};

/** Card-to-card (decisions/0033): what is owed and the clinic's card, the transfer's details, then its receipt. */
const card = {
    /** GET /visits/:visit/pay — `{ due, submitted, status, due_at, methods }` for a visit this person may pay. */
    async options(req: Request, res: Response) {
        const id = idOf(req, 'visit');
        await appointmentOf(who(req), id, 'pay');
        res.json(await paymentOptions(who(req).clinicId, id));
    },
    /** POST /visits/:visit/pay/card `{ tracking_code, card_last4? }` — 201 `{ payment_id }`, for finance to check. 422 when nothing is owed or card is off. */
    async submit(req: Request, res: Response) {
        const id = idOf(req, 'visit');
        await appointmentOf(who(req), id, 'pay');
        res.status(201).json({ payment_id: await submitCardPayment(who(req), id, bodyOf(req)) });
    },
    /** POST /payments/:payment/receipt — the receipt image as the raw body, for a transfer this account sent. 404 otherwise. */
    async receipt(req: Request, res: Response) {
        await attachReceipt(who(req), idOf(req, 'payment'), req.body);
        res.json({ ok: true });
    },
};

/** The /api/app/v1 router: mounted before sessions and CSRF, since the lab's token is the credential. */
export function appApi(): express.Router {
    const r = express.Router();
    r.use('/links', appLinks());
    r.use(express.json({ limit: '64kb' }));
    r.use(authenticate);
    r.get('/home', handle(home));
    r.get('/people', handle(people));
    r.get('/stages/:stage/slots', clinicModule, handle(async (req, res) => res.json(await portalSlots(who(req), idOf(req, 'stage'), startOf(req)))));
    r.post(
        '/visits',
        clinicModule,
        handle(async (req, res) => {
            const b = bodyOf(req);
            // On the clinic's cloud copy a booking is a request the clinic server confirms (decisions/0365): 202 `{request_id, message}`.
            if (isMirror()) {
                const r = await requestPortalBooking(who(req), { stage_instance_id: Number(b.stage_instance_id), day: String(b.day ?? ''), start: String(b.start ?? ''), idempotency_key: typeof b.idempotency_key === 'string' ? b.idempotency_key : null });
                return void res.status(202).json({ request_id: r.id, status: 'pending', message: BOOKING_REQUESTED });
            }
            const placed = await portalBook(who(req), { stage_instance_id: Number(b.stage_instance_id), day: String(b.day ?? ''), start: String(b.start ?? ''), idempotency_key: typeof b.idempotency_key === 'string' ? b.idempotency_key : null });
            res.status(placed.duplicate ? 200 : 201).json({ id: placed.id });
        }),
    );
    r.post('/visits/:visit/cancel', handle(async (req, res) => { await portalCancel(who(req), idOf(req, 'visit')); res.json({ ok: true }); }));
    r.get('/visits/:visit/slots', clinicModule, handle(async (req, res) => res.json(await portalMoveSlots(who(req), idOf(req, 'visit'), startOf(req)))));
    r.post(
        '/visits/:visit/move',
        clinicModule,
        handle(async (req, res) => {
            const b = bodyOf(req);
            res.json({ id: await portalMove(who(req), idOf(req, 'visit'), { day: String(b.day ?? ''), start: String(b.start ?? '') }) });
        }),
    );
    r.get('/visits/:visit/pay', handle(card.options));
    r.post(
        '/visits/:visit/pay',
        handle(async (req, res) => {
            const id = idOf(req, 'visit');
            await appointmentOf(who(req), id, 'pay');
            res.json({ url: await startOnlinePayment(who(req), id, callbackUrl(), returnUrlOf(req)) });
        }),
    );
    r.post('/visits/:visit/pay/card', throttle(10, 10, perAccount), handle(card.submit));
    r.post('/payments/:payment/receipt', throttle(10, 10, perAccount), upload, handle(card.receipt));
    r.post(
        '/installments/:installment/pay',
        handle(async (req, res) => {
            // A guardian pays a child's installment only with the guardian's «پرداخت» right, as for visits.
            await requirePerson(who(req), who(req).appPatientId, 'pay');
            res.json({ url: await startInstallmentPayment({ ...who(req), patientId: who(req).appPatientId }, idOf(req, 'installment'), callbackUrl(), returnUrlOf(req)) });
        }),
    );
    r.post(
        '/booking-lock/pay',
        handle(async (req, res) => {
            // «پرداخت برای نوبت» (decisions/0078): the oldest overdue installment, through the gateway;
            // the app shows the lock again if more are still overdue after it.
            await requirePerson(who(req), who(req).appPatientId, 'pay');
            const lock = await bookingLock(db(), who(req).clinicId, who(req).appPatientId, null);
            if (!lock) throw ValidationError.of('payment', 'قسط معوقی نمانده است.');
            res.json({ url: await startInstallmentPayment({ ...who(req), patientId: who(req).appPatientId }, lock.installments[0].id, callbackUrl(), returnUrlOf(req)) });
        }),
    );
    // «پیشنهاد درمان» (decisions/0188): the open offers, and the patient's level and plan; a guardian
    // chooses for a child only with the «پرداخت» right, as the choice decides what will be owed.
    r.get('/offers', handle(async (req, res) => {
        await requirePerson(who(req), who(req).appPatientId);
        res.json({ offers: await appOffers(who(req).clinicId, who(req).appPatientId) });
    }));
    r.post('/offers/:offer/choose', throttle(20, 10, perAccount), handle(async (req, res) => {
        await requirePerson(who(req), who(req).appPatientId, 'pay');
        await chooseInApp(who(req).clinicId, who(req).appPatientId, idOf(req, 'offer'), bodyOf(req));
        res.json({ offers: await appOffers(who(req).clinicId, who(req).appPatientId) });
    }));
    // «پروندهٔ درمان» (decisions/0307): what replaced new offers, the open file's proposed rows in the patient's words,
    // and the patient's level among those a row offers; the same «پرداخت» right as offers', as the choice sets a price.
    r.get('/file', handle(async (req, res) => {
        await requirePerson(who(req), who(req).appPatientId);
        res.json({ file: await appFile(who(req).clinicId, who(req).appPatientId) });
    }));
    r.post('/file/rows/:row/choose', throttle(20, 10, perAccount), handle(async (req, res) => {
        await requirePerson(who(req), who(req).appPatientId, 'pay');
        await chooseFileRow(who(req).clinicId, who(req).appPatientId, idOf(req, 'row'), bodyOf(req));
        res.json({ file: await appFile(who(req).clinicId, who(req).appPatientId) });
    }));
    // «باشگاه بیماران» (decisions/0335): points, level and rewards; `{enabled:false}` while the clinic has it off.
    r.get('/club', handle(async (req, res) => {
        await requirePerson(who(req), who(req).appPatientId);
        res.json({ club: await patientClub(who(req).clinicId, who(req).appPatientId) });
    }));
    r.get('/documents', handle(documents.list));
    r.get('/documents/:document', handle(documents.show));
    r.post('/documents', throttle(30, 10, perAccount), upload, handle(documents.store));
    r.post(
        '/waitlist',
        clinicModule,
        handle(async (req, res) => {
            const b = bodyOf(req);
            res.status(201).json({ id: await portalJoinWaitlist(who(req), { appointment_id: b.appointment_id ? Number(b.appointment_id) : null, stage_instance_id: b.stage_instance_id ? Number(b.stage_instance_id) : null }) });
        }),
    );
    r.delete('/waitlist/:entry', clinicModule, handle(async (req, res) => { await portalLeaveWaitlist(who(req), idOf(req, 'entry')); res.json({ ok: true }); }));
    r.use((_req, res) => void res.status(404).json({ message: 'not_found' }));
    r.use(bridgeErrors);
    return r;
}
