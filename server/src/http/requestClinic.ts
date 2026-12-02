/**
 * What one request knows about the clinic it works in, read once and shared by the middleware,
 * the controller and the page's shared props.
 *
 * Why: a page used to read the same `clinics` row up to three times (needsModule, the shared
 * `modules` prop, the shared `coreBilling` prop), found by the 2026-10-25 measurement
 * (decisions/0029). The answers live in `res.locals`, so they never outlive the request.
 *
 * Rules: the clinic is the session's (staff) or the portal visitor's; a request that changes the
 * clinic's modules and then renders in the same request must call `forgetRequestClinic`.
 * Never: cache across requests here (Core's module answers have their own cache in modules.ts).
 */
import type { Request } from 'express';
import { parseBranches } from '../domain/clinic/branches.js';
import type { Branch } from '../domain/services/branches.js';
import { coreDecides, loadModuleRow, modulesOfRow, NO_MODULES, type ModuleRow, type Modules } from '../domain/app/modules.js';

interface RequestClinic {
    clinicId: number;
    row: Promise<ModuleRow | undefined>;
    modules?: Promise<Modules>;
}

const KEY = 'requestClinic';

/** The clinic this request works in: the staff member's active clinic, else the portal's. */
function clinicIdOf(req: Request): number | null {
    return req.authUser?.clinic?.clinicId ?? req.portal?.clinicId ?? null;
}

function memo(req: Request, clinicId: number): RequestClinic {
    const locals = req.res!.locals as Record<string, RequestClinic | undefined>;
    let entry = locals[KEY];
    if (!entry || entry.clinicId !== clinicId) locals[KEY] = entry = { clinicId, row: loadModuleRow(clinicId) };
    return entry;
}

/** The modules of the request's clinic (none without one). Reads `clinics` at most once per request. */
export function requestModules(req: Request): Promise<Modules> {
    const clinicId = clinicIdOf(req);
    if (!clinicId) return Promise.resolve({ ...NO_MODULES });
    const entry = memo(req, clinicId);
    entry.modules ??= entry.row.then(modulesOfRow);
    return entry.modules;
}

/** Whether Ortho Core bills the request's clinic (its wallet is connected). Same single read. */
export async function requestCoreBilling(req: Request): Promise<boolean> {
    const clinicId = clinicIdOf(req);
    if (!clinicId) return false;
    return coreDecides((await memo(req, clinicId).row)?.core_account_id ?? null);
}

/** How the request's clinic types and reads amounts (decisions/0074); tomans without a clinic. Same single read. */
export async function requestMoneyUnit(req: Request): Promise<'toman' | 'rial'> {
    const clinicId = clinicIdOf(req);
    if (!clinicId) return 'toman';
    return (await memo(req, clinicId).row)?.money_unit === 'rial' ? 'rial' : 'toman';
}

/** Whether the request's clinic shows the simple menu (decisions/0126). Same single read. */
export async function requestSimpleMenu(req: Request): Promise<boolean> {
    const clinicId = clinicIdOf(req);
    if (!clinicId) return false;
    return (await memo(req, clinicId).row)?.menu_mode === 'simple';
}

/** The request's clinic's branches of dentistry (decisions/0280); none without a clinic. Same single read. */
export async function requestBranches(req: Request): Promise<Branch[]> {
    const clinicId = clinicIdOf(req);
    if (!clinicId) return [];
    return parseBranches((await memo(req, clinicId).row)?.branches);
}

/** Drop what this request read about its clinic, after it changed the clinic's modules or wallet. */
export function forgetRequestClinic(req: Request): void {
    delete (req.res!.locals as Record<string, unknown>)[KEY];
}
