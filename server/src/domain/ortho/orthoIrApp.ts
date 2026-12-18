/**
 * The clinic's client of Ortho.ir's app API (`/api/v1/app`, decisions/0032): the doctor's, clinic
 * manager's and secretary's Ortho.ir work, done from inside the clinic (owner's decision
 * 2026-10-25: doctors and secretaries enter only at clinic.ortho.ir; Ortho.ir's own panels redirect here).
 *
 * Every call carries the clinic's one `clinic_app` key (`Authorization: Bearer`, ORTHO_IR_APP_KEY)
 * and `X-Ortho-Acting-Sub`: the Ortho Core `sub` of the signed-in clinic user. Ortho.ir resolves
 * that person to its own user and acts with exactly that user's rights (a doctor on their profile,
 * a clinic manager on their clinic, a secretary for their doctor), so the clinic never decides who
 * may change what on Ortho.ir.
 *
 * Rules it guarantees:
 * - a resident (Core's doctor kind, copied at sign-in) is never sent: Ortho.ir is closed to
 *   residents (Core's decisions/0010) and the page explains that instead;
 * - a user without a Core `sub` is linked to Core first (`ensureCoreLink`); one Core cannot reach
 *   is told so, never acted for under somebody else's sub;
 * - Ortho.ir's answers become one of the typed errors below: `not_linked` (no Ortho.ir page yet),
 *   422 field errors (shown on the form), a refusal with Ortho.ir's message, or "unreachable";
 * - writes send only the fields the contract names (whitelists below), in the contract's shapes;
 *   Ortho.ir checks them again. The contract is pinned by a shared file of exchanges
 *   (test/fixtures/ortho-ir-app-contract.json, Ortho.ir's docs/integrations/clinic-app-contract.json)
 *   that both sides test against.
 *
 * Never: log the key, a request body or a patient's name or phone (only paths and statuses);
 * keep a copy of Ortho.ir's data beyond the lead bridge (domain/ortho/orthoIrLeads.ts).
 */
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { addDays, zonedInstant } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { ensureCoreLink } from '../identity/coreSignIn.js';

/** Ortho.ir is slow from Iran at times; a page waits at most this long before saying so. */
const CALL_TIMEOUT_MS = 8_000;

/** The section is on when the server has Ortho.ir's address and the `clinic_app` key. */
export const orthoIrAppEnabled = (): boolean => !!config.orthoIr.url && !!config.orthoIr.appKey;

/**
 * Why the section cannot show Ortho.ir's data for this person:
 * - `off`: the server has no Ortho.ir address or key (the Ortho team sets them in Core);
 * - `no_account`: the user has no Ortho account (Core) the clinic could act for;
 * - `resident`: Ortho.ir has no pages for residents;
 * - `not_linked`: Ortho.ir knows nobody with this account (no Ortho.ir profile yet);
 * - `forbidden`: Ortho.ir refused this part for the user's role there;
 * - `unreachable`: Ortho.ir did not answer, answered 5xx or refused the clinic's key.
 */
export type OrthoIrState = 'off' | 'no_account' | 'resident' | 'not_linked' | 'forbidden' | 'unreachable';

/** A call that cannot be done for the reason in `state`; the page or flash words it in Persian. */
export class OrthoIrAppError extends Error {
    constructor(readonly state: OrthoIrState) {
        super(state);
        this.name = 'OrthoIrAppError';
    }
}

/**
 * Who the clinic acts for: a clinic user (their Core `sub` and doctor kind are read from `users`), or a newcomer
 * Core just signed in who has no user here yet, by their `sub` alone (only to ask who they are on Ortho.ir,
 * decisions/0384).
 */
export type Acting = { userId: number } | { sub: string };

/**
 * The Core `sub` the clinic sends for this user. Throws OrthoIrAppError `resident` for a
 * resident, `no_account` when the user has no Core account and none can be made now.
 * Side effect: may link the user to Core (`user.core_linked`, through ensureCoreLink).
 */
