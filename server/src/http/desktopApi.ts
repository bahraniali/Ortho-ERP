/**
 * The desktop edition's own API at /api/desktop/v1 (decisions/0358), for the Windows shell and the
 * client PCs on the clinic's LAN. Mounted before sessions: nothing here needs a person signed in,
 * so nothing here may say more than states, counts, times and the server's public identity.
 *
 * Answers the same on a cloud server (the shell can tell it is not a desktop from `edition`).
 * Never: patient data, error text, secrets; never writes.
 */
import express from 'express';
import { desktopStatus } from '../domain/edition/status.js';
import { logger } from '../lib/logger.js';
import { caCertificate } from './controllers/desktop/windowsRuntime.js';

/** The /api/desktop/v1 router. */
export function desktopApi(): express.Router {
    const r = express.Router();
    r.use((_req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
    /**
     * GET /status — the shell's status JSON (docs/desktop/contract.md §4.5): 200, or 503 when the
     * database does not answer.
     */
    r.get('/status', async (_req, res) => {
        try {
            const { ok, status } = await desktopStatus();
            res.status(ok ? 200 : 503).json(status);
        } catch (e) {
            logger.error({ err: e }, 'desktop status failed');
            res.status(500).json({ error: 'server_error' });
        }
    });
    /** GET /ca.crt — the LAN CA certificate the shell and client PCs pin (windows-runtime, contract §13.2). */
    r.get('/ca.crt', caCertificate);
    r.use((_req, res) => void res.status(404).json({ error: 'not_found' }));
    return r;
}
