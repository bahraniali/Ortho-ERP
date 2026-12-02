/**
 * The clinic bridge's API at /api/device/v1 (decisions/0116): a program on the clinic's computer
 * calls in with `Authorization: Bearer ocd_…`; the server never calls it. Mounted before sessions
 * and CSRF: the key is the credential. Rules live in domain/devices. Answers JSON only.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import { deviceForKey, type DeviceAbility } from '../domain/devices/devices.js';
import { receiveBridgePunches } from '../domain/attendance/punches.js';
import { recordCall } from '../domain/devices/calls.js';
import { receiveFolderFile } from '../domain/devices/folder.js';
import { finishPosRequest, nextPosRequest } from '../domain/devices/pos.js';
import { runWithContext } from '../lib/context.js';
import { HttpError, ValidationError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { idParam } from './router.js';

/** The file name the bridge sent, decoded; a bad encoding is kept as sent. */
const fileNameOf = (req: Request) => {
    const raw = req.get('x-file-name') ?? 'file';
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
};

const bearer = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '')?.[1];

type Handler = (req: Request, device: Awaited<ReturnType<typeof deviceForKey>>) => Promise<unknown>;

/** One device route: the key checked for `ability`, the handler run as nobody (audit shows the device's work by its rows). */
const route = (ability: DeviceAbility | undefined, handler: Handler) => async (req: Request, res: Response, _next: NextFunction) => {
    try {
        const device = await deviceForKey(bearer(req), ability);
        res.json(await runWithContext({ userId: null, ip: req.ip ?? null }, () => handler(req, device)));
    } catch (e) {
        if (e instanceof ValidationError) return void res.status(422).json({ message: e.message, errors: e.errors });
        if (e instanceof HttpError) return void res.status(e.status).json({ message: e.status === 401 ? 'bad_key' : e.status === 403 ? 'not_allowed' : 'not_found' });
        logger.error({ err: e }, 'device api error');
        res.status(500).json({ message: 'Server Error' });
    }
};

/** The /api/device/v1 router. */
export function deviceApi(): express.Router {
    const r = express.Router();
    /**
     * POST /attendance/punches — { punches: [{ user, time: 'YYYY-MM-DD HH:MM:SS' }] } read from the clinic's ZKTeco
     * device (decisions/0336); a larger body than the others, as one read can hold a month of punches.
     */
    r.post('/attendance/punches', express.json({ limit: '1mb' }), route('attendance', async (req, d) => receiveBridgePunches(d, req.body ?? {})));
    r.use(express.json({ limit: '16kb' }));
    /** POST /hello — the bridge starts: its name and what it may do. */
    r.post('/hello', route(undefined, async (_req, d) => ({ device: { name: d.name, abilities: d.abilities } })));
    /** GET /pos/next — the next amount for this card reader, or null. */
    r.get('/pos/next', route('pos', async (_req, d) => ({ request: await nextPosRequest(d) })));
    /** POST /pos/:id/result — { status: paid|failed, reference?, terminal?, card_last4?, failure? }. */
    r.post('/pos/:id/result', route('pos', async (req, d) => finishPosRequest(d, idParam(req, 'id'), req.body ?? {})));
    /**
     * POST /folder/files — one file from the watched folder as the raw body, its name in
     * `X-File-Name` (URI-encoded). Answers { status: added, id } or { status: refused, reason }.
     */
    r.post('/folder/files', express.raw({ type: () => true, limit: '16mb' }), route('folder', async (req, d) => receiveFolderFile(d, req.body, fileNameOf(req))));
    /** POST /calls — { number }: an incoming call from the clinic's phone system (decisions/0122). */
    r.post('/calls', route('calls', async (req, d) => recordCall(d, req.body ?? {})));
    r.use((_req, res) => void res.status(404).json({ message: 'not_found' }));
    return r;
}
