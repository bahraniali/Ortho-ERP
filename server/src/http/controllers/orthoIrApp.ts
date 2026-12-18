/**
 * «ارتو»: the doctor's, clinic manager's and secretary's Ortho.ir work inside the clinic
 * (decisions/0032). Every page asks Ortho.ir who the signed-in user is there (`/me`, for the tabs
 * their role has) and then the page's data; Ortho.ir decides what the user may see and change.
 * Rules live in domain/ortho/orthoIrApp.ts (calls) and domain/ortho/orthoIrLeads.ts (the bridge
 * to «متقاضیان»).
 *
 * A page that cannot show Ortho.ir's data still renders, with `ortho.state` saying why
 * (OrthoIrState), so the doctor reads a Persian explanation instead of an error page. A write that
 * cannot be done comes back with a flash message; Ortho.ir's field errors land on the form.
 */
import type { Request, Response } from 'express';
import { clinicModules } from '../../domain/app/modules.js';
import {
    type Acting,
    addOrthoIrSecretary,
    BOOKING_ACTIONS,
    endOrthoIrAffiliation,
    issueOrthoIrKey,
    LEAD_ACTIONS,
    type OrthoIrMe,
    OrthoIrAppError,
    orthoIrAffiliations,
    orthoIrBookingSettings,
    orthoIrBookings,
    orthoIrKeys,
    orthoIrLeads,
    orthoIrMe,
    orthoIrProfile,
    orthoIrReviews,
    orthoIrSchedule,
    orthoIrSecretaries,
    orthoIrStats,
    removeOrthoIrSecretary,
    requestOrthoIrAffiliation,
    respondOrthoIrAffiliation,
    revokeOrthoIrKey,
    saveOrthoIrBookingSettings,
    saveOrthoIrProfile,
    saveOrthoIrSchedule,
    setOrthoIrBookingStatus,
    setOrthoIrLeadStatus,
    WEEK_DAYS,
} from '../../domain/ortho/orthoIrApp.js';
import { adoptOrthoIrWebhookSecret, orthoIrConnection } from '../../domain/ortho/orthoIr.js';
import { db } from '../../db/index.js';
import { mainOfficeOf } from '../../domain/ortho/mainOffice.js';
import { bringOrthoIrLeads, clinicLeadsOf, LeadBelongsElsewhere, leadsElsewhere, leadWindowStart, LEAD_WINDOW_DAYS, officeOwnerOf, PULL_MINUTES } from '../../domain/ortho/orthoIrLeads.js';
import { addDays, isIsoDate, localDate } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf, queryStr } from '../support.js';

/** What a write that could not reach Ortho.ir tells the user, by state. */
const STATE_MESSAGES: Record<OrthoIrAppError['state'], string> = {
    off: 'اتصال این مطب به ارتو هنوز راه‌اندازی نشده است.',
    no_account: 'حساب ارتوی شما هنوز آماده نیست؛ چند دقیقه دیگر دوباره امتحان کنید.',
    resident: 'ارتو برای رزیدنت‌ها صفحه‌ای ندارد.',
    not_linked: 'شما هنوز در ارتو صفحه‌ای ندارید.',
    forbidden: 'ارتو این کار را برای نقش شما نمی‌پذیرد.',
    unreachable: 'ارتو پاسخ نداد؛ چند دقیقه دیگر دوباره امتحان کنید.',
};

const actingOf = (req: Request): Acting => ({ userId: req.user().id });

/** The part of `/me` every page needs: the role (for the tabs) and the public page's name and link, as Ortho.ir gives them. */
function summary(me: OrthoIrMe) {
    const page = me.role === 'clinic_manager' ? me.clinic : me.professional;
    return {
        role: me.role,
        name: (me.role === 'clinic_manager' ? me.clinic?.name : me.professional?.fullName) ?? null,
        public_url: typeof page?.profileUrl === 'string' && page.profileUrl ? page.profileUrl : null,
    };
}

/**
 * Render a section page: `/me`, then `load` for the page's own props. An OrthoIrAppError from
 * either renders the page with that state and no data.
 */
