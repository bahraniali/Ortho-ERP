/**
 * «تلفن مطب» (decisions/0139): the Telefonchy connection in settings, and calls placed from a lead
 * or a record. The work is in domain/telephony.
 */
import type { Request, Response } from 'express';
import { callState, placeCall, recordCallResult, recordManualCall } from '../../domain/telephony/calls.js';
import { CALL_RESULTS } from '../../domain/telephony/history.js';
import { receiveCallRecord } from '../../domain/telephony/inbound.js';
import { removeTelephony, saveTelephony, setExtension, telephonyView } from '../../domain/telephony/settings.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/telephony — the connection, the services and everyone's extension. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Telephony', await telephonyView(clinicOf(req)));
}

/** PUT /settings/telephony — connect or change the token or service. Audited. */
export async function update(req: Request, res: Response) {
    await saveTelephony(req.user(), body(req));
    flash(req, { success: 'تلفن مطب ذخیره شد.' });
    back(req, res);
}

/** DELETE /settings/telephony — disconnect. Audited. */
export async function destroy(req: Request, res: Response) {
    await removeTelephony(req.user());
    flash(req, { success: 'اتصال تلفنچی برداشته شد.' });
    back(req, res);
}

/** PUT /settings/telephony/staff/:staff — one person's extension. Audited. */
export async function extension(req: Request, res: Response) {
    await setExtension(req.user(), idParam(req, 'staff'), body(req));
    back(req, res);
}

/** POST /phone-calls — place a call. JSON { id, results }. Audited. */
export async function store(req: Request, res: Response) {
    res.status(201).json({ id: await placeCall(req.user(), body(req)), results: CALL_RESULTS });
}

/** GET /phone-calls/:call — where the call stands. JSON. */
export async function show(req: Request, res: Response) {
    res.json(await callState(req.user(), idParam(req, 'call')));
}

/** POST /phone-calls/:call/result — how it went. JSON { ok, lead_id } (a new enquiry for «درمان می‌خواهد»). Audited. */
export async function result(req: Request, res: Response) {
    res.json({ ok: true, ...(await recordCallResult(req.user(), idParam(req, 'call'), body(req))) });
}

/**
 * POST /phone-calls/manual — a call made from the phone in hand, recorded from «نتیجه چه شد؟» (decisions/0300).
 * JSON { ok, id, lead_id }. Audited.
 */
export async function manual(req: Request, res: Response) {
    res.status(201).json({ ok: true, ...(await recordManualCall(req.user(), body(req))) });
}

/**
 * POST /hooks/telefonchy/:secret — Telefonchy's end-of-call record (decisions/0140). The secret in
 * the address is the credential, so it runs before sessions and CSRF. JSON { ok, stored }.
 */
export async function hook(req: Request, res: Response) {
    res.json({ ok: true, ...(await receiveCallRecord(String(req.params.secret), req.body, req.ip ?? null)) });
}
