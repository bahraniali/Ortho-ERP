/**
 * «پیگیری بیماران» (decisions/0107): the list of patients in treatment with nothing booked, and the
 * button that asks one to book. Rules live in domain/patients/followUp.ts.
 */
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { dueChecks } from '../../domain/clinical/retention.js';
import { behindPatients, remindToBook } from '../../domain/patients/followUp.js';
import { addDays, localDate } from '../../lib/time.js';
import { policy } from '../../domain/policies/policies.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { clinicOf } from '../support.js';

/** GET /follow-up — behind and lost patients, longest gap first, with the clinic's day limits; retainer checks due in two weeks or overdue (decisions/0108); the visit types «نوبت بده» books. */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    // `types`: «نوبت بده» books from the row (decisions/0321); the booking links the patient's waiting stage by itself (decisions/0295).
    const types = await db().selectFrom('appointment_types').select(['id', 'name', 'duration_min']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').execute();
    await render(req, res, 'FollowUp/Index', { patients: await behindPatients(clinicId), limits: await policy(clinicId, 'followup.behind'), retention: await dueChecks(clinicId, addDays(localDate(), 14)), types });
}

/** POST /follow-up/:patient/remind — «یادآوری نوبت‌گیری», once a day per patient. Audited. */
export async function remind(req: Request, res: Response) {
    const reached = await remindToBook(req.user(), idParam(req, 'patient'));
    flash(req, reached ? { success: 'یادآوری نوبت‌گیری فرستاده شد.' } : { error: 'بیمار اپلیکیشن یا پیامک ندارد (یا امروز یادآوری گرفته است)؛ تماس بگیرید.' });
    back(req, res);
}
