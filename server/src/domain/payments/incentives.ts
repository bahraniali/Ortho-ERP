/**
 * Penalties and rewards (phase 4.8, decisions/0080): the clinic's rules for a missed visit, a late
 * cancellation, an overdue installment, and a reward for paying every installment on time.
 *
 * Rules (owner's decision 2026-10-27): a rule is an event, its condition (one number) and an effect
 * (a penalty, or a reward given as a discount, in rials); rules are versioned and a contract prints
 * the versions it cites, so a rule applies to a patient only from the contract they signed, at the
 * version they signed, and only to what happened after they signed; in alpha the system only
 * suggests, and nothing reaches the ledger until finance approves; each event is suggested once.
 * Never: write to the ledger without a person's approval, or apply a rule the patient did not sign.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, jalaliLabel, localDate, zonedInstant } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { CLUB_RULE_ID, refundClubReward } from '../club/club.js';
import { postIncentive } from './ledger.js';
import { MAX_AMOUNT_RIALS } from './money.js';

/** The events a rule can name, with the number its condition takes (none, hours or days). */
export const INCENTIVE_EVENTS = {
    no_show: { label: 'غیبت بدون اطلاع در نوبت', kind: 'penalty', param: null },
    late_cancel: { label: 'لغو دیرهنگام نوبت', kind: 'penalty', param: { label: 'کمتر از چند ساعت مانده به نوبت', default: 24, max: 168 } },
    installment_overdue: { label: 'قسط پرداخت‌نشده پس از سررسید', kind: 'penalty', param: { label: 'چند روز پس از سررسید', default: 15, max: 90 } },
    plan_on_time: { label: 'پرداخت همهٔ اقساط در سررسید', kind: 'reward', param: null },
} as const;
export type IncentiveEvent = keyof typeof INCENTIVE_EVENTS;
const EVENT_KEYS = Object.keys(INCENTIVE_EVENTS) as IncentiveEvent[];

/** How far back the worker looks: older events are not suggested again after a restart. */
const WINDOW_DAYS = 60;

/** A rule version as a contract prints and keeps it. */
export interface CitedRule { rule_id: number; event: IncentiveEvent; version: number; kind: string; amount: number; param: number; sentence: string }

const fa = (n: number) => n.toLocaleString('fa-IR');

/** The rule in the words the contract prints. */
function sentenceOf(r: { event: IncentiveEvent; kind: string; amount: number; param: number }): string {
    const effect = r.kind === 'penalty' ? `جریمهٔ ${fa(r.amount)} ریال` : `پاداش ${fa(r.amount)} ریال (تخفیف)`;
    const when =
        r.event === 'late_cancel' ? `لغو نوبت کمتر از ${fa(r.param)} ساعت مانده به آن`
        : r.event === 'installment_overdue' ? `قسطی که ${fa(r.param)} روز پس از سررسید پرداخت نشده باشد`
        : INCENTIVE_EVENTS[r.event].label;
    return `${when}: ${effect}. سامانه پیشنهاد می‌کند و پس از تأیید واحد مالی در حساب ثبت می‌شود.`;
}

/** The latest version of each event's rule, for the settings page (null where the clinic has none). */
export async function clinicRules(clinicId: number) {
    const rows = await db().selectFrom('incentive_rules').selectAll().where('clinic_id', '=', clinicId).orderBy('version', 'desc').execute();
    return EVENT_KEYS.map((event) => {
        const r = rows.find((x) => x.event === event);
        const meta = INCENTIVE_EVENTS[event];
        return { event, label: meta.label, kind: meta.kind, param_label: meta.param?.label ?? null, rule: r ? { id: r.id, version: r.version, amount: r.amount, param: r.param, active: !!r.active } : null };
    });
}

/** The active rules a new contract prints. */
export async function citableRules(clinicId: number): Promise<CitedRule[]> {
    return (await clinicRules(clinicId)).filter((r) => r.rule?.active).map((r) => {
        const rule = { event: r.event, kind: r.kind, amount: r.rule!.amount, param: r.rule!.param };
        return { rule_id: r.rule!.id, version: r.rule!.version, ...rule, sentence: sentenceOf(rule) };
    });
}

