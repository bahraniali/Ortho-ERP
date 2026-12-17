/**
 * Which modules a clinic has (owner's scenario 2026-10-25, decisions/0016 and 0017).
 *
 * Modules: `app` (ORTHO Lab's patient app), `lab` (aligner orders), `clinic` (the full clinic:
 * calendar, payments, services, processes), `ortho_ir` and `space` (the doctor's presence there).
 *
 * Who decides:
 * - when the clinic's wallet is connected to Ortho Core, Core does: the platform team rolls each
 *   module out (off, pilot clinics, everyone) and the clinic turns a public one on, free or by
 *   buying its package (Core's decisions/0011). Pages use the last answer at once and refresh
 *   it in the background once it is a minute old; the last answer is kept while Core cannot be reached,
 *   in memory and in `core_cache` (decisions/0360), so a clinic server that restarts without internet
 *   keeps its modules; an answer older than 14 days still counts (the modules page warns), and a
 *   mirror reads only that kept answer;
 * - otherwise the clinic's own switches in `clinics.modules` (app and lab), as before.
 * The full clinic is always on for clinics made before web sign-up (`app_first = 0`): turning a
 * clinic's calendar off under it would break a running practice.
 * A local reason can turn a module on at no charge over Core's answer: `clinics.lab_free_at` (reason
 * `lab_doctor`) keeps the lab module on for a doctor who only works with ORTHO Lab (owner's decision
 * 2026-10-25, decisions/0035): their clinic must never need a paid Core package to see their cases. It keeps the
 * patient-app module on too (owner's launch plan 2026-12-15, decisions/0380): the lab charges nothing for a patient
 * it has an order for, and still asks its app package for any other patient.
 *
 * Guarantees: with LAB_DRIVER=off, app and lab are off whatever Core or the row says; an outage at
 * Core with nothing cached never locks the full clinic (a practice must keep working).
 * Never: decide prices or charge here; Core does both.
 */
import { parseBranches } from '../clinic/branches.js';
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { labEnabled } from '../lab/client.js';
import { coreMessagingEnabled } from '../messaging/core.js';
import { coreModulesCached } from '../system/coreCache.js';

export interface Modules {
    app: boolean;
    lab: boolean;
    clinic: boolean;
    ortho_ir: boolean;
    space: boolean;
}
export type ModuleName = keyof Modules;

/** The clinic's own switches, used when Core does not decide. */
type LocalModules = Pick<Modules, 'app' | 'lab'>;

/** A module as Core reports it for the clinic's account (Core's GET /accounts/:id/modules). */
export interface CoreModule {
    key: string;
    label: string;
    pitch: string;
    state: 'active' | 'available' | 'not_for_residents';
    /** `lab_free`, `ortho_ir_free`: not Core's answer, the clinic's own free module (decisions/0035, 0384). */
    via: 'pilot' | 'free' | 'package' | 'lab_free' | 'ortho_ir_free' | null;
    plan: string | null;
    prices: Array<{ months: number; price_rials: number }>;
    ends_at: string | null;
}

export const NO_MODULES: Modules = { app: false, lab: false, clinic: false, ortho_ir: false, space: false };

export const defaultModules = (): LocalModules => ({ app: labEnabled(), lab: false });

/** The clinic's own switches from `clinics.modules`; NULL means the defaults. */
export function parseModules(raw: string | null | undefined): LocalModules {
    const stored = readJson<Partial<LocalModules> | null>(raw ?? null, null);
    const base = defaultModules();
    const merged = { app: typeof stored?.app === 'boolean' ? stored.app : base.app, lab: typeof stored?.lab === 'boolean' ? stored.lab : base.lab };
    return labEnabled() ? merged : { app: false, lab: false };
}

