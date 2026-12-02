/**
 * Paying for the patient app per active patient per month (owner's decision 2026-10-25,
 * decisions/0019; Core's decisions/0013).
 *
 * A patient is active in a month when they had app access (attached, treatment not finished) at
 * any moment of it, Tehran calendar. Patients with ORTHO Lab work are free (owner's decision
 * 2026-10-25). Once a month is over, the worker reports the count to Ortho Core, which charges the
 * clinic's wallet at the price the platform team set (free while unpriced).
 *
 * Guarantees: a month is reported once (Core's idempotency key `clinic-<id>-app-<period>`); a
 * month the wallet could not cover stays `unpaid` and is retried hourly; while a month is unpaid,
 * no new patient gets access, but patients who have it keep it (a patient must not lose their
 * app over the clinic's balance).
 * Never: charge here or decide a price; Core does both. Never bill a clinic Core does not decide
 * for (no wallet connected): its months are recorded as `free`.
 */
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { localDate } from '../../lib/time.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { callCore, CoreApiError } from '../messaging/core.js';
import { coreDecides } from './modules.js';

/** The month a moment falls in, 'YYYY-MM' (Tehran). */
export const periodOf = (at: Date): string => localDate(at).slice(0, 7);

/** How long an unpaid month waits before Core is asked again. */
const RETRY_MS = 60 * 60_000;

/** Note that a patient has app access this month. `labCase`: an ORTHO Lab aligner patient (free). */
export async function noteActive(clinicId: number, patientId: number, labCase: boolean, now = new Date()): Promise<void> {
    await db()
        .insertInto('app_usage')
        .values({ clinic_id: clinicId, period: periodOf(now), patient_id: patientId, lab_case: labCase ? 1 : 0 })
        .onDuplicateKeyUpdate({ lab_case: sql`GREATEST(lab_case, VALUES(lab_case))` })
        .execute();
}

/** The month this process last noted every active patient for; the sweep is needed once per month. */
let sweptPeriod: string | null = null;

/**
 * Note every patient with app access in the month of `now`. Only the first worker tick of a month
 * (and the first after a restart) sweeps: within a month a patient who gains access is noted by
 * `noteActive` at that moment, so later sweeps found nothing new yet read every patient row each
 * minute (found 2026-10-25, decisions/0029). The sweep reads only patients with an app account
 * (index patients_app_access, migration 0026).
 */
async function noteAllActive(now: Date): Promise<void> {
    const period = periodOf(now);
    if (sweptPeriod === period) return;
    await sql`INSERT IGNORE INTO app_usage (clinic_id, period, patient_id, lab_case)
        SELECT clinic_id, ${period}, id, 0 FROM patients
        WHERE app_account_id IS NOT NULL AND app_finished_at IS NULL`.execute(db());
    sweptPeriod = period;
}

/** Forget which month was swept (tests that reset the database within one month). */
export function resetAppUsageSweep(): void {
    sweptPeriod = null;
}

/** Whether a month is still unpaid: new patients then cannot be given access until the wallet is topped up. */
export async function appBillingBlocked(clinicId: number): Promise<boolean> {
    return !!(await db().selectFrom('app_usage_bills').select('period').where('clinic_id', '=', clinicId).where('status', '=', 'unpaid').executeTakeFirst());
}

/** Report one finished month of one clinic to Core. Never throws; returns whether it settled. */
async function reportMonth(clinicId: number, period: string, accountId: string | null, now: Date): Promise<boolean> {
    const counted = await db()
        .selectFrom('app_usage')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('clinic_id', '=', clinicId)
        .where('period', '=', period)
        .where('lab_case', '=', 0)
        .executeTakeFirstOrThrow();
    const quantity = Number(counted.n);
    const save = (status: string, amount: number | null, retry: boolean) =>
        db()
            .insertInto('app_usage_bills')
            .values({ clinic_id: clinicId, period, quantity, amount_rials: amount, status, attempts: 1, next_attempt_at: retry ? new Date(now.getTime() + RETRY_MS) : null })
            .onDuplicateKeyUpdate({ quantity, amount_rials: amount, status, attempts: sql`attempts + 1`, next_attempt_at: retry ? new Date(now.getTime() + RETRY_MS) : null })
            .execute();
    if (!coreDecides(accountId)) {
        await save('free', 0, false);
        return true;
    }
    try {
        const { charge } = await callCore<{ charge: { amount_rials: number } }>('POST', `/accounts/${encodeURIComponent(accountId)}/usage`, {
            meter: 'app_patient',
            period,
            quantity,
            idempotency_key: `clinic-${clinicId}-app-${period}`,
        });
        await save('charged', charge.amount_rials, false);
        return true;
    } catch (e) {
        const unpaid = e instanceof CoreApiError && e.status === 402;
        if (!unpaid) logger.warn({ err: e, clinicId, period }, 'app usage report failed');
        await save(unpaid ? 'unpaid' : 'pending', null, true);
        return false;
    }
}

