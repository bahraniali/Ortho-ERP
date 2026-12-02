/**
 * A stand-in for Ortho Core's agent API (/api/agent/v1), for tests: heartbeat, settings and
 * update orders, as Core's contract (Ortho-core docs/integrations/app-agent.md and updates.md)
 * describes them. Everything stays in memory; `state` lets a test set what Core holds and see
 * what the agent sent. It checks the Bearer key and the heartbeat's names like Core does.
 */
import type { AddressInfo } from 'node:net';
import express from 'express';

/** A package Core holds for an order. */
export interface FakePackage {
    bytes: Buffer;
    version: string;
    sha256: string;
    /** base64 of the 64-byte Ed25519 signature. */
    signature: string;
    format?: string;
}

export interface FakeAgentCoreState {
    heartbeats: Array<{ version: string; checks: Record<string, string>; metrics: Record<string, number> }>;
    settings: { version: number; values: Record<string, unknown> };
    applied: number[];
    update: { id: number; version: string } | null;
    packages: Map<string, FakePackage>;
    /** Order ids Core answers 409 `order_closed` for. */
    closed: Set<string>;
    results: Array<{ id: string; status: string; message?: string; version?: string }>;
    /** Calls refused for a wrong key. */
    refused: number;
}

const NAME = /^[a-z][a-z0-9_]{0,47}$/;

export async function startFakeAgentCore(appKey: string) {
    const state: FakeAgentCoreState = { heartbeats: [], settings: { version: 0, values: {} }, applied: [], update: null, packages: new Map(), closed: new Set(), results: [], refused: 0 };
    const app = express();
    app.use(express.json());
    const router = express.Router();
    router.use((req, res, next) => {
        if (req.headers.authorization !== `Bearer ${appKey}`) {
            state.refused++;
            return void res.status(401).json({ error: 'bad_key' });
        }
        next();
    });
    router.post('/heartbeat', (req, res) => {
        const { version, checks = {}, metrics = {} } = req.body ?? {};
        const namesOk = [...Object.keys(checks), ...Object.keys(metrics)].every((n) => NAME.test(n));
        const valuesOk = Object.values(checks).every((v) => v === 'ok' || v === 'bad' || v === 'off') && Object.values(metrics).every((v) => typeof v === 'number' && Number.isFinite(v));
        if (typeof version !== 'string' || !namesOk || !valuesOk) return void res.status(422).json({ error: 'invalid' });
        state.heartbeats.push({ version, checks, metrics });
        res.json({ ok: true, settings_version: state.settings.version, update: state.update });
    });
    router.get('/settings', (_req, res) => res.json(state.settings));
    router.post('/settings/applied', (req, res) => {
        state.applied.push(Number(req.body?.version));
        res.json({ ok: true });
    });
    router.get('/updates/:id/package', (req, res) => {
        if (state.closed.has(req.params.id)) return void res.status(409).json({ error: 'order_closed' });
        const pkg = state.packages.get(req.params.id);
        if (!pkg) return void res.status(404).json({ error: 'not_found' });
        res.status(200)
            .set({
                'Content-Type': 'application/gzip',
                'Content-Length': String(pkg.bytes.length),
                'X-Release-Version': pkg.version,
                'X-Release-Sha256': pkg.sha256,
                'X-Release-Format': pkg.format ?? 'detached_sig',
                'X-Release-Signature': pkg.signature,
            })
            .end(pkg.bytes);
    });
    router.post('/updates/:id/result', (req, res) => {
        const { status, message, version } = req.body ?? {};
        if (status === 'installing' && state.closed.has(req.params.id)) return void res.status(409).json({ error: 'order_closed' });
        state.results.push({ id: req.params.id, status, ...(message ? { message } : {}), ...(version ? { version } : {}) });
        res.json({ ok: true, status });
    });
    app.use('/api/agent/v1', router);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { url, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}