export async function actingSub(acting: Acting): Promise<string> {
    if ('sub' in acting) return acting.sub;
    const u = await db().selectFrom('users').select(['platform_sub', 'doctor_kind']).where('id', '=', acting.userId).executeTakeFirstOrThrow();
    if (u.doctor_kind === 'resident') throw new OrthoIrAppError('resident');
    if (u.platform_sub) return u.platform_sub;
    // Only when the clinic talks to Core's sign-in API at all; otherwise there is nobody to ask.
    const sub = config.core.url && config.core.clientId ? await ensureCoreLink(acting.userId) : null;
    if (!sub) throw new OrthoIrAppError('no_account');
    return sub;
}


type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/**
 * Ortho.ir's error body: `{error, message?, errors?}`, where `errors` lists `{path, message}` with
 * the full path of the field in the request (`''` for the request as a whole, e.g. an unknown field).
 */
interface ErrorBody {
    error?: string;
    message?: string;
    errors?: Array<{ path?: string; message?: string }>;
}

/**
 * One call to Ortho.ir's app API for the acting user. Result: the parsed JSON body.
 * Throws OrthoIrAppError (see OrthoIrState) or ValidationError for Ortho.ir's 422 and other refusals.
 * Side effect: a write Ortho.ir accepted is audited `ortho_ir.app_write` (method and route only),
 * so the clinic's log shows who changed their Ortho.ir page from here; `opts.audit: false` leaves out
 * the worker's own refreshes (the busy-time feed, decisions/0350), which no person made.
 */
