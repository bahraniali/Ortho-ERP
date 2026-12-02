/**
 * The patient app's settings: the app features each doctor turns on and the clinic's app modules.
 * Rules it guarantees: only the owner and clinicians reach these screens, and only while the lab driver and the
 * clinic's app module are on (`appModule`).
 */
import type { Request, RequestHandler, Response } from 'express';
import { labErrorMessage } from '../../domain/app/errors.js';
import { clinicModules, coreDecides, saveModules } from '../../domain/app/modules.js';
import { db } from '../../db/index.js';
import { managesApp, settingsActor } from '../../domain/app/settingsActor.js';
import { lab, labEnabled } from '../../domain/lab/client.js';
import { audit } from '../../domain/audit/audit.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { back, flash, render } from '../inertia.js';
import { body, boolean, clinicOf } from '../support.js';

/** The patient-app screens: the lab driver is on, the clinic turned the module on, and the person is the owner or a clinician. */
export const appModule: RequestHandler = async (req, _res, next) => {
    try {
        if (!labEnabled()) throw new HttpError(404);
        if (!req.authUser?.clinic || !managesApp(req.authUser)) throw new HttpError(403, 'فقط مدیر مطب و پزشکان به تنظیمات اپلیکیشن بیمار دسترسی دارند.');
        if (!(await clinicModules(req.authUser.clinic.clinicId)).app) throw new HttpError(403, 'امکان اپلیکیشن بیمار برای این مطب فعال نیست. مدیر مطب می‌تواند آن را در «امکانات» یا «مشخصات مطب» روشن کند.');
        next();
    } catch (e) {
        next(e);
    }
};

/** Owner only: which lab modules this clinic uses. */
export async function modulesUpdate(req: Request, res: Response) {
    const user = req.user();
    if (user.clinic!.role !== 'owner') throw new HttpError(403);
    if (!labEnabled()) throw new HttpError(404);
    const { core_account_id } = await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicOf(req)).executeTakeFirstOrThrow();
    if (coreDecides(core_account_id)) throw ValidationError.of('modules', 'امکانات حالا از «امکانات» فعال می‌شوند.');
    const b = body(req);
    const current = await clinicModules(clinicOf(req));
    const next = { app: 'app' in b ? boolean(b.app) : current.app, lab: 'lab' in b ? boolean(b.lab) : current.lab };
    await saveModules(clinicOf(req), next);
    await audit('clinic.modules', { type: 'clinic', id: clinicOf(req) }, next);
    flash(req, { success: 'امکانات ذخیره شد.' });
    back(req, res);
}

/** A whole number, typed in Persian or Latin digits. */
const int = (min: number, max: number) => z.preprocess((v) => (typeof v === 'string' ? latinDigits(v.trim()) : v), z.coerce.number().int().min(min).max(max));

const hhmm = z.string().trim().transform(latinDigits).refine((v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'ساعت را به شکل ۰۹:۰۰ بنویسید.');

/** The fields this screen edits; anything else in the body goes to the lab untouched (it may add fields). */
const settingsSchema = z
    .object({
        photos: z.boolean(),
        appointments: z.boolean(),
        photoEvery: int(1, 90),
        wearTarget: int(1, 24),
        lowWearHours: int(0, 24),
        chat: z.boolean(),
        chatDays: z.array(int(0, 6)).max(7),
        chatFrom: hhmm,
        chatTo: hhmm,
        emergencyPhone: z
            .string()
            .trim()
            .transform(latinDigits)
            .refine((v) => v === '' || /^0\d{9,10}$/.test(v), 'شماره تلفن معتبر نیست (مثل ۰۹۱۲… یا ۰۲۱…).'),
        urgentSms: z.boolean(),
        kidsRewards: z.object({
            enabled: z.boolean(),
            starsPerReward: int(1, 100),
            rewards: z.array(z.string().trim().min(1).max(60)).max(20),
        }).passthrough(),
    })
    .passthrough()
    .refine((s) => !s.urgentSms || s.emergencyPhone !== '', { path: ['emergencyPhone'], message: 'برای پیامک اورژانس، شماره‌ی اورژانس لازم است.' })
    .refine((s) => !s.chat || s.chatDays.length > 0, { path: ['chatDays'], message: 'دست‌کم یک روز پاسخ‌گویی انتخاب کنید.' });

export async function show(req: Request, res: Response) {
    const actor = await settingsActor(req.user());
    let settings: Record<string, unknown> | null = null;
    let error: string | null = null;
    try {
        settings = await lab(actor).get<Record<string, unknown>>('/patients/settings');
    } catch (e) {
        error = labErrorMessage(e);
    }
    await render(req, res, 'Settings/PatientApp', { settings, lab_error: error, doctor: actor.doctor });
}

export async function update(req: Request, res: Response) {
    const actor = await settingsActor(req.user());
    const s = parse(settingsSchema, body(req));
    if (s.emergencyPhone && /^09/.test(s.emergencyPhone)) s.emergencyPhone = normalizeMobile(s.emergencyPhone) ?? s.emergencyPhone;
    try {
        await lab(actor).put('/patients/settings', s);
    } catch (e) {
        throw new ValidationError({ _: labErrorMessage(e) });
    }
    flash(req, { success: 'تنظیمات اپلیکیشن بیمار ذخیره شد.' });
    back(req, res);
}