const ruleSchema = z.object({
    event: z.enum(EVENT_KEYS as [IncentiveEvent, ...IncentiveEvent[]]),
    amount: z.coerce.number().int().min(1000, 'مبلغ معتبر نیست.').max(MAX_AMOUNT_RIALS),
    param: z.coerce.number().int().min(0).default(0),
    active: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
});

/**
 * Save a new version of one event's rule (contracts already signed keep theirs). Result: the
 * version. Errors: 422 a bad amount or number. Side effect: audit `incentive_rule.saved`.
 */
export async function saveRule(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(ruleSchema, input);
    const meta = INCENTIVE_EVENTS[v.event];
    const param = meta.param ? v.param : 0;
    if (meta.param && (param < 1 || param > meta.param.max)) throw ValidationError.of('param', `عددی از ۱ تا ${fa(meta.param.max)} بنویسید.`);
    const last = await db().selectFrom('incentive_rules').select(['version', 'amount', 'param', 'active']).where('clinic_id', '=', clinicId).where('event', '=', v.event).orderBy('version', 'desc').executeTakeFirst();
    if (last && last.amount === v.amount && last.param === param && !!last.active === v.active) return last.version;
    const version = (last?.version ?? 0) + 1;
    await db().insertInto('incentive_rules').values({ clinic_id: clinicId, event: v.event, version, kind: meta.kind, amount: v.amount, param, active: v.active ? 1 : 0, created_by: user.id }).execute();
    await audit('incentive_rule.saved', { type: 'clinic', id: clinicId }, { event: v.event, version, amount: v.amount, param, active: v.active });
    return version;
}

/** Keep the rule versions a signed contract printed (signatures.ts, after the contract is stored). */
export async function recordCitations(clinicId: number, patientId: number, documentId: number, cited: CitedRule[] | undefined): Promise<void> {
    if (!cited?.length) return;
    await db().insertInto('incentive_citations').ignore().values(cited.map((c) => ({ clinic_id: clinicId, patient_id: patientId, document_id: documentId, rule_id: c.rule_id }))).execute();
}

/** Something that happened that a rule may name. */
interface Occurrence { clinic_id: number; patient_id: number; event: IncentiveEvent; subject: string; at: Date; detail: string }

/** No-shows and patients' cancellations in the window, with when they happened. */
async function visitOccurrences(since: Date): Promise<Array<Occurrence & { starts_at: Date }>> {
    const rows = await db()
        .selectFrom('appointment_events as e')
        .innerJoin('appointments as a', 'a.id', 'e.appointment_id')
        .select(['a.id', 'a.clinic_id', 'a.patient_id', 'a.day', 'a.starts_at', 'e.to_status', 'e.created_at'])
        .where('e.to_status', 'in', ['no_show', 'cancelled_by_patient'])
        .where('e.created_at', '>=', since)
        .execute();
    return rows.map((r) => ({
        clinic_id: r.clinic_id,
        patient_id: r.patient_id,
        event: r.to_status === 'no_show' ? ('no_show' as const) : ('late_cancel' as const),
        subject: `${r.to_status === 'no_show' ? 'no_show' : 'late_cancel'}:appointment:${r.id}`,
        at: r.created_at,
        starts_at: r.starts_at,
        detail: `نوبت ${jalaliLabel(r.day)}`,
    }));
}