/**
 * How long Core's answer counts as fresh: a module bought or switched in Core shows within a minute.
 * Every staff page asks for the modules (the menu and `needsModule`), so a page never waits for Core
 * once there is an answer: an older answer is used at once and refreshed in the background
 * (pages slowed down in 0.4.1 while each one waited for Core, found 2026-10-25).
 */
const CORE_TTL_MS = 60_000;
/** After Core did not answer, wait this long before asking again, so an outage does not slow every page. */
const CORE_RETRY_MS = 30_000;
/** The first question for an account waits at most this long; after that the clinic's own switches apply. */
const FIRST_ANSWER_MS = 2_000;

interface CacheEntry {
    at: number;
    modules: CoreModule[] | null;
    failedAt: number;
    pending: Promise<CoreModule[] | null> | null;
}
const coreCache = new Map<string, CacheEntry>();

/** Forget Core's cached answers (tests, and after the clinic turns a module on). */
export function resetModuleCache(accountId?: string): void {
    if (accountId) coreCache.delete(accountId);
    else coreCache.clear();
}

/**
 * Ask Core once for this account (one question at a time per account); never throws. When Core
 * does not answer, the answer kept in `core_cache` stands in and Core is asked again after a rest.
 */
function refresh(accountId: string, entry: CacheEntry): Promise<CoreModule[] | null> {
    const asked = Date.now();
    entry.pending ??= coreModulesCached(accountId)
        .then((answer) => {
            const fromCore = !!answer && answer.fetchedAt.getTime() >= asked;
            if (fromCore) Object.assign(entry, { at: Date.now(), modules: answer.value, failedAt: 0 });
            else Object.assign(entry, { modules: answer?.value ?? entry.modules, failedAt: Date.now() });
            return entry.modules;
        })
        .catch(() => {
            entry.failedAt = Date.now();
            return entry.modules;
        })
        .finally(() => {
            entry.pending = null;
        });
    return entry.pending;
}

const timeout = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms).unref());

/**
 * Core's modules for this account, or null when Core has not answered yet. A cached answer comes
 * back at once, refreshed in the background when older than a minute; only the very first
 * question waits, at most two seconds. `fresh` waits for Core's current answer (the modules page,
 * buying a module).
 */
export async function coreModulesOf(accountId: string, fresh = false): Promise<CoreModule[] | null> {
    let entry = coreCache.get(accountId);
    if (!entry) coreCache.set(accountId, (entry = { at: 0, modules: null, failedAt: 0, pending: null }));
    if (fresh) return refresh(accountId, entry);
    const now = Date.now();
    const stale = now - entry.at >= CORE_TTL_MS;
    const resting = now - entry.failedAt < CORE_RETRY_MS;
    if (stale && !resting) {
        const asked = refresh(accountId, entry);
        if (!entry.modules) return Promise.race([asked, timeout(FIRST_ANSWER_MS, null)]);
    }
    return entry.modules;
}

/** Whether Core decides this clinic's modules: Core is configured and the wallet is connected. */
export const coreDecides = (accountId: string | null): accountId is string => coreMessagingEnabled() && !!accountId;

/** The columns of `clinics` that decide a clinic's modules (and whether Core bills it). */
export interface ModuleRow {
    modules: string | null;
    app_first: number;
    core_account_id: string | null;
    /** Set: the lab module is on at no charge (a lab doctor's clinic, decisions/0035). */
    lab_free_at: Date | null;
    /** Set: the Ortho.ir module is on at no charge (an Ortho.ir doctor's clinic, decisions/0384). */
    ortho_ir_free_at?: Date | null;
    /** Read in the same query for the pages' shared `moneyUnit` (decisions/0074). */
    money_unit?: string;
    /** Read in the same query for the pages' shared `simpleMenu` (decisions/0126). */
    menu_mode?: string;
    /** The practice's branches (decisions/0280): the patient app needs orthodontics. Absent reads as on. */
    branches?: string | null;
}

