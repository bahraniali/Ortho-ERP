/**
 * «بستن صندوق» (phase 4.7, decisions/0079): at the end of a day the desk compares what the system
 * recorded with what is in the drawer, and closes the day once.
 *
 * Rules: the day's totals come only from paid payments (by `paid_at`, the clinic's day) and refunds
 * written in the ledger that day, never typed in; cash expected = cash payments minus refunds paid
 * back (a refund is paid from the drawer, decided by the development team under the owner's go
 * 2026-10-30; to review); a day is closed once and the closing never changes; a difference needs a
 * note; money recorded on a day after it was closed is shown as «پس از بستن», so nothing is hidden. A cheque is
 * money only when it clears (method `cheque`, on that day); the paper cheques taken that day are shown apart, to be
 * matched with the safe, never counted as cash (decisions/0330).
 * Never: change or delete a payment, or close a day that has not started.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { ValidationError } from '../../lib/errors.js';
import { addDays, isIsoDate, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { closeTasksOn } from '../tasks/doneWhen.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from './money.js';
import { METHOD_LABELS } from './payments.js';

type Method = keyof typeof METHOD_LABELS;
const METHODS = Object.keys(METHOD_LABELS) as Method[];

/** The clinic's day as instants: [start, end). */
const dayRange = (day: IsoDate) => [zonedInstant(day, 0), zonedInstant(addDays(day, 1), 0)] as const;

/** Paid payments on `day` by method; `afterPayment`: only those newer than that payment id. */
async function paidByMethod(clinicId: number, day: IsoDate, afterPayment = 0) {
    const [from, to] = dayRange(day);
    const rows = await db()
        .selectFrom('payments')
        .select(['method', (eb) => eb.fn.sum<number>('amount').as('sum'), (eb) => eb.fn.countAll<number>().as('n')])
        .where('clinic_id', '=', clinicId)
        .where('status', '=', 'paid')
        .where('paid_at', '>=', from)
        .where('paid_at', '<', to)
        .where('id', '>', afterPayment)
        .groupBy('method')
        .execute();
    const byMethod = Object.fromEntries(METHODS.map((m) => [m, Number(rows.find((r) => r.method === m)?.sum ?? 0)])) as Record<Method, number>;
    return { byMethod, count: rows.reduce((n, r) => n + Number(r.n), 0) };
}

/** Refunds written in the ledger on `day`: money paid back from the drawer. */
async function refundsOn(clinicId: number, day: IsoDate): Promise<number> {
    const [from, to] = dayRange(day);
    const r = await db().selectFrom('patient_ledger').select((eb) => eb.fn.sum<number>('amount').as('sum')).where('clinic_id', '=', clinicId).where('kind', '=', 'refund').where('occurred_at', '>=', from).where('occurred_at', '<', to).executeTakeFirst();
    return Number(r?.sum ?? 0);
}

/** Cheques received from patients on `day` (the papers to put in the safe), not money yet. */
async function chequesTakenOn(clinicId: number, day: IsoDate): Promise<{ count: number; amount: number }> {
    const [from, to] = dayRange(day);
    const r = await db().selectFrom('cheques').select([(eb) => eb.fn.countAll<number>().as('n'), (eb) => eb.fn.sum<number>('amount').as('sum')]).where('clinic_id', '=', clinicId).where('direction', '=', 'in').where('created_at', '>=', from).where('created_at', '<', to).executeTakeFirst();
    return { count: Number(r?.n ?? 0), amount: Number(r?.sum ?? 0) };
}

/**
 * The till of one day for the page: totals by method, refunds, the cash expected, the cheques taken, the closing if
 * there is one, and what was recorded after it.
 */
export async function tillDay(clinicId: number, day: IsoDate = localDate()) {
    const [now, refunds, cheques] = await Promise.all([paidByMethod(clinicId, day), refundsOn(clinicId, day), chequesTakenOn(clinicId, day)]);
    const closure = await db().selectFrom('till_closures as c').innerJoin('users as u', 'u.id', 'c.closed_by').select(['c.id', 'c.totals', 'c.last_payment_id', 'c.expected_cash', 'c.counted_cash', 'c.difference', 'c.note', 'c.created_at', 'u.name as closed_by']).where('c.clinic_id', '=', clinicId).where('c.day', '=', day).executeTakeFirst();
    const after = closure ? await paidByMethod(clinicId, day, closure.last_payment_id) : null;
    return {
        day,
        today: localDate(),
        methods: METHODS.map((m) => ({ method: m, label: METHOD_LABELS[m], amount: now.byMethod[m] })),
        count: now.count,
        refunds,
        expected_cash: now.byMethod.cash - refunds,
        cheques_taken: cheques,
        closure: closure ? { ...closure, totals: readJson<Record<string, number>>(closure.totals, {}) } : null,
        after_close: after ? Object.values(after.byMethod).reduce((n, v) => n + v, 0) : 0,
    };
}

const closeSchema = z.object({
    day: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    counted_cash: z.coerce.number().int().min(0, 'مبلغ شمرده‌شده معتبر نیست.').max(MAX_AMOUNT_RIALS),
    note: z.string().trim().max(300).nullish().transform((v) => v || null),
});

/**
 * Close one day's till. Input: the day, the cash counted (rials) and a note. Result: the closing's
 * id. Errors: 422 a day in the future, a day already closed, or a difference without a note. Side
 * effects: audit `till.closed` (expected, counted, difference); that day's «بستن صندوق» tasks
 * closed (decisions/0153).
 */
export async function closeTill(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(closeSchema, input);
    if (v.day > localDate()) throw ValidationError.of('day', 'روزی را که هنوز نرسیده نمی‌توان بست.');
    const t = await tillDay(clinicId, v.day);
    if (t.closure) throw ValidationError.of('day', 'صندوق این روز قبلاً بسته شده است.');
    const difference = v.counted_cash - t.expected_cash;
    if (difference !== 0 && !v.note) throw ValidationError.of('note', 'مبلغ شمرده‌شده با صندوق یکی نیست؛ دلیل اختلاف را بنویسید.');
    const last = await db().selectFrom('payments').select((eb) => eb.fn.max<number>('id').as('id')).where('clinic_id', '=', clinicId).executeTakeFirst();
    const totals = Object.fromEntries([...t.methods.map((m) => [m.method, m.amount]), ['refunds', t.refunds]]);
    try {
        const r = await db().insertInto('till_closures').values({ clinic_id: clinicId, day: v.day, totals: toJson(totals), expected_cash: t.expected_cash, counted_cash: v.counted_cash, difference, note: v.note, last_payment_id: Number(last?.id ?? 0), closed_by: user.id }).executeTakeFirstOrThrow();
        await audit('till.closed', { type: 'clinic', id: clinicId }, { day: v.day, expected: t.expected_cash, counted: v.counted_cash, difference });
        // «بستن صندوق» tasks of that day and before are done (decisions/0153).
        await closeTasksOn(db(), clinicId, 'till_closed', { day: v.day, by: user.id });
        return Number(r.insertId);
    } catch (e) {
        // Two people closing the same day at once: the unique key keeps one.
        if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw ValidationError.of('day', 'صندوق این روز قبلاً بسته شده است.');
        throw e;
    }
}

/** The last closings, newest first, for the page's history. */
export async function recentClosures(clinicId: number, limit = 14) {
    return db().selectFrom('till_closures').select(['day', 'expected_cash', 'counted_cash', 'difference', 'note']).where('clinic_id', '=', clinicId).orderBy('day', 'desc').limit(limit).execute();
}
