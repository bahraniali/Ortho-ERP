/**
 * Settings → «امکانات» (owner's scenario 2026-10-25, decisions/0017): the modules the platform
 * team has rolled out to this clinic, and turning one on from inside the clinic. A free public
 * module is turned on with one tap; a priced one is bought from the clinic's wallet as a package.
 *
 * Guarantees: every change goes through Core, which checks the rollout, the price and the owner's
 * doctor kind (Ortho.ir is closed to residents, Core's decisions/0010); the module cache is
 * dropped afterwards so the clinic sees the change at once.
 * While Core does not answer, the page says how old the kept answer is (decisions/0360).
 * Never: turn a module on locally when Core decides, or decide a price here.
 */
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import { buyPackage } from '../clinic/packages.js';
import type { AuthUser } from '../identity/users.js';
import { callCore, CoreApiError, coreMessagingEnabled } from '../messaging/core.js';
import { coreCacheAge, type CoreCacheAge } from '../system/coreCache.js';
import { type CoreModule, coreModulesOf, resetModuleCache, withLocalReasons } from './modules.js';

/** What the modules page shows. */
export type ModulesView =
    | { state: 'off' }
    | { state: 'not_connected' }
    | { state: 'unreachable'; cached: CoreCacheAge | null }
    | { state: 'ready'; modules: CoreModule[]; balance_rials: number };

const accountOf = async (clinicId: number) => (await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicId).executeTakeFirstOrThrow()).core_account_id;

/** The clinic's modules and wallet balance, live from Core. Never throws for Core's failures. */
export async function modulesView(clinicId: number): Promise<ModulesView> {
    if (!coreMessagingEnabled()) return { state: 'off' };
    const accountId = await accountOf(clinicId);
    if (!accountId) return { state: 'not_connected' };
    const free = await db().selectFrom('clinics').select(['lab_free_at', 'ortho_ir_free_at']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    try {
        const [modules, { account }] = await Promise.all([
            coreModulesOf(accountId, true),
            callCore<{ account: { id: string; balance_rials: number } }>('GET', `/accounts/${encodeURIComponent(accountId)}`),
        ]);
        if (!modules) return { state: 'unreachable', cached: await coreCacheAge(clinicId) };
        return { state: 'ready', modules: withLocalReasons(modules, !!free.lab_free_at, !!free.ortho_ir_free_at), balance_rials: account.balance_rials };
    } catch (e) {
        if (e instanceof CoreApiError) return { state: 'unreachable', cached: await coreCacheAge(clinicId) };
        throw e;
    }
}

/**
 * Turn on a free public module for the clinic. Throws ValidationError 'module': wallet not
 * connected, module priced (buy it instead), closed to the owner's doctor kind, hidden, or Core
 * unreachable. Side effects: the activation in Core; audit `clinic.module_activated`.
 */
export async function activateModule(user: AuthUser, key: string): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const accountId = await accountOf(clinicId);
    if (!accountId) throw ValidationError.of('module', 'اول کیف پول مطب را در «پیام‌رسانی و کیف پول» وصل کنید.');
    const module = (await coreModulesOf(accountId, true))?.find((m) => m.key === key);
    if (!module) throw ValidationError.of('module', 'این امکان هنوز برای مطب شما باز نشده است.');
    if (module.state === 'active') return;
    if (module.state === 'not_for_residents') throw ValidationError.of('module', 'این امکان برای رزیدنت‌ها نیست.');
    if (module.prices.length) throw ValidationError.of('module', 'این امکان با خرید بسته فعال می‌شود.');
    const sub = (await db().selectFrom('users').select('platform_sub').where('id', '=', user.id).executeTakeFirstOrThrow()).platform_sub;
    try {
        await callCore('POST', `/accounts/${encodeURIComponent(accountId)}/modules/${encodeURIComponent(key)}/activate`, { sub });
    } catch (e) {
        if (!(e instanceof CoreApiError)) throw e;
        // Core changed its mind between the two calls (rollout or price); the page shows the new state.
        if (e.status === 404 || e.status === 422) throw ValidationError.of('module', 'وضعیت این امکان عوض شده است. صفحه را دوباره باز کنید.');
        throw ValidationError.of('module', 'حساب ارتو در دسترس نیست. چند دقیقه دیگر دوباره امتحان کنید.');
    }
    resetModuleCache(accountId);
    await audit('clinic.module_activated', { type: 'clinic', id: clinicId }, { module: key });
}

/**
 * Buy a priced module's package from the wallet (see buyPackage for inputs and errors), then
 * forget the cached modules so it opens at once.
 */
export async function buyModule(user: AuthUser, input: { plan: unknown; months: unknown; key: unknown }): Promise<void> {
    await buyPackage(user, input);
    const accountId = await accountOf(user.clinic!.clinicId);
    if (accountId) resetModuleCache(accountId);
}