async function page(req: Request, res: Response, component: string, load: (acting: Acting, me: OrthoIrMe) => Promise<Record<string, unknown>>) {
    const acting = actingOf(req);
    let props: Record<string, unknown>;
    try {
        const me = await orthoIrMe(acting);
        props = { ortho: { state: 'ok', me: summary(me) }, ...(await load(acting, me)) };
    } catch (e) {
        if (!(e instanceof OrthoIrAppError)) throw e;
        props = { ortho: { state: e.state } };
    }
    await render(req, res, component, props);
}

/**
 * Run a write; flash `done` (or `done(result)`) on success, the state's sentence when Ortho.ir
 * could not take it. Field errors (ValidationError) go on to the form as usual.
 */
async function write<T>(req: Request, res: Response, run: (acting: Acting) => Promise<T>, done: string | ((result: T) => string)) {
    try {
        const result = await run(actingOf(req));
        flash(req, { success: typeof done === 'string' ? done : done(result) });
    } catch (e) {
        if (e instanceof LeadBelongsElsewhere) flash(req, { error: e.message });
        else if (e instanceof OrthoIrAppError) flash(req, { error: STATE_MESSAGES[e.state] });
        else throw e;
    }
    back(req, res);
}

const param = (req: Request, name: string) => String(req.params[name]);

/** GET /ortho-ir — the numbers Ortho.ir records and the verified reviews. */
export async function overview(req: Request, res: Response) {
    await page(req, res, 'OrthoIr/Overview', async (acting) => {
        const [stats, reviews] = await Promise.all([orthoIrStats(acting), orthoIrReviews(acting)]);
        return { stats, reviews };
    });
}

/** GET /ortho-ir/profile — the public profile (the doctor's, or the clinic's for a clinic manager). */
export async function profile(req: Request, res: Response) {
    await page(req, res, 'OrthoIr/Profile', async (acting) => ({ profile: await orthoIrProfile(acting) }));
}

/** PUT /ortho-ir/profile — save the fields this role may change; 422 on the form. */
export async function profileUpdate(req: Request, res: Response) {
    await write(req, res, async (acting) => saveOrthoIrProfile(acting, (await orthoIrMe(acting)).role, body(req)), 'صفحهٔ ارتو ذخیره شد.');
}

/** GET /ortho-ir/schedule — the office's week as Ortho.ir offers slots from it. */
export async function schedule(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await page(req, res, 'OrthoIr/Schedule', async (acting) => {
        const [clinic, modules] = await Promise.all([db().selectFrom('clinics').select('ortho_ir_clinician_id').where('id', '=', clinicId).executeTakeFirst(), clinicModules(clinicId)]);
        // With the full clinic and a clinician chosen, the worker writes this clinic's shifts from its hours (decisions/0383).
        return { schedule: await orthoIrSchedule(acting), days: WEEK_DAYS, from_clinic: modules.clinic && !!clinic?.ortho_ir_clinician_id };
    });
}

/** PUT /ortho-ir/schedule — the whole schedule; 422 on the form. */
export async function scheduleUpdate(req: Request, res: Response) {
    await write(req, res, (acting) => saveOrthoIrSchedule(acting, body(req)), 'برنامهٔ مطب در ارتو ذخیره شد.');
}

/** GET /ortho-ir/booking — where patients may book and a clinic's consultation days. */
export async function booking(req: Request, res: Response) {
    await page(req, res, 'OrthoIr/Booking', async (acting) => ({ settings: await orthoIrBookingSettings(acting), days: WEEK_DAYS }));
}

/** PUT /ortho-ir/booking — save the booking switches; 422 on the form. */
export async function bookingUpdate(req: Request, res: Response) {
    await write(req, res, async (acting) => saveOrthoIrBookingSettings(acting, (await orthoIrMe(acting)).role, body(req)), 'تنظیمات نوبت‌دهی ارتو ذخیره شد.');
}