/** Installments of active plans still unpaid, with their due day. */
async function overdueOccurrences(today: string): Promise<Array<Occurrence & { due_on: string }>> {
    const rows = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .leftJoin(
            (eb) => eb.selectFrom('payments').select(['installment_id', (x) => x.fn.sum<number>('amount').as('paid')]).where('status', '=', 'paid').where('installment_id', 'is not', null).groupBy('installment_id').as('pay'),
            (j) => j.onRef('pay.installment_id', '=', 'i.id'),
        )
        .select(['i.id', 'i.seq', 'i.due_on', 'i.amount', 'pay.paid', 'p.clinic_id', 'p.patient_id', 'p.title'])
        .where('p.status', '=', 'active')
        .where('i.due_on', '<', today)
        .where('i.due_on', '>=', addDays(today, -WINDOW_DAYS - 90))
        .execute();
    return rows
        .filter((r) => r.amount - Number(r.paid ?? 0) > 0)
        .map((r) => ({ clinic_id: r.clinic_id, patient_id: r.patient_id, event: 'installment_overdue' as const, subject: `installment_overdue:installment:${r.id}`, at: zonedInstant(r.due_on, 0), due_on: r.due_on, detail: `قسط ${fa(r.seq)} «${r.title}»، سررسید ${jalaliLabel(r.due_on)}` }));
}

/** Plans completed in the window whose every installment was paid in full by the end of its day. */
async function onTimeOccurrences(since: Date): Promise<Occurrence[]> {
    const plans = await db().selectFrom('payment_plans').select(['id', 'clinic_id', 'patient_id', 'title', 'updated_at']).where('status', '=', 'completed').where('updated_at', '>=', since).execute();
    if (!plans.length) return [];
    const installments = await db().selectFrom('plan_installments').select(['id', 'plan_id', 'due_on', 'amount']).where('plan_id', 'in', plans.map((p) => p.id)).execute();
    const paid = await db().selectFrom('payments').select(['installment_id', 'amount', 'paid_at']).where('status', '=', 'paid').where('installment_id', 'in', installments.map((i) => i.id)).execute();
    const onTime = (i: (typeof installments)[number]) => paid.filter((p) => p.installment_id === i.id && p.paid_at && p.paid_at < zonedInstant(addDays(i.due_on, 1), 0)).reduce((n, p) => n + p.amount, 0) >= i.amount;
    return plans
        .filter((p) => installments.filter((i) => i.plan_id === p.id).every(onTime))
        .map((p) => ({ clinic_id: p.clinic_id, patient_id: p.patient_id, event: 'plan_on_time' as const, subject: `plan_on_time:plan:${p.id}`, at: p.updated_at ?? new Date(), detail: `برنامهٔ اقساط «${p.title}»` }));
}

/**
 * The worker's step: find what happened in the last WINDOW_DAYS and suggest each cited rule once.
 * A patient's rule is the newest one they signed for that event before it happened. Result: how
 * many suggestions were made. Safe to repeat.
 */
export async function runIncentives(now = new Date()): Promise<number> {
    const today = localDate(now);
    const since = zonedInstant(addDays(today, -WINDOW_DAYS), 0);
    const visits = await visitOccurrences(since);
    const overdue = await overdueOccurrences(today);
    const happened: Occurrence[] = [...visits, ...overdue, ...(await onTimeOccurrences(since))];
    if (!happened.length) return 0;
    const cited = await db()
        .selectFrom('incentive_citations as c')
        .innerJoin('incentive_rules as r', 'r.id', 'c.rule_id')
        .select(['c.patient_id', 'c.clinic_id', 'c.created_at', 'r.id', 'r.event', 'r.kind', 'r.amount', 'r.param'])
        .where('c.patient_id', 'in', [...new Set(happened.map((h) => h.patient_id))])
        .orderBy('c.created_at', 'desc')
        .orderBy('c.id', 'desc')
        .execute();
    let made = 0;
    for (const h of happened) {
        const rule = cited.find((c) => c.clinic_id === h.clinic_id && c.patient_id === h.patient_id && c.event === h.event && c.created_at <= h.at);
        if (!rule || !applies(h, rule.param, now)) continue;
        const r = await db().insertInto('incentive_suggestions').ignore().values({ clinic_id: h.clinic_id, patient_id: h.patient_id, rule_id: rule.id, subject: h.subject, kind: rule.kind, amount: rule.amount, detail: h.detail }).executeTakeFirst();
        made += Number(r.numInsertedOrUpdatedRows ?? 0);
    }
    return made;
}

