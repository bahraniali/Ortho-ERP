/**
 * Route registration and the guards routes use: who may enter (staff, guests, portal patients), permissions,
 * modules, branches, uploads and throttling.
 * Rules it guarantees: every route has a name, used by route() on the client; a guard answers before the handler
 * runs.
 */
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { back, expectsJson, flash, redirect } from './inertia.js';
import { registerRoute, route } from './routeTable.js';
import type { ModuleName } from '../domain/app/modules.js';
import { requestBranches, requestModules } from './requestClinic.js';
import { BRANCHES, type Branch } from '../domain/services/branches.js';
import type { Permission } from '../domain/identity/roles.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
export type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;

/** Signed-in staff with a clinic; others go to the login page (and come back afterwards). */
export const auth: RequestHandler = (req, res, next) => {
    if (req.authUser?.clinic) return next();
    if (req.authUser) return next(new HttpError(403, 'این حساب در هیچ مطبی نقش فعال ندارد.'));
    if (expectsJson(req)) return void res.status(401).json({ message: 'Unauthenticated.' });
    if (req.method === 'GET') req.session.intended = req.originalUrl;
    redirect(req, res, route('login'));
};

/** Guests only; signed-in users go to the dashboard. */
export const guest: RequestHandler = (req, res, next) => {
    if (!req.authUser) return next();
    redirect(req, res, route('dashboard'));
};

/** A patient or guardian signed in to the portal, with a clinic chosen. */
export const portalAuth: RequestHandler = (req, res, next) => {
    if (req.portal) return next();
    if (expectsJson(req)) return void res.status(401).json({ message: 'Unauthenticated.' });
    redirect(req, res, req.session.portal ? route('portal.clinics') : route('portal.login'));
};

export const portalGuest: RequestHandler = (req, res, next) => {
    if (!req.portal) return next();
    redirect(req, res, route('portal'));
};

/** A file sent as the raw request body (images and PDFs; checked by their bytes later). */
export const upload: RequestHandler = express.raw({ type: () => true, limit: '16mb' });

/** A file or a ZIP of a scanner's pages for the unfiled inbox (decisions/0069); each file in it is checked alone. */
export const uploadArchive: RequestHandler = express.raw({ type: () => true, limit: '120mb' });

/** The permissions each `permission(...)` guard asks for, so routeGuards() can list them. */
const guardPermissions = new WeakMap<RequestHandler, readonly Permission[]>();

/** Any of the listed permissions in the active clinic. */
export function permission(...perms: Permission[]): RequestHandler {
    const guard: RequestHandler = (req, _res, next) => {
        if (!req.authUser || !perms.some((p) => req.authUser!.can(p))) return next(new HttpError(403));
        next();
    };
    guardPermissions.set(guard, perms);
    return guard;
}

/** How one route is guarded, as registered: the route-permission test checks every staff route with it. */
export interface RouteGuard {
    method: Method;
    path: string;
    name: string | null;
    /** Behind `auth` (signed-in staff with a clinic). */
    staff: boolean;
    /** Every `permission(...)` guard on the route, outermost first; each needs one of its list. */
    permissions: Array<readonly Permission[]>;
}

const guards = new Map<string, RouteGuard>();

/** Every registered route and its guards (decisions/0044). Read-only; registering again replaces a route's entry. */
export function routeGuards(): RouteGuard[] {
    return [...guards.values()];
}

function recordGuard(method: Method, path: string, name: string | null, middleware: RequestHandler[]): void {
    const permissions = middleware.flatMap((m) => {
        const perms = guardPermissions.get(m);
        return perms ? [perms] : [];
    });
    guards.set(`${method} ${path}`, { method, path, name, staff: middleware.includes(auth), permissions });
}

const MODULE_LABELS: Record<ModuleName, string> = { app: 'اپلیکیشن بیمار', lab: 'لابراتوار', clinic: 'مطب کامل', ortho_ir: 'Ortho.ir', space: 'اسپیس' };

/**
 * The clinic must have this module (domain/app/modules.ts); otherwise 403 with where to turn it on.
 * Used on the full clinic's screens, which a clinic made by web sign-up opens with «مطب کامل».
 */
export function needsModule(name: ModuleName): RequestHandler {
    return (req, _res, next) => {
        checkModule(req, name).then(() => next(), next);
    };
}

/**
 * needsModule's check for a handler whose module depends on its parameters (the Excel export follows its
 * list's, decisions/0341). Errors: rejects with HttpError 403 (with where to turn the module on).
 */
export async function checkModule(req: Request, name: ModuleName): Promise<void> {
    await checkAnyModule(req, [name]);
}