/** GET /ortho-ir/bookings?from&to — first consultations booked on Ortho.ir; a week back to a month ahead by default. */
export async function bookings(req: Request, res: Response) {
    const today = localDate();
    const from = isIsoDate(queryStr(req, 'from')) ? queryStr(req, 'from') : addDays(today, -7);
    const to = isIsoDate(queryStr(req, 'to')) && queryStr(req, 'to') >= from ? queryStr(req, 'to') : addDays(from, 37);
    await page(req, res, 'OrthoIr/Bookings', async (acting) => ({ bookings: await orthoIrBookings(acting, from, to), from, to, actions: BOOKING_ACTIONS }));
}

/** POST /ortho-ir/bookings/:id/status — confirm, cancel, done or no-show; Ortho.ir tells the patient. */
export async function bookingStatus(req: Request, res: Response) {
    await write(req, res, (acting) => setOrthoIrBookingStatus(acting, param(req, 'id'), body(req)), 'وضعیت نوبت در ارتو به‌روز شد.');
}

/** GET /ortho-ir/leads — Ortho.ir's enquiries of the last 90 days, each with its «متقاضی» here if any. */
export async function leads(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const user = req.user();
    await page(req, res, 'OrthoIr/Leads', async (acting) => {
        const [list, modules, clinic] = await Promise.all([
            orthoIrLeads(acting, leadWindowStart()),
            clinicModules(clinicId),
            db().selectFrom('clinics').select('ortho_ir_clinician_id').where('id', '=', clinicId).executeTakeFirst(),
        ]);
        const [here, elsewhere, office] = await Promise.all([clinicLeadsOf(clinicId, list), leadsElsewhere(clinicId, acting, list), officeOwnerOf(clinicId, acting).then(mainOfficeOf)]);
        return {
            // `elsewhere`: the clinic an enquiry belongs to when not this one (decisions/0393); it is not brought here.
            leads: list.map((l) => ({ ...l, clinic_lead_id: here.get(l.code) ?? null, elsewhere: here.has(l.code) ? null : (elsewhere.get(l.code) ?? null) })),
            // Where the doctor's own-office enquiries go, and whether that is their choice or the default.
            main_office: office ? { name: office.name, chosen: office.chosen, here: office.clinicId === clinicId } : null,
            actions: LEAD_ACTIONS,
            window_days: LEAD_WINDOW_DAYS,
            // «متقاضیان» is a screen of the full clinic (decisions/0017) and needs patients.manage to add to.
            can_bring: modules.clinic && user.can('patients.manage'),
            // With a clinician chosen in «اتصال به ارتو» the worker brings new enquiries over by itself (decisions/0383).
            auto_minutes: modules.clinic && clinic?.ortho_ir_clinician_id ? PULL_MINUTES : null,
        };
    });
}

/** POST /ortho-ir/leads/:id/status — set the enquiry's status on Ortho.ir. */
export async function leadStatus(req: Request, res: Response) {
    await write(req, res, (acting) => setOrthoIrLeadStatus(acting, param(req, 'id'), body(req)), 'وضعیت درخواست در ارتو به‌روز شد.');
}

/** POST /ortho-ir/leads/:id/bring — bring one enquiry into «متقاضیان» (once). 404 for an unknown id. */
export async function leadBring(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await write(req, res, (acting) => bringOrthoIrLeads(clinicId, acting, param(req, 'id')), 'به متقاضیان اضافه شد.');
}

/** POST /ortho-ir/leads/bring — bring every enquiry not here yet into «متقاضیان». */
export async function leadBringAll(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await write(req, res, (acting) => bringOrthoIrLeads(clinicId, acting), (n) => (n ? `${n.toLocaleString('fa-IR')} درخواست ارتو به متقاضیان آمد.` : 'درخواست تازه‌ای نبود؛ همه در متقاضیان هستند.'));
}

/** GET /ortho-ir/affiliations — the clinic ↔ doctor links and requests on Ortho.ir. */
export async function affiliations(req: Request, res: Response) {
    await page(req, res, 'OrthoIr/Affiliations', async (acting) => ({ affiliations: await orthoIrAffiliations(acting) }));
}

/** POST /ortho-ir/affiliations — a clinic manager asks a doctor (by medical code) to join. */
export async function affiliationStore(req: Request, res: Response) {
    await write(req, res, (acting) => requestOrthoIrAffiliation(acting, body(req)), 'درخواست همکاری فرستاده شد.');
}

