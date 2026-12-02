/**
 * A stand-in for Ortho.ir's app API (`/api/v1/app`, the clinic ↔ Ortho.ir contract of phase 3,
 * clinic decisions/0032 and 0036) on 127.0.0.1 and a free port, in memory.
 *
 * It plays Ortho.ir's side as the real API does (Ortho.ir server/appApi.ts,
 * docs/integrations/clinic-app-api.md; the shared exchanges in fixtures/ortho-ir-app-contract.json
 * pin the shapes): one `clinic_app` key as `Authorization: Bearer` (else 401 `unauthenticated`), the
 * acting person in `X-Ortho-Acting-Sub` (unknown → 404 `not_linked`), each person's rights by role
 * (a doctor on their profile, a clinic manager on their clinic, a secretary for their doctor),
 * strict bodies (an unknown field is 422 with path ''), answers wrapped as the contract wraps them,
 * and 422 `{error:'invalid', errors:[{path, message}]}`. `api.down` plays an Ortho.ir that answers
 * 502; `api.calls` records "METHOD path sub" for every call, `api.lastQuery` the last query.
 */
import type { AddressInfo } from 'node:net';
import express, { type NextFunction, type Request, type Response } from 'express';

type Role = 'professional' | 'clinic_manager' | 'secretary';
interface Person {
    role: Role;
    /** The doctor (professional and secretary) or the clinic (clinic manager) the person acts for. */
    of: string;
}
type Row = Record<string, unknown> & { id: string };

const DOCTOR_FIELDS = ['title', 'academicRank', 'bio', 'city', 'province', 'district', 'address', 'officeAddress', 'phone', 'specialties', 'treatmentIds', 'experienceYears', 'latitude', 'longitude'];
const CLINIC_FIELDS = ['name', 'district', 'address', 'phone', 'receptionPhone', 'email', 'workingHours', 'managerName', 'description', 'hasParking', 'isEquipped3D', 'hasOPG', 'facilities', 'insurancePartners', 'latitude', 'longitude', 'neshanMapUrl'];