export async function callOrthoIr<T>(acting: Acting, method: Method, path: string, body?: object, opts: { audit?: boolean } = {}): Promise<T> {
    if (!orthoIrAppEnabled()) throw new OrthoIrAppError('off');
    const sub = await actingSub(acting);
    let res: Response;
    try {
        res = await fetch(`${config.orthoIr.url}/api/v1/app${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${config.orthoIr.appKey}`,
                'X-Ortho-Acting-Sub': sub,
                Accept: 'application/json',
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
    } catch {
        logger.warn({ path: routeOf(path) }, 'Ortho.ir did not answer');
        throw new OrthoIrAppError('unreachable');
    }
    const json = (await res.json().catch(() => ({}))) as T & ErrorBody;
    if (!res.ok) throw toError(res.status, json, path);
    if (method !== 'GET' && opts.audit !== false && 'userId' in acting) await audit('ortho_ir.app_write', { type: 'user', id: acting.userId }, { method, route: routeOf(path) });
    return json;
}

/** The path without ids or query, for the log (ids of visits and leads are not for the journal). */
const routeOf = (path: string) => path.split('?')[0].replace(/\/[^/]*\d[^/]*/g, '/:id');

function toError(status: number, json: ErrorBody, path: string): Error {
    if (status === 404 && json.error === 'not_linked') return new OrthoIrAppError('not_linked');
    if (status === 422) return new ValidationError(fieldErrors(json));
    // A user who is no doctor, secretary or clinic manager there has no Ortho.ir page to manage.
    if (status === 403 && json.error === 'role_not_supported') return new OrthoIrAppError('not_linked');
    // `forbidden` (this role may not) or `inactive` (switched off). Ortho.ir words these in English
    // for developers, so the user reads the clinic's Persian sentence for the state instead.
    if (status === 403) return new OrthoIrAppError('forbidden');
    // 401 is the clinic's key (missing, revoked) and 429 the key's hourly limit: the Ortho team's fix, not the doctor's.
    logger.warn({ path: routeOf(path), status, error: json.error }, 'Ortho.ir refused the call');
    if (status === 401 || status === 429 || status >= 500) return new OrthoIrAppError('unreachable');
    return ValidationError.of('ortho_ir', json.message ?? 'ارتو این درخواست را نپذیرفت.');
}

/**
 * Ortho.ir's 422 errors as the clinic's form errors, one sentence per field. The schedule is sent
 * inside `scheduleConfig`, while its form names fields from the config itself, so that prefix is
 * dropped; an error on the whole request (path '') or without errors goes to `ortho_ir`.
 */
function fieldErrors(json: ErrorBody): Record<string, string> {
    const out: Record<string, string> = {};
    for (const e of json.errors ?? []) {
        const field = (e.path ?? '').replace(/^scheduleConfig\.?/, '') || 'ortho_ir';
        out[field] ??= e.message ?? '';
    }
    if (!Object.keys(out).length) out.ortho_ir = json.message ?? 'مقدارها را ارتو نپذیرفت.';
    return out;
}

/** An ISO instant for the start of a clinic day (Ortho.ir filters by instants, the clinic thinks in Tehran days). */
const dayStart = (day: string) => zonedInstant(day, 0).toISOString();
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ---- Who the user is on Ortho.ir ----

/** The user's role on Ortho.ir: a doctor (`professional`), a clinic manager or a doctor's secretary. */
export type OrthoIrRole = 'professional' | 'clinic_manager' | 'secretary';

/** A doctor's or clinic's record as Ortho.ir sends it; `profileUrl` is its public page. */
type PublicRecord = Record<string, unknown> & { id: string; slug?: string; profileUrl?: string };

/** `GET /me`: the role, the user's name, and the doctor's (also for a secretary) or the clinic's record. */
export interface OrthoIrMe {
    role: OrthoIrRole;
    user?: { name: string; phone: string | null };
    professional?: PublicRecord & { fullName?: string };
    clinic?: PublicRecord & { name?: string };
}

/** Who the acting user is on Ortho.ir. Throws OrthoIrAppError `not_linked` when nobody. */
export function orthoIrMe(acting: Acting): Promise<OrthoIrMe> {
    return callOrthoIr<OrthoIrMe>(acting, 'GET', '/me');
}

// ---- Public profile ----

/**
 * The doctor's public profile fields the doctor may change (Ortho.ir's DOCTOR_SELF_FIELDS, its
 * limits). Name, medical code, verification, rating and photo are Ortho.ir's to set: sending them is 422.
 */
const DOCTOR_PROFILE = z
    .object({
        title: z.string().trim().max(120),
        academicRank: z.string().trim().max(120),
        bio: z.string().trim().max(5000),
        province: z.string().trim().max(40),
        city: z.string().trim().max(40),
        district: z.string().trim().max(60),
        address: z.string().trim().max(300),
        officeAddress: z.string().trim().max(300),
        phone: z.string().trim().max(20),
        specialties: z.array(z.string().trim().min(1).max(80)).max(30),
        experienceYears: z.coerce.number().int().min(0).max(70),
        latitude: z.coerce.number().min(-90).max(90),
        longitude: z.coerce.number().min(-180).max(180),
    })
    .partial();

/**
 * The clinic's public fields a clinic manager may change (Ortho.ir's CLINIC_SELF_FIELDS). The city
 * and province are not among them: Ortho.ir places a clinic, the clinic does not move itself.
 */
const CLINIC_PROFILE = z
    .object({
        description: z.string().trim().max(5000),
        district: z.string().trim().max(60),
        address: z.string().trim().max(300),
        phone: z.string().trim().max(20),
        receptionPhone: z.string().trim().max(20),
        workingHours: z.string().trim().max(200),
        hasParking: z.boolean(),
        isEquipped3D: z.boolean(),
        hasOPG: z.boolean(),
        facilities: z.array(z.string().trim().min(1).max(80)).max(30),
    })
    .partial();

/** `GET /profile`: the doctor's (or, for a clinic manager, the clinic's) public record. */
export async function orthoIrProfile(acting: Acting): Promise<Record<string, unknown>> {
    const json = await callOrthoIr<{ professional?: PublicRecord; clinic?: PublicRecord }>(acting, 'GET', '/profile');
    return json.clinic ?? json.professional ?? {};
}

/** An Ortho.ir doctor's page as a newcomer's arrival needs it: the id Ortho.ir keeps and the name on the page. */
export interface OrthoIrPage {
    id: string;
    fullName: string;
}

/**
 * Whether the person Core vouched for (`sub`) is a doctor with a page on Ortho.ir (decisions/0384). Ortho.ir links an
 * unknown `sub` by the person's verified mobiles (its decisions/0002). Result: the doctor, or null for anyone else (no
 * page, a secretary or a clinic manager). Throws OrthoIrAppError `off` or `unreachable`.
 */
export async function orthoIrDoctorOf(sub: string): Promise<OrthoIrPage | null> {
    try {
        const json = await callOrthoIr<{ professional?: { id?: unknown; fullName?: unknown } }>({ sub }, 'GET', '/profile');
        const p = json.professional;
        return p && typeof p.id === 'string' && p.id ? { id: p.id, fullName: typeof p.fullName === 'string' ? p.fullName : '' } : null;
    } catch (e) {
        if (e instanceof OrthoIrAppError && (e.state === 'not_linked' || e.state === 'forbidden')) return null;
        throw e;
    }
}

/**
 * `PUT /profile` with only the fields this role may change. Throws ValidationError (the clinic's
 * check or Ortho.ir's 422). Ortho.ir records the change on its side.
 */
export async function saveOrthoIrProfile(acting: Acting, role: OrthoIrRole, input: unknown): Promise<void> {
    const fields = parse(role === 'clinic_manager' ? CLINIC_PROFILE : DOCTOR_PROFILE, input);
    await callOrthoIr(acting, 'PUT', '/profile', fields);
}

// ---- Office schedule ----

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'ساعت را به شکل ۰۹:۳۰ بنویسید.');
/** Ortho.ir's week, Saturday first, as it stores day names. */
export const WEEK_DAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'] as const;

