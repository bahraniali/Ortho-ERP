/**
 * «حساب بیمه‌ها» (decisions/0225, owner's ask 2026-11-03 «ارتباطش با مالی و حسابداری هم تعریف کن»): for each
 * insurer, what it still owes and for how long, what it paid in each of the last six Persian months, and how
 * much of what it was asked for it never paid (the shortfall rate).
 *
 * Rules it guarantees:
 * - computed from the claims and their payments only (claims.ts); nothing is stored or estimated;
 * - age counts from the day a claim became owed (`activated_at`), so a claim waiting for its contract or
 *   consent is not aging; waiting claims are shown apart;
 * - amounts are whole rials.
 * Never: change a claim, or read another clinic's.
 */
import { db } from '../../db/index.js';
import { daysBetween, fromJalali, JALALI_MONTHS, localDate, toJalali, type IsoDate } from '../../lib/time.js';

/** What an insurer owes by age, in days since the claim became owed. */
export interface Aging { upTo30: number; upTo60: number; upTo90: number; older: number }

/** One insurer's account. */
export interface InsurerAccount {
    insurer_id: number;
    insurer: string;
    /** Claims owed and not closed, and what is still unpaid on them. */
    open_claims: number;
    owed: number;
    aging: Aging;
    /** Claims still waiting for the contract or the consent; not owed yet. */
    waiting: number;
    /** Paid per month, oldest first, matching `months`. */
    received: number[];
    /** Closed claims: what was asked, and the part never paid, in percent of it (null with none closed). */
    closed_amount: number;
    shortfall: number;
    shortfall_rate: number | null;
}

const MONTHS = 6;

/** The last six Persian months, oldest first: their labels and [first day, first day of the next). */
function lastMonths(today: IsoDate): Array<{ label: string; from: IsoDate; to: IsoDate }> {
    const { jy, jm } = toJalali(today);
    return Array.from({ length: MONTHS }, (_, i) => {
        const back = MONTHS - 1 - i;
        const m0 = (jy * 12 + (jm - 1)) - back;
        const [y, m] = [Math.floor(m0 / 12), (m0 % 12) + 1];
        const next = m0 + 1;
        return { label: `${JALALI_MONTHS[m - 1]} ${y}`, from: fromJalali(y, m, 1), to: fromJalali(Math.floor(next / 12), (next % 12) + 1, 1) };
    });
}

/** The clinic's insurers with any claim, by name, and the six months' labels. No side effects. */
export async function insurerReport(clinicId: number, today: IsoDate = localDate()): Promise<{ months: string[]; insurers: InsurerAccount[] }> {
    const months = lastMonths(today);
    const claims = await db()
        .selectFrom('insurance_claims as c')
        .innerJoin('insurers as i', 'i.id', 'c.insurer_id')
        .select(['c.id', 'c.insurer_id', 'i.name', 'c.amount', 'c.status', 'c.shortfall', 'c.activated_at', 'c.created_at'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.status', '!=', 'cancelled')
        .execute();
    const payments = await db().selectFrom('insurance_claim_payments').select(['claim_id', 'amount', 'received_on']).where('clinic_id', '=', clinicId).execute();
    const paidOn = new Map<number, number>();
    for (const p of payments) paidOn.set(p.claim_id, (paidOn.get(p.claim_id) ?? 0) + Number(p.amount));
    const byInsurer = new Map<number, InsurerAccount>();
    const account = (id: number, name: string) => {
        if (!byInsurer.has(id)) byInsurer.set(id, { insurer_id: id, insurer: name, open_claims: 0, owed: 0, aging: { upTo30: 0, upTo60: 0, upTo90: 0, older: 0 }, waiting: 0, received: months.map(() => 0), closed_amount: 0, shortfall: 0, shortfall_rate: null });
        return byInsurer.get(id)!;
    };
    const insurerOf = new Map<number, number>();
    for (const c of claims) {
        const a = account(c.insurer_id, c.name);
        insurerOf.set(c.id, c.insurer_id);
        const amount = Number(c.amount);
        if (c.status === 'awaiting_contract') a.waiting += amount;
        else if (c.status === 'closed') {
            a.closed_amount += amount;
            a.shortfall += Number(c.shortfall);
        } else {
            const left = amount - (paidOn.get(c.id) ?? 0);
            a.open_claims += 1;
            a.owed += left;
            const age = daysBetween(localDate(new Date(c.activated_at ?? c.created_at)), today);
            a.aging[age <= 30 ? 'upTo30' : age <= 60 ? 'upTo60' : age <= 90 ? 'upTo90' : 'older'] += left;
        }
    }
    for (const p of payments) {
        const day = String(p.received_on as unknown instanceof Date ? (p.received_on as unknown as Date).toISOString() : p.received_on).slice(0, 10);
        const i = months.findIndex((m) => day >= m.from && day < m.to);
        const insurer = insurerOf.get(p.claim_id);
        if (i >= 0 && insurer) byInsurer.get(insurer)!.received[i] += Number(p.amount);
    }
    const insurers = [...byInsurer.values()]
        .map((a) => ({ ...a, shortfall_rate: a.closed_amount ? Math.round((a.shortfall * 1000) / a.closed_amount) / 10 : null }))
        .sort((x, y) => x.insurer.localeCompare(y.insurer, 'fa'));
    return { months: months.map((m) => m.label), insurers };
}