/** The condition's number: a cancellation counts only close to the visit; an installment only after its days. */
function applies(h: Occurrence & { starts_at?: Date; due_on?: string }, param: number, now: Date): boolean {
    if (h.event === 'late_cancel') return !!h.starts_at && h.starts_at.getTime() - h.at.getTime() < param * 3600_000;
    if (h.event === 'installment_overdue') return !!h.due_on && h.due_on < addDays(localDate(now), -param);
    return true;
}

/** The rule's words beside a suggestion; rule_id 0 is a reward a patient spent club points on (decisions/0335). */
function ruleLabel(r: { rule_id: number; event: string | null; version: number | null }): string {
    if (r.rule_id === CLUB_RULE_ID || r.event === null) return 'جایزهٔ باشگاه بیماران';
    return `${INCENTIVE_EVENTS[r.event as IncentiveEvent]?.label ?? r.event} (نسخهٔ ${fa(r.version ?? 1)})`;
}

/** Suggestions waiting for finance, oldest first; the club's rewards among them. */
export async function pendingIncentives(clinicId: number) {
    const rows = await db()
        .selectFrom('incentive_suggestions as s')
        .innerJoin('patients as p', 'p.id', 's.patient_id')
        .leftJoin('incentive_rules as r', 'r.id', 's.rule_id')
        .select(['s.id', 's.kind', 's.amount', 's.detail', 's.created_at', 's.rule_id', 'r.event', 'r.version', 'p.id as patient_id', 'p.first_name', 'p.last_name'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.status', '=', 'suggested')
        .orderBy('s.id')
        .limit(200)
        .execute();
    return rows.map((r) => ({ id: r.id, kind: r.kind, amount: r.amount, detail: r.detail, created_at: r.created_at, rule: ruleLabel(r), patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}` } }));
}

const decideSchema = z.object({
    approve: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
    note: z.string().trim().max(300).nullish().transform((v) => v || null),
});

/**
 * Finance approves or dismisses one suggestion. Approve: a penalty or discount row in the ledger
 * (ref `incentive:<id>`). Dismiss: needs a note. Errors: 404 another clinic's; 422 already decided
 * or a dismissal without a note. Side effects: the ledger row; a dismissed club reward gives its points back; audit `incentive.approved` /
 * `incentive.dismissed`.
 */
export async function decideIncentive(user: AuthUser, suggestionId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const found = await db().selectFrom('incentive_suggestions').select('id').where('id', '=', suggestionId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!found) throw new HttpError(404);
    const v = parse(decideSchema, input);
    if (!v.approve && !v.note) throw ValidationError.of('note', 'دلیل رد را بنویسید.');
    await transaction(async (tx) => {
        const s = await tx.selectFrom('incentive_suggestions').selectAll().where('id', '=', suggestionId).forUpdate().executeTakeFirstOrThrow();
        if (s.status !== 'suggested') throw ValidationError.of('note', 'دربارهٔ این پیشنهاد قبلاً تصمیم گرفته شده است.');
        const ledgerId = v.approve ? await approve(tx, s, user.id, v.note) : null;
        if (!v.approve && s.rule_id === CLUB_RULE_ID) await refundClubReward(tx, s);
        await tx.updateTable('incentive_suggestions').set({ status: v.approve ? 'approved' : 'dismissed', ledger_id: ledgerId, decided_by: user.id, decided_at: new Date(), note: v.note }).where('id', '=', s.id).execute();
        await audit(v.approve ? 'incentive.approved' : 'incentive.dismissed', { type: 'patient', id: s.patient_id }, { suggestion: s.id, kind: s.kind, amount: s.amount }, tx);
    });
}

async function approve(tx: Tx, s: { id: number; clinic_id: number; patient_id: number; kind: string; amount: number; detail: string }, userId: number, note: string | null): Promise<number | null> {
    const label = s.kind === 'penalty' ? 'جریمه' : 'پاداش';
    return postIncentive(tx, { clinic_id: s.clinic_id, patient_id: s.patient_id, kind: s.kind === 'penalty' ? 'penalty' : 'discount', amount: s.amount, ref: `incentive:${s.id}`, note: `${label}: ${s.detail}${note ? `، ${note}` : ''}`, created_by: userId });
}