/**
 * Ortho.ir's `scheduleConfig` (DoctorScheduleConfig), as the form edits it. A shift kept at one of
 * the doctor's clinics carries `clinicId`/`clinicName`; they are sent back untouched so saving the
 * office week never moves those shifts.
 */
const SCHEDULE = z
    .object({
        weeklySchedule: z
            .array(
                z.object({
                    day: z.enum(WEEK_DAYS),
                    isActive: z.boolean(),
                    shifts: z
                        .array(
                            z.object({
                                id: z.string().max(40),
                                start: HHMM,
                                end: HHMM,
                                label: z.string().trim().max(60).optional(),
                                clinicId: z.string().max(80).optional(),
                                clinicName: z.string().max(120).optional(),
                            }),
                        )
                        .max(4)
                        .refine((s) => s.every((x) => x.start < x.end), 'پایان هر شیفت باید بعد از شروع آن باشد.'),
                }),
            )
            .max(7),
        slotDurationMinutes: z.coerce.number().int().min(10).max(120),
        maxDailyPatients: z.coerce.number().int().min(1).max(100),
        isAcceptingNewPatients: z.boolean(),
        notes: z.string().trim().max(500).optional(),
        blockedDates: z.array(DAY).max(366).optional(),
        photoConsultEnabled: z.boolean().optional(),
        // Toman, as Ortho.ir keeps deposits (its v1.5); the clinic's own amounts stay in rials.
        depositAmount: z.coerce.number().int().min(0).max(100_000_000).optional(),
    })
    // Ortho.ir still books from `availableDays`; deriving it from the active days keeps the two in step.
    .transform((s) => ({ scheduleConfig: { ...s, availableDays: s.weeklySchedule.filter((d) => d.isActive && d.shifts.length).map((d) => d.day) } }));

/** `GET /schedule`: the doctor's office schedule (scheduleConfig), or `{}` when none is set. */
export async function orthoIrSchedule(acting: Acting): Promise<Record<string, unknown>> {
    return (await callOrthoIr<{ scheduleConfig: Record<string, unknown> | null }>(acting, 'GET', '/schedule')).scheduleConfig ?? {};
}

/**
 * `PUT /schedule` with `{ scheduleConfig }`: the whole week, slot length, daily cap and days off.
 * Throws ValidationError.
 */
export async function saveOrthoIrSchedule(acting: Acting, input: unknown): Promise<void> {
    await callOrthoIr(acting, 'PUT', '/schedule', parse(SCHEDULE, input));
}

// ---- Booking settings ----

/** A doctor's switches: booking at the office, and offering the clinics they work in on their page. */
const DOCTOR_BOOKING = z.object({ officeBookingEnabled: z.boolean(), allowClinicBookingOnProfile: z.boolean() }).partial();
/** A clinic's: taking bookings at all, and its first-visit days. */
const CLINIC_BOOKING = z
    .object({ isBookingActive: z.boolean(), consultationDays: z.array(z.enum(WEEK_DAYS)).max(7), consultationShiftDescription: z.string().trim().max(300) })
    .partial();

