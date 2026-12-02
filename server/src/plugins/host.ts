/**
 * The app's side of the plugin SDK (decisions/0373): the `PluginHost` a plugin's `setup` receives, built from the
 * app's own helpers, one per plugin so its pages and audit actions carry its key.
 *
 * Rules it guarantees: a plugin reaches the app only through these helpers, each acting as the signed-in person in
 * their clinic; a guard naming an unknown permission or module throws when the routes register, so a typo stops the
 * start instead of locking or opening a page. Never: hand a plugin the app's config, keys or sealing functions.
 */
import type { Request, Response } from 'express';
import { db } from '../db/index.js';
import { audit } from '../domain/audit/audit.js';
import { PERMISSIONS, type Permission } from '../domain/identity/roles.js';
import type { ModuleName } from '../domain/app/modules.js';
import { back, flash, render } from '../http/inertia.js';
import { idParam, needsModule, permission, throttle } from '../http/router.js';
import { body, clinicOf } from '../http/support.js';
import { HttpError, ValidationError } from '../lib/errors.js';
import { PLUGIN_API, type PluginHost } from './api.js';

/** The app's module names a plugin may require (domain/app/modules.ts `Modules`). */
const MODULES: readonly ModuleName[] = ['app', 'lab', 'clinic', 'ortho_ir', 'space'];

function knownPermission(name: string): Permission {
    if (!(PERMISSIONS as readonly string[]).includes(name)) throw new Error(`plugin guard: unknown permission ${name}`);
    return name as Permission;
}

function knownModule(name: string): ModuleName {
    if (!(MODULES as readonly string[]).includes(name)) throw new Error(`plugin guard: unknown module ${name}`);
    return name as ModuleName;
}

/** The host for the plugin with this key. Input: the plugin's key. No side effects until a helper is called. */
export function hostFor(key: string): PluginHost {
    return {
        pluginApi: PLUGIN_API,
        db: () => db(),
        clinicOf: (req: Request) => clinicOf(req),
        userIdOf: (req: Request) => req.user().id,
        can: (req: Request, p: string) => (PERMISSIONS as readonly string[]).includes(p) && req.user().can(p as Permission),
        render: (req: Request, res: Response, page: string, props = {}) => render(req, res, `plugins/${key}/${page}`, props),
        back: (req: Request, res: Response) => back(req, res),
        flash: (req: Request, message) => flash(req, message),
        input: (req: Request) => body(req),
        idParam: (req: Request, name: string) => idParam(req, name),
        audit: (action, subject, data) => audit(`${key}.${action}`, subject, data ?? null),
        invalid: (field: string, message: string): never => {
            throw ValidationError.of(field, message);
        },
        notFound: (): never => {
            throw new HttpError(404);
        },
        guards: {
            permission: (...names: string[]) => permission(...names.map(knownPermission)),
            needsModule: (name: string) => needsModule(knownModule(name)),
            throttle: (max: number, minutes: number) => throttle(max, minutes),
        },
    };
}
