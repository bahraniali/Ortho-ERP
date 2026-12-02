/**
 * The clinic's packages (roadmap phase 2.3, decisions/0013): bought from the clinic's wallet in
 * Ortho Core (Core's decisions/0008), copied here so feature checks never wait on Core.
 *
 * Rules it guarantees:
 * - the clinic app itself is free; a feature tied to a package is locked only while that package
 *   is on sale in Core and the clinic has no running subscription to it. A package nobody priced
 *   yet locks nothing (owner's decision 2026-10-25: sales stay off until priced), and a server
 *   with no Core connection locks nothing;
 * - a purchase carries an idempotency key, so a double click or a retry is charged once;
 * - the local copy is replaced as a whole from Core after a purchase and on the packages page;
 * - the packages on sale are kept in `core_cache` too (decisions/0360): a clinic server without
 *   internet keeps Core's last list, past 14 days with a warning on the packages page, never a block.
 * Never: decide a price or charge here; Core does both.
 */
import { db, transaction } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { callCore, CoreApiError, coreMessagingEnabled } from '../messaging/core.js';
import { coreCacheAge, type CoreCacheAge, corePlansCached } from '../system/coreCache.js';

/** A package as Core sells it. */
export interface CorePlan {
    key: string;
    label: string;
    feature: string;
    quota_gb: number | null;
    prices: Array<{ months: number; price_rials: number }>;
}

interface CoreSubscription {
    id: string;
    plan: string;
    label: string;
    feature: string;
    quota_gb: number | null;
    months: number;
    price_rials: number;
    starts_at: string;
    ends_at: string;
}

/** How long the list of packages on sale is reused before asking Core again. */
const CATALOG_TTL_MS = 10 * 60_000;
let catalogCache: { at: number; plans: CorePlan[] } | null = null;

/** Forget the cached list of packages on sale (tests, and after a purchase). */
export function resetPackageCatalog(): void {
    catalogCache = null;
}

/**
 * The packages on sale, from Core (cached in memory for ten minutes, and Core's last list in
 * `core_cache` while Core does not answer). Throws CoreApiError when Core cannot be asked and
 * nothing is kept.
 */
async function onSale(): Promise<CorePlan[]> {
    if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.plans;
    const answer = await corePlansCached();
    if (!answer) throw new CoreApiError(0, 'unreachable', 'Ortho Core did not answer');
    catalogCache = { at: Date.now(), plans: answer.value };
    return answer.value;
}

/**
 * Whether the clinic may use a feature that a package unlocks ('online_payments', 'patient_app',
 * 'smile_widget'). True with a running subscription, and true while no package for it is on sale.
 * When Core cannot be reached and nothing is cached, the feature stays usable: an outage at Core
 * must not stop a clinic taking payments.
 */
export async function featureAllowed(clinicId: number, feature: string): Promise<boolean> {
    if (!coreMessagingEnabled()) return true;
    const now = new Date();
    const running = await db().selectFrom('clinic_subscriptions').select('core_id').where('clinic_id', '=', clinicId).where('feature', '=', feature).where('starts_at', '<=', now).where('ends_at', '>', now).executeTakeFirst();
    if (running) return true;
    try {
        return !(await onSale()).some((p) => p.feature === feature);
    } catch {
        return true;
    }
}

/** Replace the clinic's copy of its subscriptions with Core's. Throws CoreApiError. */
export async function syncPackages(clinicId: number, accountId: string): Promise<void> {
    const { subscriptions } = await callCore<{ subscriptions: CoreSubscription[] }>('GET', `/accounts/${encodeURIComponent(accountId)}/subscriptions`);
    await transaction(async (tx) => {
        await tx.deleteFrom('clinic_subscriptions').where('clinic_id', '=', clinicId).execute();
        if (subscriptions.length) {
            await tx
                .insertInto('clinic_subscriptions')
                .values(subscriptions.map((s) => ({ core_id: s.id, clinic_id: clinicId, plan: s.plan, label: s.label, feature: s.feature, quota_gb: s.quota_gb, months: s.months, price_rials: s.price_rials, starts_at: new Date(s.starts_at), ends_at: new Date(s.ends_at) })))
                .execute();
        }
    });
}

