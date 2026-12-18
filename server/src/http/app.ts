/**
 * The Express app: the middleware stack, the routes and the error handling.
 * Rules it guarantees: form input is trimmed and an empty string becomes null; until the clinic is set up every
 * page leads to the install page.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import helmet from 'helmet';
import { NoResultError, sql } from 'kysely';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { loadAuthUser } from '../domain/identity/users.js';
import { needsInstall } from '../domain/system/install.js';
import { runWithContext } from '../lib/context.js';
import { HttpError, ValidationError } from '../lib/errors.js';
import { errorSummary, logger } from '../lib/logger.js';
import { compressResponses, precompressedAssets } from './compress.js';
import { assetVersion, back, expectsJson, flash, redirect, render, setInertiaDev } from './inertia.js';
import { appApi } from './appApi.js';
import { labEventsApi } from './labEventsApi.js';
import { deviceApi } from './deviceApi.js';
import { hook as orthoIrHook } from './controllers/orthoIr.js';
import { hook as telephonyHook } from './controllers/telephony.js';
import { desktopApi } from './desktopApi.js';
import { smileApi } from './smileApi.js';
import { spaceApi } from './spaceApi.js';
import { syncApi } from './syncApi.js';
import { handoverGuard } from './handoverGuard.js';
import { health } from '../domain/system/health.js';
import { MirrorWriteRefused } from '../db/mirrorWrites.js';
import { mirrorWriteGuard, refuseOnMirror } from './mirrorGuard.js';
import { registerRoutes } from './routes.js';
import { assertPluginsValid } from '../plugins/registry.js';
import { DbSessionStore } from './sessionStore.js';
import { routeLabel, timeRequest } from './timing.js';
import { sameClinicAsTab } from './clinicTab.js';
import './types.js';

export const SESSION_COOKIE = 'ortho_clinic_session';

/** Trim strings and turn empty ones into null, as the forms expect. */
function normalizeInput(value: unknown): unknown {
    if (typeof value === 'string') {
        const s = value.trim();
        return s === '' ? null : s;
    }
    if (Array.isArray(value)) return value.map((v) => normalizeInput(v));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalizeInput(v)]));
    return value;
}

/**
 * How often an active session's expiry moves forward. Every request used to re-send the session
 * cookie and write the session row (`rolling`); now a request does both only when the last
 * refresh is this old, so a session ends at most this much earlier than "lifetime after the last
 * request", never later (owner's go 2026-10-25, decisions/0029).
 */
export const SESSION_REFRESH_MS = 5 * 60_000;

/**
 * The session cookie's signing key: APP_KEY. A known fallback is allowed only outside production,
 * where a missing APP_KEY would otherwise let anyone forge session cookies (security audit 2026-11-09).
 */
function sessionSecret(): string {
    if (config.appKey) return config.appKey;
    if (config.isProduction) throw new Error('APP_KEY is not set');
    return 'unsafe-dev-key';
}

/**
 * Marks the session for a refresh when the last one is SESSION_REFRESH_MS old (or it never had
 * one). Changing `refreshedAt` makes express-session save the row with a new expiry and re-send
 * the cookie. Returns whether it did.
 */
function refreshSession(sess: Request['session'], now = Date.now()): boolean {
    if (sess.refreshedAt && now - sess.refreshedAt < SESSION_REFRESH_MS) return false;
    sess.refreshedAt = now;
    // express-session moves the cookie's expiry only as the response goes out, but a redirect saves
    // the row before that (below); without this the row kept its old expiry and an active person was
    // signed out at it (found in review 2026-11-06).
    sess.touch();
    return true;
}

