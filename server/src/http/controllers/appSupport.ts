import type { Request, RequestHandler } from 'express';
import { labActorFor } from '../../domain/app/actor.js';
import { lab, LabError, LabUnavailable, type LabActor } from '../../domain/lab/client.js';
import { HttpError } from '../../lib/errors.js';
import { requestModules } from '../requestClinic.js';

/** Shared by the patient-app screens (inbox, emergencies, photo review). */

export interface LabPatient {
    account_id: number;
    clinic_patient_id: number | null;
    name: string;
    mobile: string;
    treatment_type: string;
    tier: 'full' | 'basic';
    unread_messages: number;
    open_incidents: number;
    last_photo_at: string | null;
    last_seen_at: string | null;
    finished_at: string | null;
    /** Optional in the contract; the fake and newer labs send them. */
    last_message_at?: string | null;
    last_message?: string | null;
}

/** The patient-app module is on for this clinic, else the screens do not exist (404). */
export const appModule: RequestHandler = async (req, _res, next) => {
    try {
        req.user(); // staff only: a portal visitor in the same clinic gets 401, never the app's screens
        if (!(await requestModules(req)).app) return next(new HttpError(404));
        next();
    } catch (e) {
        next(e);
    }
};

/** Clinical judgement (photo review) is for clinicians only. */
export const clinician: RequestHandler = (req, _res, next) => {
    if (req.user().clinic?.isClinician) return next();
    next(new HttpError(403, 'بازبینی عکس‌ها فقط برای پزشک مطب است.'));
};

export const appActor = (req: Request): Promise<LabActor> => labActorFor(req.user());

const MESSAGES: Record<string, string> = {
    forbidden: 'شما اجازه‌ی این کار را ندارید.',
    unauthorized: 'ارتباط با سرور اپلیکیشن بیمار پذیرفته نشد؛ کلید اتصال را بررسی کنید.',
    not_found: 'موردی که خواستید در اپلیکیشن بیمار پیدا نشد.',
    validation: 'اطلاعات فرستاده‌شده معتبر نیست.',
};

/** Runs a lab call and turns its failures into HTTP errors with Persian messages. */
export async function labCall<T>(fn: () => Promise<T>): Promise<T> {
    try {
        return await fn();
    } catch (e) {
        if (e instanceof LabUnavailable) throw new HttpError(503, 'ارتباط با سرور اپلیکیشن بیمار برقرار نشد. کمی بعد دوباره تلاش کنید.');
        if (e instanceof LabError) {
            const field = e.code === 'validation' ? Object.values(e.fields)[0] : undefined;
            throw new HttpError(e.status, field ?? MESSAGES[e.code] ?? `خطای اپلیکیشن بیمار (${e.code}).`);
        }
        throw e;
    }
}

export const labPatients = (a: LabActor) => labCall(() => lab(a).get<{ patients: LabPatient[] }>('/patients')).then((r) => r.patients);

export const TREATMENT_LABELS: Record<string, string> = { aligner: 'الاینر', fixed: 'ارتودنسی ثابت', retainer: 'ریتینر', removable_kids: 'دستگاه متحرک کودکان' };

export { INCIDENT_KINDS } from '../../domain/app/appTasks.js';