/**
 * The clinic must have at least one of these modules; the first one names the module the refusal points to.
 * Used where a lighter side shares a step of the full clinic: a lab doctor's clinic (lab module, full clinic off)
 * books, moves and cancels its patients' visits from the patient's record, while the calendar and the day's desk
 * stay the full clinic's (owner's launch plan 2026-12-15: one patient record, lighter until «مطب کامل»).
 */
export function needsAnyModule(...names: ModuleName[]): RequestHandler {
    return (req, _res, next) => {
        checkAnyModule(req, names).then(() => next(), next);
    };
}

async function checkAnyModule(req: Request, names: ModuleName[]): Promise<void> {
    // Staff, or a patient in the portal (booking there is part of the full clinic too).
    const clinicId = req.authUser?.clinic?.clinicId ?? req.portal?.clinicId;
    if (!clinicId) throw new HttpError(403);
    const modules = await requestModules(req);
    if (!names.some((n) => modules[n])) throw new HttpError(403, `این بخش با امکان «${MODULE_LABELS[names[0]]}» باز می‌شود. مدیر مطب می‌تواند آن را در «امکانات» فعال کند.`);
}

/**
 * The practice must work in this branch of dentistry (decisions/0280); otherwise 403 with where to switch it
 * on. Used on screens that exist only for one branch, like orthodontic retention.
 */
export function needsBranch(branch: Branch): RequestHandler {
    return (req, _res, next) => {
        if (!req.authUser?.clinic) return next(new HttpError(403));
        requestBranches(req).then(
            (branches) => next(branches.includes(branch) ? undefined : new HttpError(403, `این بخش برای «${BRANCHES[branch].label}» است. مدیر مطب می‌تواند آن را در «تنظیمات ← مشخصات مطب ← بخش‌های درمانی مطب» روشن کند.`)),
            next,
        );
    };
}

/** At most `max` requests per `minutes`, keyed by user (or IP for guests). */
export function throttle(max: number, minutes: number, keyOf?: (req: Request) => string): RequestHandler {
    return rateLimit({
        windowMs: minutes * 60_000,
        limit: max,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        // The tests sign many people in from one address.
        skip: () => config.isTest,
        // `keyOf` for callers behind a trusted forwarder: the lab's bridge names the patient's own address or account.
        keyGenerator: (req) => (keyOf ? keyOf(req) : req.authUser ? `u${req.authUser.id}` : `ip${req.ip}`),
        handler: (req, res) => {
            if (expectsJson(req)) return void res.status(429).json({ message: 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.' });
            flash(req, { error: 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.' });
            back(req, res);
        },
    });
}

const wrap =
    (h: Handler): RequestHandler =>
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            await h(req, res);
        } catch (e) {
            next(e);
        }
    };

type Adder = (path: string, name: string | null, ...h: Array<RequestHandler | Handler>) => void;
export interface Routes {
    get: Adder;
    post: Adder;
    put: Adder;
    patch: Adder;
    delete: Adder;
    group(opts: { prefix?: string; name?: string; middleware?: RequestHandler[] }, fn: (r: Routes) => void): void;
}

/** Route registration that also records the route name for route() on both sides. */
export function routes(router: Router, prefix = '', namePrefix = '', shared: RequestHandler[] = []): Routes {
    const add = (method: Method, path: string, name: string | null, ...rest: Array<RequestHandler | Handler>) => {
        const full = (prefix + path).replace(/\/+$/, '') || '/';
        if (name) registerRoute(namePrefix + name, full);
        const handler = rest.pop() as Handler;
        recordGuard(method, full, name ? namePrefix + name : null, [...shared, ...(rest as RequestHandler[])]);
        router[method](full, ...shared, ...(rest as RequestHandler[]), wrap(handler));
    };
    return {
        get: (path: string, name: string | null, ...h: Array<RequestHandler | Handler>) => add('get', path, name, ...h),
        post: (path: string, name: string | null, ...h: Array<RequestHandler | Handler>) => add('post', path, name, ...h),
        put: (path: string, name: string | null, ...h: Array<RequestHandler | Handler>) => add('put', path, name, ...h),
        patch: (path: string, name: string | null, ...h: Array<RequestHandler | Handler>) => add('patch', path, name, ...h),
        delete: (path: string, name: string | null, ...h: Array<RequestHandler | Handler>) => add('delete', path, name, ...h),
        group: (opts: { prefix?: string; name?: string; middleware?: RequestHandler[] }, fn: (r: ReturnType<typeof routes>) => void) =>
            fn(routes(router, prefix + (opts.prefix ?? ''), namePrefix + (opts.name ?? ''), [...shared, ...(opts.middleware ?? [])])),
    };
}

/** Route parameter as a positive integer id, or 404. */
export function idParam(req: Request, name: string): number {
    const raw = req.params[name];
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw new HttpError(404);
    return Number(raw);
}

export const param = (req: Request, name: string): string => String(req.params[name] ?? '');