export async function startFakeOrthoIr(key: string) {
    const app = express();
    app.use(express.json());
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const api = {
        down: false,
        people: new Map<string, Person>(),
        calls: [] as string[],
        /** The query of the last call, as Ortho.ir parsed it. */
        lastQuery: {} as Record<string, unknown>,
        professionals: new Map<string, Row>([
            [
                'doc-1',
                {
                    id: 'doc-1', slug: 'dr-sara', fullName: 'دکتر سارا احمدی', medicalCode: '۱۲۳۴۵', title: 'متخصص ارتودنسی', bio: '', city: 'تهران', isVerified: true,
                    photoUrl: `/media/u/a.jpg`, officeBookingEnabled: true, allowClinicBookingOnProfile: false, workDays: [],
                    scheduleConfig: { availableDays: [], slotDurationMinutes: 30, maxDailyPatients: 12, isAcceptingNewPatients: true },
                },
            ],
        ]),
        clinics: new Map<string, Row>([['cl-1', { id: 'cl-1', slug: 'smile', name: 'کلینیک لبخند', city: 'تهران', isBookingActive: true, consultationDays: [], consultationShiftDescription: '' }]]),
        bookings: [] as Array<Row & { doctorId: string; status: string }>,
        leads: [] as Array<Row & { code: string; doctorId: string; status: string; createdAt: string; updatedAt?: string }>,
        affiliations: [] as Array<Row & { clinicId: string; doctorId: string; status: string }>,
        secretaries: [] as Array<{ id: string; doctorId: string; name: string; phone: string; email: string; isActive: boolean; createdAt: string }>,
        reviews: [] as Array<{ id: string; doctorId: string; patientFirstName: string; rating: number; comment: string | null; commentStatus: string | null; reply: string | null; submittedAt: string }>,
        /** PMS keys by owner (`doc:<id>` or `clinic:<id>`), as Ortho.ir's integrations list them (no secrets). */
        keys: [] as Array<{ owner: string; id: string; name: string; prefix: string; webhookUrl: string | null; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }>,
        /** Busy-time feeds as sent (`PUT /busy`, Ortho.ir decisions/0044), by `<doctor>/<feed>`. */
        busy: new Map<string, { from: string; until: string; busy: Array<{ start: string; end: string }> }>(),
        /** False plays an Ortho.ir from before 4.3.0, which has no `/busy` (404 `not_found`). */
        hasBusy: true,
    };

    const fail = (res: Response, status: number, error: string, extra: object = {}) => void res.status(status).json({ error, ...extra });
    const invalid = (res: Response, path: string, message: string) => fail(res, 422, 'invalid', { errors: [{ path, message }] });
    const who = (res: Response) => res.locals.person as Person;
    const doctorOf = (p: Person) => (p.role === 'clinic_manager' ? null : p.of);
    const only = (...roles: Role[]) => (_req: Request, res: Response, next: NextFunction) => (roles.includes(who(res).role) ? next() : fail(res, 403, 'forbidden', { message: 'This user may not do this.' }));
    /** Ortho.ir's schemas are strict: a field it does not know is 422 on path ''. */
    const unknownKey = (body: Record<string, unknown>, allowed: string[]) => Object.keys(body).find((k) => !allowed.includes(k));
    const view = (r: Row, kind: 'doctors' | 'clinics') => ({ ...r, profileUrl: `${url}/${kind}/${String(r.slug)}` });

    app.use('/api/v1/app', (req, res, next) => {
        if (api.down) return fail(res, 502, 'down');
        api.calls.push(`${req.method} ${req.path} ${req.get('x-ortho-acting-sub') ?? '-'}`);
        api.lastQuery = { ...req.query };
        if (req.get('authorization') !== `Bearer ${key}`) return fail(res, 401, 'unauthenticated', { message: 'Invalid or revoked clinic-app key' });
        const person = api.people.get(req.get('x-ortho-acting-sub') ?? '');
        if (!person) return fail(res, 404, 'not_linked', { message: 'This person has no Ortho.ir account yet.' });
        res.locals.person = person;
        next();
    });

    const r = express.Router();
    r.get('/me', (_req, res) => {
        const p = who(res);
        const user = { name: 'کاربر', phone: null };
        res.json(p.role === 'clinic_manager' ? { role: p.role, user, clinic: view(api.clinics.get(p.of)!, 'clinics') } : { role: p.role, user, professional: view(api.professionals.get(p.of)!, 'doctors') });
    });

    r.get('/profile', (_req, res) => {
        const p = who(res);
        res.json(p.role === 'clinic_manager' ? { clinic: view(api.clinics.get(p.of)!, 'clinics') } : { professional: view(api.professionals.get(p.of)!, 'doctors') });
    });
    r.put('/profile', (req, res) => {
        const p = who(res);
        if (p.role === 'secretary') return fail(res, 403, 'forbidden', { message: 'A secretary cannot change the doctor profile.' });
        const extra = unknownKey(req.body, p.role === 'clinic_manager' ? CLINIC_FIELDS : DOCTOR_FIELDS);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        if (typeof req.body.bio === 'string' && req.body.bio.includes('http')) return invalid(res, 'bio', 'نشانی وب در معرفی مجاز نیست.');
        const row = (p.role === 'clinic_manager' ? api.clinics : api.professionals).get(p.of)!;
        Object.assign(row, req.body);
        res.json(p.role === 'clinic_manager' ? { clinic: view(row, 'clinics') } : { professional: view(row, 'doctors') });
    });

    const scheduleOf = (d: Row) => ({ scheduleConfig: d.scheduleConfig ?? null, workDays: d.workDays ?? [] });
    r.get('/schedule', only('professional', 'secretary'), (_req, res) => void res.json(scheduleOf(api.professionals.get(who(res).of)!)));
    r.put('/schedule', only('professional', 'secretary'), (req, res) => {
        const extra = unknownKey(req.body, ['scheduleConfig', 'workDays']);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        const config = req.body.scheduleConfig as Record<string, unknown> | undefined;
        if (!config || !Array.isArray(config.availableDays)) return invalid(res, 'scheduleConfig.availableDays', 'Invalid input: expected array');
        if (Number(config.slotDurationMinutes) < 5) return invalid(res, 'scheduleConfig.slotDurationMinutes', 'Too small: expected number to be >=5');
        const d = api.professionals.get(who(res).of)!;
        d.scheduleConfig = config;
        res.json(scheduleOf(d));
    });

    const doctorBooking = (d: Row) => ({ officeBookingEnabled: d.officeBookingEnabled !== false, allowClinicBookingOnProfile: d.allowClinicBookingOnProfile === true });
    const clinicBooking = (c: Row) => ({ isBookingActive: c.isBookingActive === true, consultationDays: c.consultationDays ?? [], consultationShiftDescription: c.consultationShiftDescription ?? '' });
    r.get('/booking-settings', (_req, res) => {
        const p = who(res);
        res.json(p.role === 'clinic_manager' ? clinicBooking(api.clinics.get(p.of)!) : doctorBooking(api.professionals.get(p.of)!));
    });
    r.put('/booking-settings', (req, res) => {
        const p = who(res);
        const clinic = p.role === 'clinic_manager';
        const extra = unknownKey(req.body, clinic ? ['isBookingActive', 'consultationDays', 'consultationShiftDescription'] : ['officeBookingEnabled', 'allowClinicBookingOnProfile']);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        const row = (clinic ? api.clinics : api.professionals).get(p.of)!;
        Object.assign(row, req.body);
        res.json(clinic ? clinicBooking(row) : doctorBooking(row));
    });

    const mine = <T extends { doctorId: string }>(rows: T[], p: Person) => rows.filter((x) => x.doctorId === doctorOf(p) || (p.role === 'clinic_manager' && (x as { clinicId?: string }).clinicId === p.of));
    const instant = (v: unknown) => (typeof v === 'string' && !Number.isNaN(new Date(v).getTime()) ? new Date(v) : null);
    r.get('/bookings', (req, res) => {
        for (const k of ['from', 'to']) if (req.query[k] !== undefined && !instant(req.query[k])) return invalid(res, k, `${k} must be an ISO date`);
        res.json({ bookings: mine(api.bookings, who(res)), hasMore: false });
    });
    r.post('/bookings/:id/status', (req, res) => {
        const b = mine(api.bookings, who(res)).find((x) => x.id === req.params.id);
        if (!b) return fail(res, 404, 'not_found', { message: 'Booking not found.' });
        const extra = unknownKey(req.body, ['status', 'notifyPatient']);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        // A panel rule: Ortho.ir answers it as 422 with the Persian sentence (appApi.ts appApiErrors).
        if (b.status === 'cancelled') return fail(res, 422, 'invalid', { message: 'این نوبت لغو شده است.', errors: [{ path: '', message: 'این نوبت لغو شده است.' }] });
        b.status = req.body.status;
        res.json({ booking: b });
    });

    r.get('/leads', (req, res) => {
        const since = instant(req.query.since);
        if (req.query.since !== undefined && !since) return invalid(res, 'since', 'since must be an ISO date');
        const leads = mine(api.leads, who(res))
            .map((l) => ({ ...l, updatedAt: l.updatedAt ?? l.createdAt }))
            .filter((l) => !since || new Date(l.updatedAt) > since)
            .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
        res.json({ leads, nextSince: leads.length ? leads[leads.length - 1].updatedAt : (since ?? new Date(0)).toISOString(), hasMore: false });
    });
    r.post('/leads/:id/status', (req, res) => {
        const l = mine(api.leads, who(res)).find((x) => x.id === req.params.id);
        if (!l) return fail(res, 404, 'not_found');
        l.status = req.body.status;
        l.updatedAt = new Date().toISOString();
        res.json({ lead: l });
    });

    const affiliationsOf = (p: Person) => api.affiliations.filter((a) => (p.role === 'clinic_manager' ? a.clinicId === p.of : p.role === 'professional' && a.doctorId === p.of));
    r.get('/affiliations', (_req, res) => void res.json({ affiliations: affiliationsOf(who(res)) }));
    r.get('/doctors', only('clinic_manager'), (req, res) => {
        const q = String(req.query.q ?? '');
        const latin = (v: string) => v.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
        const found = [...api.professionals.values()].filter((d) => !q || String(d.fullName).includes(q) || latin(String(d.medicalCode)) === latin(q));
        res.json({ doctors: found.map((d) => ({ id: d.id, name: d.fullName, medicalCode: d.medicalCode, city: d.city, province: null, photoUrl: d.photoUrl, profileUrl: `${url}/doctors/${String(d.slug)}` })) });
    });
    r.post('/affiliations', only('clinic_manager'), (req, res) => {
        const extra = unknownKey(req.body, ['doctorId', 'message']);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        const doctor = api.professionals.get(String(req.body.doctorId));
        if (!doctor) return fail(res, 404, 'not_found', { message: 'Doctor not found.' });
        const a = { id: `af-${api.affiliations.length + 1}`, clinicId: who(res).of, doctorId: doctor.id, doctorName: String(doctor.fullName), status: 'pending', requestedBy: 'clinic', requestedAt: new Date().toISOString(), ...(req.body.message ? { message: req.body.message } : {}) };
        api.affiliations.push(a);
        res.status(201).json({ affiliation: a });
    });
    r.post('/affiliations/:id/respond', (req, res) => {
        const a = affiliationsOf(who(res)).find((x) => x.id === req.params.id);
        if (!a) return fail(res, 404, 'not_found', { message: 'Affiliation not found.' });
        if (who(res).role !== 'professional') return fail(res, 403, 'forbidden', { message: 'This user may not do this.' });
        if (!['approve', 'reject'].includes(req.body.action)) return invalid(res, 'action', 'Invalid option: expected one of "approve"|"reject"');
        a.status = req.body.action === 'approve' ? 'approved' : 'rejected';
        res.json({ affiliation: a });
    });
    r.delete('/affiliations/:id', (req, res) => {
        const a = affiliationsOf(who(res)).find((x) => x.id === req.params.id);
        if (!a) return fail(res, 404, 'not_found', { message: 'Affiliation not found.' });
        a.status = 'terminated';
        if (req.query.reason) a.terminationReason = String(req.query.reason);
        res.json({ affiliation: a });
    });

    r.get('/secretaries', only('professional', 'secretary'), (_req, res) => void res.json({ secretaries: api.secretaries.filter((s) => s.doctorId === who(res).of).map(({ doctorId: _d, ...s }) => s) }));
    r.post('/secretaries', only('professional'), (req, res) => {
        const extra = unknownKey(req.body, ['name', 'phone', 'email']);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        const s = { id: `sec-${api.secretaries.length + 1}`, doctorId: who(res).of, name: req.body.name, phone: req.body.phone, email: req.body.email ?? '', isActive: true, createdAt: new Date().toISOString() };
        api.secretaries.push(s);
        const { doctorId: _d, ...secretary } = s;
        res.status(201).json({ secretary });
    });
    r.delete('/secretaries/:id', only('professional'), (req, res) => {
        const i = api.secretaries.findIndex((s) => s.id === req.params.id && s.doctorId === who(res).of);
        if (i < 0) return fail(res, 404, 'not_found', { message: 'Secretary not found.' });
        api.secretaries.splice(i, 1);
        res.json({ ok: true });
    });

    r.get('/reviews', only('professional', 'clinic_manager'), (_req, res) => void res.json({ reviews: mine(api.reviews, who(res)) }));
    r.get('/stats', (_req, res) => {
        const reviews = mine(api.reviews, who(res));
        const average = reviews.length ? Math.round((reviews.reduce((n, x) => n + x.rating, 0) / reviews.length) * 10) / 10 : null;
        res.json({
            profileViews: null,
            bookingsByMonth: [{ month: '2026-10', bookings: mine(api.bookings, who(res)).length, completed: 0, cancelled: 0 }],
            leadsByMonth: [],
            reviews: { count: reviews.length, average },
            performance: {},
        });
    });
    // Connections (Ortho.ir's clinicApp/integrations.ts): the doctor's office keys or the clinic's; a secretary none.
    const keyOwner = (p: Person) => (p.role === 'clinic_manager' ? `clinic:${p.of}` : `doc:${p.of}`);
    const connections = only('professional', 'clinic_manager');
    const keyView = ({ owner: _o, ...k }: (typeof api.keys)[number]) => k;
    r.get('/integrations/keys', connections, (_req, res) => void res.json({ keys: api.keys.filter((k) => k.owner === keyOwner(who(res))).reverse().map(keyView) }));
    r.post('/integrations/keys', connections, (req, res) => {
        const extra = unknownKey(req.body, ['name', 'webhookUrl']);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        if (typeof req.body.name !== 'string' || req.body.name.trim().length < 2) return invalid(res, 'name', 'Too small: expected string to have >=2 characters');
        if (req.body.webhookUrl !== undefined && !String(req.body.webhookUrl).startsWith('https://')) return invalid(res, 'webhookUrl', 'وب‌هوک باید https باشد.');
        const n = api.keys.length + 1;
        const k = { owner: keyOwner(who(res)), id: `key-${n}`, name: req.body.name.trim(), prefix: `pfx${n}`.padEnd(8, '0'), webhookUrl: req.body.webhookUrl ?? null, createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null };
        api.keys.push(k);
        res.status(201).json({ key: keyView(k), secret: `ortho_${k.prefix}_${'s'.repeat(32)}`, webhookSecret: k.webhookUrl ? `whsec_${'w'.repeat(32)}${n}` : null });
    });
    r.post('/integrations/keys/:id/revoke', connections, (req, res) => {
        const k = api.keys.find((x) => x.id === req.params.id && x.owner === keyOwner(who(res)));
        if (!k) return fail(res, 404, 'not_found', { message: 'کلید یافت نشد.' });
        k.revokedAt ??= new Date().toISOString();
        res.json({ key: keyView(k) });
    });
    r.put('/busy', (req, res, next) => (api.hasBusy ? next() : fail(res, 404, 'not_found', { message: 'No such clinic-app endpoint.' })), only('professional'), (req, res) => {
        const extra = unknownKey(req.body, ['feed', 'from', 'until', 'busy']);
        if (extra) return invalid(res, '', `Unrecognized key: "${extra}"`);
        const named = (req.body.busy as Array<Record<string, unknown>>).findIndex((b) => Object.keys(b).some((k) => k !== 'start' && k !== 'end'));
        if (named >= 0) return invalid(res, `busy.${named}`, 'Unrecognized key');
        const { feed, from, until, busy } = req.body;
        api.busy.set(`${doctorOf(who(res))}/${feed}`, { from, until, busy });
        res.json({ busy: { feed, intervals: busy.length, from, until, receivedAt: new Date().toISOString() } });
    });
    r.use((_req, res) => fail(res, 404, 'not_found', { message: 'No such clinic-app endpoint.' }));
    app.use('/api/v1/app', r);

    return { url, api, close: () => new Promise<void>((done) => server.close(() => done())) };
}
