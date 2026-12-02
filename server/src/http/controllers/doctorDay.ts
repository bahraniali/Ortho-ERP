/**
 * «روز من» (phase 2.6, decisions/0062): the signed-in doctor's patients today and the sessions
 * waiting for their signature. Every rule lives in domain/clinical/doctorDay.ts.
 */
import type { Request, Response } from 'express';
import { doctorDay } from '../../domain/clinical/doctorDay.js';
import { HttpError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { render } from '../inertia.js';
import { clinicOf } from '../support.js';

/**
 * GET /my-day: the doctor's day. Throws HttpError 403 for someone who is not a clinician, since the page
 * is one doctor's own (the clinic's whole day is «امروز»). No side effects: names only, no medical alerts.
 */
export async function show(req: Request, res: Response) {
    const user = req.user();
    // A provider who is not a doctor has a day of patients too (decisions/0312).
    if (!user.clinic!.isProvider) throw new HttpError(403);
    const day = localDate();
    await render(req, res, 'DoctorDay', { day, ...(await doctorDay(clinicOf(req), user.clinic!.staffId, day)), can_sign: user.can('clinical.sign') });
}