/** `GET /booking-settings`: a doctor's switches or a clinic's booking days, by the user's role there. */
export async function orthoIrBookingSettings(acting: Acting): Promise<Record<string, unknown>> {
    return callOrthoIr<Record<string, unknown>>(acting, 'GET', '/booking-settings');
}

/** `PUT /booking-settings` with the fields of this role only (Ortho.ir refuses the other side's). Throws ValidationError. */
export async function saveOrthoIrBookingSettings(acting: Acting, role: OrthoIrRole, input: unknown): Promise<void> {
    await callOrthoIr(acting, 'PUT', '/booking-settings', parse(role === 'clinic_manager' ? CLINIC_BOOKING : DOCTOR_BOOKING, input));
}

// ---- Bookings (first consultations booked on Ortho.ir) ----

/**
 * A first-consultation booking as Ortho.ir's app API lists it (its PMS shape). `slotStart` is
 * ISO; `createdAt` and `preferredDate` may be Ortho.ir's Jalali display strings.
 */
export interface OrthoIrBooking {
    id: string;
    leadCode: string | null;
    patientName: string;
    phone: string | null;
    status: string;
    slotStart: string | null;
    durationMinutes: number | null;
    preferredDate?: string | null;
    location: { type: 'office' | 'clinic'; name?: string; clinicId?: string; doctorId?: string };
    doctorName?: string | null;
    notes: string | null;
    createdAt?: string;
}

/** The status changes a doctor, clinic or secretary makes on a booking (Ortho.ir's own set). */
export const BOOKING_ACTIONS = ['confirmed', 'cancelled', 'completed', 'no_show'] as const;

/**
 * `GET /bookings?from&to` for Tehran days `from`..`to` (both included): Ortho.ir takes instants and
 * an exclusive end, so `to` becomes the start of the next day. Throws ValidationError for a bad range.
 */
export async function orthoIrBookings(acting: Acting, from: string, to: string): Promise<OrthoIrBooking[]> {
    const r = parse(z.object({ from: DAY, to: DAY }), { from, to });
    const query = `from=${encodeURIComponent(dayStart(r.from))}&to=${encodeURIComponent(dayStart(addDays(r.to, 1)))}`;
    return (await callOrthoIr<{ bookings: OrthoIrBooking[] }>(acting, 'GET', `/bookings?${query}`)).bookings;
}

const bookingStatus = z.object({ status: z.enum(BOOKING_ACTIONS), notifyPatient: z.boolean().optional() });

/**
 * `POST /bookings/:id/status` with `{ status, notifyPatient? }`. Ortho.ir sends its SMS and PMS
 * webhooks as it does for its own panel, so the clinic's copy (external_visits) follows through
 * the webhook. Throws ValidationError.
 */
export async function setOrthoIrBookingStatus(acting: Acting, id: string, input: unknown): Promise<void> {
    await callOrthoIr(acting, 'POST', `/bookings/${encodeURIComponent(id)}/status`, parse(bookingStatus, input));
}

// ---- Leads (enquiries made on Ortho.ir) ----

/** An enquiry as Ortho.ir lists it; `createdAt` may be a Jalali display string, `updatedAt` is ISO. */
export interface OrthoIrLead {
    id: string;
    code: string;
    patientName: string;
    phone: string | null;
    city: string | null;
    treatmentName: string | null;
    message: string | null;
    source: string | null;
    status: string;
    /** The Ortho.ir doctor and clinic the patient chose; no clinic: the doctor's own office (decisions/0393). */
    doctorId?: string | null;
    clinicId?: string | null;
    createdAt: string;
    updatedAt: string;
}

/** Ortho.ir's lead statuses a doctor, clinic or secretary may set. */
export const LEAD_ACTIONS = ['CONTACTED', 'QUALIFIED', 'APPOINTMENT_REQUESTED', 'CONVERTED', 'NOT_QUALIFIED', 'NO_RESPONSE', 'CANCELLED'] as const;

/** Ortho.ir answers at most 500 leads a call; this many pages is far beyond any practice's 90 days. */
const LEAD_PAGES = 10;

