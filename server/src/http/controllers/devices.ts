/**
 * «دستگاه‌های مطب» and the card reader's desk side (decisions/0116). Rules live in domain/devices.
 */
import type { Request, Response } from 'express';
import { recentCalls } from '../../domain/devices/calls.js';
import { clinicDevices, createDevice, DEVICE_ABILITIES, revokeDevice } from '../../domain/devices/devices.js';
import { cancelPos, posState, requestPos } from '../../domain/devices/pos.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryInt } from '../support.js';

/** GET /settings/devices — the clinic's devices; a new key is in the flash, once. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Devices', { devices: await clinicDevices(clinicOf(req)), abilities: DEVICE_ABILITIES });
}

/** POST /settings/devices — make a device; its key is shown once. Audited. */
export async function store(req: Request, res: Response) {
    const { key } = await createDevice(req.user(), body(req));
    flash(req, { success: 'دستگاه ساخته شد. کد اتصال را همین حالا در برنامهٔ پل مطب وارد کنید؛ دوباره نشان داده نمی‌شود.', device_key: key });
    back(req, res);
}

/** DELETE /settings/devices/:device — revoke its key. Audited. */
export async function destroy(req: Request, res: Response) {
    await revokeDevice(req.user(), idParam(req, 'device'));
    flash(req, { success: 'کد اتصال دستگاه باطل شد.' });
    back(req, res);
}

/** POST /patients/:patient/pos — send an amount to a card reader. JSON { id }. Audited. */
export async function send(req: Request, res: Response) {
    res.status(201).json({ id: await requestPos(req.user(), idParam(req, 'patient'), body(req)) });
}

/** GET /pos-requests/:pos_request — its state, for the waiting dialog. JSON. */
export async function show(req: Request, res: Response) {
    res.json(await posState(clinicOf(req), idParam(req, 'pos_request')));
}

/** POST /pos-requests/:pos_request/cancel — the desk stops waiting. JSON. Audited. */
export async function cancel(req: Request, res: Response) {
    await cancelPos(req.user(), idParam(req, 'pos_request'));
    res.json({ ok: true });
}

/** GET /calls/recent?after=<id> — calls of the last minutes the desk has not shown yet (decisions/0122). JSON. */
export async function calls(req: Request, res: Response) {
    res.json({ calls: await recentCalls(clinicOf(req), queryInt(req, 'after')) });
}
