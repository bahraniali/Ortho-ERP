/**
 * «عکس از سنسور» on the record's documents tab (decisions/0338): what a capture can use, start one, watch its images
 * arrive, close it. JSON for the card (Components/rare/SensorCapture.tsx). Rules live in domain/devices/capture.ts.
 * Never: show a capture of another clinic.
 */
import type { Request, Response } from 'express';
import { captureDevices, captureKinds, clinicPatient, captureStatus, closeCapture, startCapture } from '../../domain/devices/capture.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/** GET /patients/:patient/capture — the bridge computers and radiograph kinds a capture can use. Errors: 404. */
export async function options(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await clinicPatient(clinicId, idParam(req, 'patient'));
    res.json({ devices: await captureDevices(clinicId), kinds: await captureKinds(clinicId) });
}

/** POST /patients/:patient/capture — start a capture; JSON { id }. Errors: 404, 422. Audited. */
export async function start(req: Request, res: Response) {
    res.json({ id: await startCapture(req.user(), idParam(req, 'patient'), body(req)) });
}

/** GET /captures/:capture_session — the capture and its images so far. Errors: 404. */
export async function show(req: Request, res: Response) {
    res.json(await captureStatus(clinicOf(req), idParam(req, 'capture_session')));
}

/** POST /captures/:capture_session/close — later images go to the inbox; JSON { ok }. Errors: 404. Audited. */
export async function close(req: Request, res: Response) {
    await closeCapture(req.user(), idParam(req, 'capture_session'));
    res.json({ ok: true });
}