/**
 * `GET /leads?since`: the enquiries this user sees on Ortho.ir that changed since the start of the
 * Tehran day `since`, newest change first. Ortho.ir pages by `nextSince` (oldest change first, 500
 * a page); every page is read.
 */
export async function orthoIrLeads(acting: Acting, since: string): Promise<OrthoIrLead[]> {
    let cursor = dayStart(parse(DAY, since));
    const all: OrthoIrLead[] = [];
    for (let page = 0; page < LEAD_PAGES; page++) {
        const r = await callOrthoIr<{ leads: OrthoIrLead[]; nextSince: string; hasMore: boolean }>(acting, 'GET', `/leads?since=${encodeURIComponent(cursor)}`);
        all.push(...r.leads);
        if (!r.hasMore) break;
        cursor = r.nextSince;
    }
    return all.reverse();
}

const leadStatus = z.object({ status: z.enum(LEAD_ACTIONS), note: z.string().trim().max(500).optional() });

/** `POST /leads/:id/status` with `{ status, note? }`. Throws ValidationError. */
export async function setOrthoIrLeadStatus(acting: Acting, id: string, input: unknown): Promise<void> {
    await callOrthoIr(acting, 'POST', `/leads/${encodeURIComponent(id)}/status`, parse(leadStatus, input));
}

// ---- Affiliations (a clinic and its orthodontists on Ortho.ir) ----

/** A clinic ↔ doctor request as Ortho.ir keeps it (ClinicAffiliationRequest); `requestedAt` may be a Jalali display string. */
export interface OrthoIrAffiliation {
    id: string;
    clinicName?: string;
    clinicCity?: string;
    doctorName?: string;
    doctorMedicalCode?: string;
    status: 'pending' | 'approved' | 'rejected' | 'terminated';
    requestedBy: 'clinic' | 'doctor';
    requestedAt: string;
    message?: string;
    responseNote?: string;
}

/** `GET /affiliations`: the user's clinic's or doctor's requests and links. */
export async function orthoIrAffiliations(acting: Acting): Promise<OrthoIrAffiliation[]> {
    return (await callOrthoIr<{ affiliations: OrthoIrAffiliation[] }>(acting, 'GET', '/affiliations')).affiliations;
}

/** Persian and Arabic-Indic digits as Latin ones: a medical code is typed either way. */
const latinDigits = (v: string) => v.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const affiliationRequest = z.object({
    medicalCode: z
        .string()
        .trim()
        .transform(latinDigits)
        .pipe(z.string().regex(/^\d{3,8}$/, 'شمارهٔ نظام پزشکی را با رقم بنویسید.')),
    message: z.string().trim().max(500).optional(),
});
const affiliationAnswer = z.object({ action: z.enum(['approve', 'reject']), note: z.string().trim().max(500).optional() });
const affiliationEnd = z.object({ reason: z.string().trim().max(500).optional() });

/**
 * A clinic manager asks a doctor to join the clinic on Ortho.ir. The manager knows the doctor's
 * medical code; Ortho.ir takes a doctor id, so the code is looked up first (`GET /doctors?q`, which
 * matches the whole code), then `POST /affiliations` with `{ doctorId, message? }`.
 * Throws ValidationError on `medicalCode` when no verified doctor has that code.
 */
export async function requestOrthoIrAffiliation(acting: Acting, input: unknown): Promise<void> {
    const { medicalCode, message } = parse(affiliationRequest, input);
    const found = await callOrthoIr<{ doctors: Array<{ id: string; medicalCode: string }> }>(acting, 'GET', `/doctors?q=${encodeURIComponent(medicalCode)}`);
    const doctor = found.doctors.find((d) => latinDigits(d.medicalCode ?? '') === medicalCode);
    if (!doctor) throw ValidationError.of('medicalCode', 'پزشکی با این شماره در ارتو نیست.');
    await callOrthoIr(acting, 'POST', '/affiliations', { doctorId: doctor.id, ...(message ? { message } : {}) });
}

/** A verified doctor of Ortho.ir's public directory, as `GET /doctors` returns them. */
export interface OrthoIrDoctor { id: string; name: string; medicalCode: string | null; city: string | null; province: string | null; photoUrl: string | null; profileUrl: string | null }