/**
 * The worker's step: note this month's active patients, then report every finished month not yet
 * settled (new ones, and unpaid or failed ones whose retry time has come). Returns how many months
 * settled. Safe to repeat.
 */
export async function runAppUsage(now = new Date()): Promise<number> {
    await noteAllActive(now);
    const current = periodOf(now);
    const due = await db()
        .selectFrom('app_usage as u')
        .innerJoin('clinics as c', 'c.id', 'u.clinic_id')
        .leftJoin('app_usage_bills as b', (j) => j.onRef('b.clinic_id', '=', 'u.clinic_id').onRef('b.period', '=', 'u.period'))
        .select(['u.clinic_id', 'u.period', 'c.core_account_id'])
        .distinct()
        .where('u.period', '<', current)
        .where((eb) => eb.or([eb('b.status', 'is', null), eb.and([eb('b.status', 'in', ['unpaid', 'pending']), eb('b.next_attempt_at', '<=', now)])]))
        .execute();
    let settled = 0;
    for (const m of due) if (await reportMonth(m.clinic_id, m.period, m.core_account_id, now)) settled++;
    return settled;
}

/** What the app pages show about billing. */
export interface AppUsageSummary {
    period: string;
    /** Active patients this month, and how many of them are free lab patients. */
    active: number;
    free_lab: number;
    blocked: boolean;
    /** The last few reported months, newest first. */
    bills: Array<{ period: string; quantity: number; amount_rials: number | null; status: string }>;
}

export async function appUsageSummary(clinicId: number, now = new Date()): Promise<AppUsageSummary> {
    const period = periodOf(now);
    const [rows, bills] = await Promise.all([
        db().selectFrom('app_usage').select('lab_case').where('clinic_id', '=', clinicId).where('period', '=', period).execute(),
        db().selectFrom('app_usage_bills').select(['period', 'quantity', 'amount_rials', 'status']).where('clinic_id', '=', clinicId).orderBy('period', 'desc').limit(6).execute(),
    ]);
    return {
        period,
        active: rows.length,
        free_lab: rows.filter((r) => r.lab_case).length,
        blocked: bills.some((b) => b.status === 'unpaid'),
        bills: bills.map((b) => ({ ...b, amount_rials: b.amount_rials === null ? null : Number(b.amount_rials) })),
    };
}

/** What the patient-app list shows about paying for it. */
export interface AppBilling {
    /** true: paid per active patient through Ortho Core; false: the lab's packages, as before. */
    core: boolean;
    /** Core's price per active patient per month; null = free or unknown. */
    price_rials: number | null;
    default_access: boolean;
    usage: AppUsageSummary;
}

/** Billing state for the app pages. Never throws for Core's failures (the price is then unknown). */
export async function appBilling(clinicId: number): Promise<AppBilling> {
    const clinic = await db().selectFrom('clinics').select(['core_account_id', 'app_default_access']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    const core = coreDecides(clinic.core_account_id);
    let price: number | null = null;
    if (core) {
        try {
            const { meters } = await callCore<{ meters: Array<{ key: string; price_rials: number | null }> }>('GET', '/meters');
            price = meters.find((m) => m.key === 'app_patient')?.price_rials ?? null;
        } catch {
            price = null;
        }
    }
    return { core, price_rials: price, default_access: !!clinic.app_default_access, usage: await appUsageSummary(clinicId) };
}

/** Whether new patients of the clinic get app access by default. Side effect: audit `clinic.app_default_access`. */
export async function setDefaultAccess(user: AuthUser, on: boolean): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await db().updateTable('clinics').set({ app_default_access: on ? 1 : 0, updated_at: new Date() }).where('id', '=', clinicId).execute();
    await audit('clinic.app_default_access', { type: 'clinic', id: clinicId }, { on });
}