function tokensMatch(a: string | undefined, b: string | undefined): boolean {
    if (!a || !b || a.length !== b.length) return false;
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

let installed = false;

export interface AppOptions {
    vite?: { middlewares: express.RequestHandler };
}

export function createApp(opts: AppOptions = {}): express.Express {
    setInertiaDev(!!opts.vite);
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy);
    app.set('query parser', 'extended');

    app.use((req, _res, next) => {
        req.cspNonce = randomBytes(16).toString('base64');
        next();
    });
    app.use(
        helmet({
            contentSecurityPolicy: opts.vite
                ? false
                : {
                      directives: {
                          defaultSrc: ["'self'"],
                          scriptSrc: ["'self'", (req) => `'nonce-${(req as Request).cspNonce}'`],
                          styleSrc: ["'self'", "'unsafe-inline'"],
                          imgSrc: ["'self'", 'data:', 'blob:'],
                          fontSrc: ["'self'", 'data:'],
                          connectSrc: ["'self'"],
                          frameAncestors: ["'self'"],
                          formAction: ["'self'"],
                          upgradeInsecureRequests: config.appUrl.startsWith('https') ? [] : null,
                      },
                  },
            crossOriginEmbedderPolicy: false,
            referrerPolicy: { policy: 'same-origin' },
            hsts: config.appUrl.startsWith('https'),
        }),
    );
    // Monitoring (decisions/0028): JSON states only, 503 when the database, worker or disk is bad.
    app.get('/health', async (_req, res, next) => {
        try {
            const h = await health();
            res.set('Cache-Control', 'no-store').status(h.ok ? 200 : 503).json(h);
        } catch (e) {
            next(e);
        }
    });
    // Health check for the deploy script and monitoring: OK only when the database answers.
    app.get('/up', async (_req, res) => {
        res.set('X-App-Version', config.version).set('Cache-Control', 'no-store').type('text');
        try {
            await sql`select 1`.execute(db());
            res.send('OK');
        } catch {
            res.status(503).send('database unavailable');
        }
    });

    if (opts.vite) app.use(opts.vite.middlewares);
    else {
        app.use(precompressedAssets(path.resolve(config.clientDir)));
        app.use(express.static(config.clientDir, { index: false, maxAge: '1y', immutable: true, fallthrough: true }));
    }
    // Pages and JSON leave compressed (decisions/0029); the built assets above already are.
    app.use(compressResponses);

    // The patient app's bridge (decisions/0025): the lab's signed token is the credential, so it
    // runs before sessions and CSRF.
    app.use('/api/app/v1', appApi());
    // The lab's pushes of its cases' states (decisions/0352): its own signed token, also before sessions.
    app.use('/api/lab/v1', labEventsApi());
    // Ortho.ir's webhooks (decisions/0026): the signature covers the raw bytes.
    app.post('/hooks/ortho-ir/:token', express.raw({ type: '*/*', limit: '256kb' }), orthoIrHook);
    // Telefonchy's end-of-call records (decisions/0140): the secret address is the credential.
    app.post('/hooks/telefonchy/:secret', express.json({ limit: '64kb' }), express.urlencoded({ extended: true, limit: '64kb' }), telephonyHook);
    app.use('/api/space/v1', spaceApi());
    // Ortho Smile's directory, leads and outcomes (decisions/0037): signed like Space's.
    app.use('/api/smile/v1', smileApi());
    // The clinic server's changes to its cloud mirror (decisions/0362): signed over the raw bytes.
    app.use('/api/sync/v1', syncApi());
    // The clinic's bridge (decisions/0116): its key is the credential.
    app.use('/api/device/v1', deviceApi());
    // The desktop shell's status and the LAN CA certificate (docs/desktop/contract.md §4.5, §13.2): public, no session.
    app.use('/api/desktop/v1', desktopApi());

    app.use(cookieParser());
    app.use(express.json({ limit: '1mb' }));
    app.use(express.urlencoded({ extended: true, limit: '1mb' }));
    app.use((req, _res, next) => {
        if (req.body && typeof req.body === 'object') req.body = normalizeInput(req.body);
        next();
    });
    app.use(
        session({
            name: SESSION_COOKIE,
            secret: sessionSecret(),
            store: new DbSessionStore(config.sessionLifetimeMinutes * 60),
            resave: false,
            saveUninitialized: false,
            // Not rolling: the expiry moves forward through `refreshedAt` below, at most once per
            // SESSION_REFRESH_MS, instead of a cookie and a database write on every response (decisions/0029).
            rolling: false,
            cookie: { httpOnly: true, sameSite: 'lax', secure: config.appUrl.startsWith('https'), maxAge: config.sessionLifetimeMinutes * 60_000 },
        }),
    );

    // Store the session before a redirect, so the next request always sees it.
    app.use((req, res, next) => {
        const original = res.redirect.bind(res) as (...args: unknown[]) => void;
        res.redirect = ((...args: unknown[]) => {
            if (!req.session) return original(...args);
            req.session.save((err) => (err ? next(err) : original(...args)));
        }) as typeof res.redirect;
        next();
    });

    // Session refresh and CSRF. The client reads the per-session token from XSRF-TOKEN and sends it
    // back in a header; the check below is unchanged. The cookie is written only when the browser
    // lacks it or holds another token, and whenever the session itself is refreshed, so it never
    // outlives or dies before the session (decisions/0029).
    app.use((req, res, next) => {
        const refreshed = refreshSession(req.session);
        if (!req.session.csrf) req.session.csrf = randomBytes(20).toString('hex');
        if (refreshed || req.cookies?.['XSRF-TOKEN'] !== req.session.csrf) {
            res.cookie('XSRF-TOKEN', req.session.csrf, { sameSite: 'lax', secure: config.appUrl.startsWith('https'), httpOnly: false, maxAge: config.sessionLifetimeMinutes * 60_000 });
        }
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
        const sent = req.get('X-XSRF-TOKEN') ?? req.get('X-CSRF-TOKEN') ?? (req.body?._token as string | undefined);
        if (tokensMatch(sent, req.session.csrf)) return next();
        next(new HttpError(419));
    });

    // Signed-in user, the clinic this session works in, and the audit context.
    // Requests answered before this point (/health, /up, assets, the signed APIs) carry no timing.
    app.use(async (req, res, next) => {
        const started = performance.now();
        try {
            req.authUser = null;
            if (req.session.userId) {
                const u = await loadAuthUser(req.session.userId, req.session.clinicId);
                if (u && u.isActive) {
                    req.authUser = u;
                    if (u.clinic && u.clinic.clinicId !== req.session.clinicId) req.session.clinicId = u.clinic.clinicId;
                } else delete req.session.userId;
            }
            req.user = () => {
                if (!req.authUser) throw new HttpError(401);
                return req.authUser;
            };
            req.portal = null;
            const p = req.session.portal;
            if (p?.clinicId && !req.authUser) {
                const c = await db().selectFrom('clinics').select(['id', 'name']).where('id', '=', p.clinicId).where('is_active', '=', 1).executeTakeFirst();
                if (c) req.portal = { mobile: p.mobile, clinicId: c.id, clinicName: c.name };
                else delete req.session.portal;
            }
            const ctx = { userId: req.authUser?.id ?? null, clinicId: req.authUser?.clinic?.clinicId ?? req.portal?.clinicId ?? null, portalMobile: req.portal?.mobile ?? null, ip: req.ip ?? null, dbMs: 0, dbQueries: 0 };
            timeRequest(req, res, ctx, started);
            runWithContext(ctx, () => next());
        } catch (e) {
            next(e);
        }
    });

    // A write from a tab drawn for another clinic than the session's is refused (decisions/0388).
    app.use(sameClinicAsTab);

    // cloud-to-desktop: a clinic on hold or moved to its clinic server is read-only here (decisions/0367).
    app.use(handoverGuard);

    // A fresh server only answers the installer.
    app.use(async (req, res, next) => {
        try {
            if (!installed) installed = !(await needsInstall());
            const isInstall = req.path === '/install' || req.path.startsWith('/install/');
            if (!installed && !isInstall) return redirect(req, res, '/install');
            if (installed && isInstall) return next(new HttpError(404));
            next();
        } catch (e) {
            next(e);
        }
    });

    // A client holding old bundles reloads the page fully.
    app.use((req, res, next) => {
        const sent = req.get('X-Inertia-Version');
        if (req.method === 'GET' && req.get('X-Inertia') && sent !== undefined && sent !== assetVersion()) {
            return void res.status(409).set('X-Inertia-Location', req.originalUrl).end();
        }
        next();
    });

    // A cloud mirror of a desktop clinic takes no writes but sign-in and commands (decisions/0364).
    app.use(mirrorWriteGuard);

    const router = express.Router();
    registerRoutes(router);
    // A plugin naming a route nobody registers would break a menu or the reports page later; refuse to start instead.
    assertPluginsValid();
    app.use(router);

    app.use((_req, _res, next) => next(new HttpError(404)));
    app.use(errorHandler);
    return app;
}

