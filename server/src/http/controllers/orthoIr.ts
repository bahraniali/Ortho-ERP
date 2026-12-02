/**
 * «اتصال به ارتو»: the settings page for Ortho.ir's webhooks and the webhook itself
 * (decisions/0026). Rules live in domain/ortho/orthoIr.ts.
 */
import type { NextFunction, Request, Response } from 'express';
import { db } from '../../db/index.js';
import { connectOrthoIr, disconnectOrthoIr, orthoIrConnection, receiveOrthoIrHook, upcomingOrthoIrVisits } from '../../domain/ortho/orthoIr.js';
import { runWithContext } from '../../lib/context.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/ortho-ir — the address to paste in Ortho.ir, the clinician whose time it takes, recent visits. */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [connection, visits, clinicians] = await Promise.all([
        orthoIrConnection(clinicId),
        upcomingOrthoIrVisits(clinicId),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute(),
    ]);
    await render(req, res, 'Settings/OrthoIr', { connection, visits, clinicians });
}

/** PUT /settings/ortho-ir — save the secret and the clinician. 422 for a malformed secret. Audited. */
export async function update(req: Request, res: Response) {
    await connectOrthoIr(req.user(), body(req));
    flash(req, { success: 'اتصال به ارتو ذخیره شد.' });
    back(req, res);
}

/** DELETE /settings/ortho-ir — forget the secret; the old address stops working. Audited. */
export async function destroy(req: Request, res: Response) {
    await disconnectOrthoIr(req.user());
    flash(req, { success: 'اتصال به ارتو قطع شد.' });
    back(req, res);
}

/**
 * POST /hooks/ortho-ir/:token — Ortho.ir's signed webhook. Mounted before the session and JSON
 * parsers: the signature covers the exact bytes. Answers JSON only.
 */
export async function hook(req: Request, res: Response, next: NextFunction) {
    try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const r = await runWithContext({ userId: null, ip: req.ip ?? null }, () => receiveOrthoIrHook(String(req.params.token), raw, req.get('x-ortho-signature')));
        res.json({ ok: true, kept: r.kept });
    } catch (e) {
        if (e instanceof HttpError) return void res.status(e.status).json({ ok: false });
        if (e instanceof ValidationError) return void res.status(422).json({ ok: false, errors: e.errors });
        next(e);
    }
}