/** The clinic's module columns, or undefined when there is no such clinic. One read of `clinics`. */
export function loadModuleRow(clinicId: number): Promise<ModuleRow | undefined> {
    return db().selectFrom('clinics').select(['modules', 'app_first', 'core_account_id', 'lab_free_at', 'ortho_ir_free_at', 'money_unit', 'menu_mode', 'branches']).where('id', '=', clinicId).executeTakeFirst();
}

/** The modules this clinic has now. */
export async function clinicModules(clinicId: number): Promise<Modules> {
    return modulesOfRow(await loadModuleRow(clinicId));
}

/**
 * The modules a clinic has, from its row already read (pages read the row once per request,
 * http/requestClinic.ts). No row: no modules.
 */
export async function modulesOfRow(row: ModuleRow | undefined): Promise<Modules> {
    if (!row) return { ...NO_MODULES };
    const modules = await switchedModules(row);
    // The patient app is only for orthodontic treatments for now (owner 2026-11-08, decisions/0280): without
    // orthodontics among the practice's branches it is off whatever was bought or switched.
    return parseBranches(row.branches).includes('ortho') ? modules : { ...modules, app: false };
}

/** The modules from the clinic's own switches or Core's answer, before the practice's branches. */
async function switchedModules(row: ModuleRow): Promise<Modules> {
    const local = parseModules(row.modules);
    const fullClinicAlways = !row.app_first;
    const labFree = labEnabled() && !!row.lab_free_at;
    // The owner gave the Ortho.ir section free to an Ortho.ir doctor who had no clinic (2026-12-17, decisions/0384).
    const orthoIrFree = !!row.ortho_ir_free_at;
    const fromCore = coreDecides(row.core_account_id) ? await coreModulesOf(row.core_account_id) : null;
    if (!fromCore) return { ...local, app: local.app || labFree, lab: local.lab || labFree, clinic: true, ortho_ir: orthoIrFree, space: false };
    const on = (key: string) => fromCore.some((m) => m.key === key && m.state === 'active');
    return {
        app: labFree || (labEnabled() && on('app')),
        lab: labFree || (labEnabled() && on('lab')),
        clinic: fullClinicAlways || on('clinic'),
        ortho_ir: orthoIrFree || on('ortho_ir'),
        space: on('space'),
    };
}

/**
 * Core's module list as the clinic's «امکانات» page shows it: with a free lab module
 * (`lab_free_at`), the lab and patient-app rows read active `via: 'lab_free'`, and with a free Ortho.ir module
 * (`ortho_ir_free_at`, decisions/0384) its row reads active `via: 'ortho_ir_free'`; they have nothing to buy, so the
 * doctor is never offered a package for what they already have free (decisions/0035).
 */
export function withLocalReasons(modules: CoreModule[], labFree: boolean, orthoIrFree = false): CoreModule[] {
    const freeVia = (key: string): CoreModule['via'] => (labFree && (key === 'lab' || key === 'app') ? 'lab_free' : orthoIrFree && key === 'ortho_ir' ? 'ortho_ir_free' : null);
    return modules.map((m) => {
        const via = freeVia(m.key);
        return via && m.state !== 'active' ? { ...m, state: 'active', via, prices: [], plan: null, ends_at: null } : m;
    });
}

/** Save the clinic's own switches (used only while Core does not decide). */
export async function saveModules(clinicId: number, modules: LocalModules): Promise<void> {
    await db()
        .updateTable('clinics')
        .set({ modules: toJson({ app: !!modules.app, lab: !!modules.lab }), updated_at: new Date() })
        .where('id', '=', clinicId)
        .execute();
}

export async function moduleOn(clinicId: number, name: ModuleName): Promise<boolean> {
    return (await clinicModules(clinicId))[name];
}

/** The lab (aligner order) module of a clinic; kept for callers written against the earlier helper. */
export const labModuleOn = (clinicId: number): Promise<boolean> => moduleOn(clinicId, 'lab');