/** POST /ortho-ir/affiliations/:id/respond — the doctor approves or rejects (`action`: approve | reject). */
export async function affiliationRespond(req: Request, res: Response) {
    await write(req, res, (acting) => respondOrthoIrAffiliation(acting, param(req, 'id'), body(req)), 'پاسخ شما به ارتو رسید.');
}

/** DELETE /ortho-ir/affiliations/:id — end a link or withdraw a request. */
export async function affiliationDestroy(req: Request, res: Response) {
    await write(req, res, (acting) => endOrthoIrAffiliation(acting, param(req, 'id'), body(req)), 'همکاری پایان یافت.');
}

/** GET /ortho-ir/secretaries — the doctor's secretaries on Ortho.ir. */
export async function secretaries(req: Request, res: Response) {
    await page(req, res, 'OrthoIr/Secretaries', async (acting) => ({ secretaries: await orthoIrSecretaries(acting) }));
}

/** POST /ortho-ir/secretaries — add a secretary; 422 on the form. */
export async function secretaryStore(req: Request, res: Response) {
    await write(req, res, (acting) => addOrthoIrSecretary(acting, body(req)), 'منشی اضافه شد.');
}

/** DELETE /ortho-ir/secretaries/:id — remove a secretary's access on Ortho.ir. */
export async function secretaryDestroy(req: Request, res: Response) {
    await write(req, res, (acting) => removeOrthoIrSecretary(acting, param(req, 'id')), 'دسترسی منشی برداشته شد.');
}

/**
 * The clinic's own intake address, offered as the new key's webhook, for a user who may connect it
 * («اتصال به ارتو» needs settings.manage); null for anyone else, who types an address or none.
 */
async function ownHookUrl(req: Request): Promise<string | null> {
    return req.user().can('settings.manage') ? (await orthoIrConnection(clinicOf(req))).webhook_url : null;
}

/** GET /ortho-ir/keys — «اتصال نرم‌افزار»: the practice's PMS keys on Ortho.ir (decisions/0039). */
export async function keys(req: Request, res: Response) {
    await page(req, res, 'OrthoIr/Keys', async (acting) => ({ keys: await orthoIrKeys(acting), own_hook_url: await ownHookUrl(req), issued: null }));
}

/**
 * POST /ortho-ir/keys — make a key (`name`, `webhookUrl?`). On success the page is rendered in
 * the answer itself, not after a redirect, with `issued`: the key and webhook secret Ortho.ir shows
 * once. They are never put in the session or stored (`Cache-Control: no-store`), except the
 * webhook secret of a key made for this clinic's own address by someone who may connect it, which
 * is saved into «اتصال به ارتو» (adoptOrthoIrWebhookSecret, audited). 422 on the form; a state
 * Ortho.ir could not take comes back as a flash message.
 */
export async function keyStore(req: Request, res: Response) {
    const acting = actingOf(req);
    try {
        const issued = await issueOrthoIrKey(acting, body(req));
        const saved = req.user().can('settings.manage') && (await adoptOrthoIrWebhookSecret(req.user(), issued.key.webhookUrl, issued.webhookSecret));
        res.set('Cache-Control', 'no-store');
        await page(req, res, 'OrthoIr/Keys', async (a) => ({
            keys: await orthoIrKeys(a),
            own_hook_url: await ownHookUrl(req),
            issued: { name: issued.key.name, secret: issued.secret, webhook_secret: issued.webhookSecret, saved },
        }));
    } catch (e) {
        if (!(e instanceof OrthoIrAppError)) throw e;
        flash(req, { error: STATE_MESSAGES[e.state] });
        back(req, res);
    }
}

/** POST /ortho-ir/keys/:id/revoke — the key stops working on Ortho.ir at once. */
export async function keyRevoke(req: Request, res: Response) {
    await write(req, res, (acting) => revokeOrthoIrKey(acting, param(req, 'id')), 'کد اتصال باطل شد؛ ارتو دیگر با آن کاری نمی‌کند.');
}