/** What the packages page shows. */
export type PackagesView =
    | { state: 'off' }
    | { state: 'not_connected' }
    | { state: 'unreachable'; error: string; cached: CoreCacheAge | null }
    | { state: 'ready'; plans: CorePlan[]; subscriptions: Array<Omit<CoreSubscription, 'id'> & { id: string }>; balance_rials: number; storage: StorageUsage };

/** The clinic's stored files in Core (decisions/0014); quota null = no limit set. */
export interface StorageUsage {
    used_bytes: number;
    quota_bytes: number | null;
    files: number;
}

const accountOf = async (clinicId: number) => (await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicId).executeTakeFirstOrThrow()).core_account_id;

/** Packages on sale, the clinic's subscriptions and wallet balance, live from Core. Never throws for Core's failures. */
export async function packagesView(clinicId: number): Promise<PackagesView> {
    if (!coreMessagingEnabled()) return { state: 'off' };
    const accountId = await accountOf(clinicId);
    if (!accountId) return { state: 'not_connected' };
    try {
        resetPackageCatalog();
        const [plans, { account }, storage] = await Promise.all([
            onSale(),
            callCore<{ account: { id: string; balance_rials: number } }>('GET', `/accounts/${encodeURIComponent(accountId)}`),
            callCore<StorageUsage>('GET', `/accounts/${encodeURIComponent(accountId)}/storage`),
            syncPackages(clinicId, accountId),
        ]);
        const rows = await db().selectFrom('clinic_subscriptions').selectAll().where('clinic_id', '=', clinicId).orderBy('starts_at').execute();
        const subscriptions = rows.map((r) => ({ id: r.core_id, plan: r.plan, label: r.label, feature: r.feature, quota_gb: r.quota_gb, months: r.months, price_rials: Number(r.price_rials), starts_at: new Date(r.starts_at).toISOString(), ends_at: new Date(r.ends_at).toISOString() }));
        return { state: 'ready', plans, subscriptions, balance_rials: account.balance_rials, storage };
    } catch (e) {
        if (e instanceof CoreApiError) return { state: 'unreachable', error: e.message, cached: await coreCacheAge(clinicId) };
        throw e;
    }
}

/**
 * Buy `months` of a package from the clinic's wallet. `key` is the page's one-time purchase key
 * (a retry with the same key is charged once). Throws ValidationError: 'package' (wallet not
 * connected, balance too low, not for sale, Core unreachable).
 * Side effects: a charge in the clinic's wallet in Core; audit `clinic.package_bought`.
 */
export async function buyPackage(user: AuthUser, input: { plan: unknown; months: unknown; key: unknown }): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const accountId = await accountOf(clinicId);
    if (!accountId) throw ValidationError.of('package', 'اول کیف پول مطب را در «پیام‌رسانی و کیف پول» وصل کنید.');
    const key = String(input.key ?? '');
    if (!/^[a-z0-9-]{8,40}$/.test(key)) throw ValidationError.of('package', 'صفحه را دوباره باز کنید و دوباره امتحان کنید.');
    const plan = String(input.plan ?? '');
    const months = Number(input.months);
    try {
        await callCore('POST', '/subscriptions', { account: accountId, plan, months, idempotency_key: `clinic-${clinicId}-package-${key}` });
    } catch (e) {
        if (!(e instanceof CoreApiError)) throw e;
        if (e.status === 402) throw ValidationError.of('package', 'موجودی کیف پول کافی نیست. اول کیف پول را شارژ کنید.');
        if (e.status === 422) throw ValidationError.of('package', 'این بسته برای این مدت فروخته نمی‌شود.');
        throw ValidationError.of('package', 'حساب ارتو در دسترس نیست. چند دقیقه دیگر دوباره امتحان کنید.');
    }
    await audit('clinic.package_bought', { type: 'clinic', id: clinicId }, { plan, months });
    await syncPackages(clinicId, accountId).catch(() => undefined);
}