/**
 * `GET /doctors?q`: verified doctors of Ortho.ir's public directory whose name has `q` in it (or whose whole
 * medical code it is), at most 50; for a letter's recipient (decisions/0283; Ortho.ir answers every person of the
 * clinic app since its 4.0.1, its decisions/0037). Throws OrthoIrAppError as callOrthoIr. No side effects.
 */
export async function searchOrthoIrDoctors(acting: Acting, q: string): Promise<OrthoIrDoctor[]> {
    return (await callOrthoIr<{ doctors: OrthoIrDoctor[] }>(acting, 'GET', `/doctors?q=${encodeURIComponent(q)}`)).doctors;
}

/** `POST /affiliations/:id/respond` with `{ action: approve|reject, note? }`: the doctor answers a clinic's request. */
export async function respondOrthoIrAffiliation(acting: Acting, id: string, input: unknown): Promise<void> {
    await callOrthoIr(acting, 'POST', `/affiliations/${encodeURIComponent(id)}/respond`, parse(affiliationAnswer, input));
}

/** `DELETE /affiliations/:id?reason`: either side ends a link or withdraws a request; Ortho.ir suspends a clinic left without an orthodontist. */
export async function endOrthoIrAffiliation(acting: Acting, id: string, input: unknown): Promise<void> {
    const { reason } = parse(affiliationEnd, input);
    await callOrthoIr(acting, 'DELETE', `/affiliations/${encodeURIComponent(id)}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`);
}

// ---- Secretaries (the doctor's accounts on Ortho.ir) ----

/** A doctor's secretary on Ortho.ir; `createdAt` may be a Jalali display string. */
export interface OrthoIrSecretary {
    id: string;
    name: string;
    phone: string;
    email: string;
    isActive: boolean;
    createdAt?: string;
}

const secretary = z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().regex(/^09\d{9}$/, 'شمارهٔ موبایل را به شکل ۰۹۱۲۳۴۵۶۷۸۹ بنویسید.') });

/** `GET /secretaries`. */
export async function orthoIrSecretaries(acting: Acting): Promise<OrthoIrSecretary[]> {
    return (await callOrthoIr<{ secretaries: OrthoIrSecretary[] }>(acting, 'GET', '/secretaries')).secretaries;
}

/** `POST /secretaries` with `{ name, phone }`: Ortho.ir makes the account; the secretary signs in at the clinic with Core. */
export async function addOrthoIrSecretary(acting: Acting, input: unknown): Promise<void> {
    await callOrthoIr(acting, 'POST', '/secretaries', parse(secretary, input));
}

/** `DELETE /secretaries/:id`. */
export async function removeOrthoIrSecretary(acting: Acting, id: string): Promise<void> {
    await callOrthoIr(acting, 'DELETE', `/secretaries/${encodeURIComponent(id)}`);
}

// ---- Reviews and numbers (read-only) ----

/** A verified review as Ortho.ir publishes it: only the patient's first name. */
export interface OrthoIrReview {
    id: string;
    doctorId: string;
    patientFirstName: string;
    rating: number;
    comment: string | null;
    commentStatus: string | null;
    reply: string | null;
    submittedAt: string;
}

/** `GET /reviews`: verified reviews only; ratings come from them (no made-up numbers). */
export async function orthoIrReviews(acting: Acting): Promise<OrthoIrReview[]> {
    return (await callOrthoIr<{ reviews: OrthoIrReview[] }>(acting, 'GET', '/reviews')).reviews;
}

/**
 * `GET /stats`: Ortho.ir's recorded numbers. `profileViews` is null because Ortho.ir does not
 * record views; months are UTC calendar months, the last twelve.
 */
export interface OrthoIrStats {
    profileViews: number | null;
    bookingsByMonth: Array<{ month: string; bookings: number; completed: number; cancelled: number }>;
    leadsByMonth: Array<{ month: string; leads: number }>;
    reviews: { count: number; average: number | null };
    performance?: Record<string, unknown>;
}

/** `GET /stats`. */
export async function orthoIrStats(acting: Acting): Promise<OrthoIrStats> {
    return callOrthoIr<OrthoIrStats>(acting, 'GET', '/stats');
}