/** Forget the "installed" answer (tests reset the database). */
export function resetInstalledFlag(): void {
    installed = false;
}

async function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): Promise<void> {
    if (res.headersSent) return;
    try {
        if (err instanceof ValidationError) {
            if (expectsJson(req)) {
                res.status(422).json({ message: err.message, errors: err.errors });
                return;
            }
            req.session.errors = err.errors;
            return back(req, res);
        }
        // A write that got past the guard and reached a mirror's database plugin: same answer as the guard.
        if (err instanceof MirrorWriteRefused) return refuseOnMirror(req, res);
        let status = 500;
        if (err instanceof HttpError) status = err.status;
        else if (err instanceof NoResultError) status = 404;
        else if ((err as { type?: string })?.type === 'entity.too.large') status = 413;
        else if ((err as { type?: string })?.type === 'entity.parse.failed') status = 400;
        // The route's name, never its concrete URL (tokens and ids) nor the raw error (a duplicate-key message names
        // the mobile it clashed on): security review 2026-12-18.
        else logger.error({ route: routeLabel(req), ...errorSummary(err) }, 'unhandled error');
        if (status === 401) {
            if (expectsJson(req)) return void res.status(401).json({ message: 'Unauthenticated.' });
            return redirect(req, res, '/login');
        }
        if (status === 419) {
            if (expectsJson(req)) return void res.status(419).json({ message: 'CSRF token mismatch.' });
            flash(req, { error: 'نشست شما منقضی شد. دوباره تلاش کنید.' });
            return back(req, res);
        }
        const message = err instanceof HttpError && err.message !== String(status) ? err.message : null;
        if (expectsJson(req)) {
            res.status(status).json({ message: status === 500 ? 'Server Error' : message ?? String(status) });
            return;
        }
        await render(req, res, 'Error', { status, message }, status);
    } catch (e) {
        logger.error({ err: e }, 'error handler failed');
        res.status(500).type('text').send('Server Error');
    }
}