// ---- Connections (the practice's own PMS keys on Ortho.ir) ----

/**
 * One of the practice's PMS keys on Ortho.ir (an office key for a doctor, a clinic key for a
 * clinic manager), as its app API lists it: never the key itself or its secret, only the first
 * eight characters (`prefix`) to recognise it by. Dates are ISO.
 */
export interface OrthoIrKey {
    id: string;
    name: string;
    prefix: string;
    webhookUrl: string | null;
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
}

/** A key just made: the key and its webhook secret, which Ortho.ir shows this once and never again. */
export interface IssuedOrthoIrKey {
    key: OrthoIrKey;
    secret: string;
    webhookSecret: string | null;
}

/**
 * A new key: a name the practice recognises it by and, optionally, where Ortho.ir sends each
 * visit's webhook. Ortho.ir delivers to https only (its partners/keys.ts), so an http address is
 * refused here with a sentence the doctor can act on instead of Ortho.ir's English 422.
 */
const keyInput = z.object({
    name: z.string().trim().min(2, 'نامی دست‌کم دو حرفی بنویسید.').max(60),
    webhookUrl: z
        .string()
        .trim()
        .max(500)
        .refine((v) => v === '' || isHttpsUrl(v), 'ارتو فقط به نشانی‌های https وب‌هوک می‌فرستد.')
        // The app turns an empty field into null (http/app.ts), so "no webhook" arrives as null.
        .nullish(),
});

function isHttpsUrl(v: string): boolean {
    try {
        return new URL(v).protocol === 'https:';
    } catch {
        return false;
    }
}

/** `GET /integrations/keys`: the practice's keys, newest first, revoked ones included. Throws OrthoIrAppError `forbidden` for a secretary. */
export async function orthoIrKeys(acting: Acting): Promise<OrthoIrKey[]> {
    return (await callOrthoIr<{ keys: OrthoIrKey[] }>(acting, 'GET', '/integrations/keys')).keys;
}

/**
 * `POST /integrations/keys` with `{ name, webhookUrl? }` (an empty address is left out). Result:
 * the key and secrets, to be shown once and never stored by the clinic except the webhook secret
 * of its own intake (domain/ortho/orthoIr.ts adoptOrthoIrWebhookSecret). Throws ValidationError.
 * Side effect: audited `ortho_ir.app_write` (the route only, never the secrets).
 */
export async function issueOrthoIrKey(acting: Acting, input: unknown): Promise<IssuedOrthoIrKey> {
    const { name, webhookUrl } = parse(keyInput, input);
    return callOrthoIr<IssuedOrthoIrKey>(acting, 'POST', '/integrations/keys', { name, ...(webhookUrl ? { webhookUrl } : {}) });
}

/** `POST /integrations/keys/:id/revoke`: the key stops working at once on Ortho.ir (again: no change). */
export async function revokeOrthoIrKey(acting: Acting, id: string): Promise<void> {
    await callOrthoIr(acting, 'POST', `/integrations/keys/${encodeURIComponent(id)}/revoke`);
}

// ---- Busy times (decisions/0350) ----

/** The clinician's busy times as Ortho.ir's `PUT /busy` takes them: ISO instants only, never who or why. */
export interface OrthoIrBusyFeed {
    /** The clinic's own name for its feed (`clinic-<id>`), so two clinics of one doctor never overwrite each other. */
    feed: string;
    from: string;
    until: string;
    busy: Array<{ start: string; end: string }>;
}

/**
 * `PUT /busy` for the acting doctor: replaces the feed on Ortho.ir (its decisions/0044), which then offers patients
 * only times outside it. Throws OrthoIrAppError (an Ortho.ir down is `unreachable`) or ValidationError (a refusal,
 * also an Ortho.ir from before 4.3.0 that has no such endpoint). No audit: the worker's refresh, no person's change.
 */
export async function sendOrthoIrBusy(acting: Acting, feed: OrthoIrBusyFeed): Promise<void> {
    await callOrthoIr(acting, 'PUT', '/busy', { feed: feed.feed, from: feed.from, until: feed.until, busy: feed.busy.map(({ start, end }) => ({ start, end })) }, { audit: false });
}
