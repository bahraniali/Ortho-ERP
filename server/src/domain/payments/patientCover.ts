/**
 * A patient's insurance applied to one treatment (decisions/0213, owner's ask 2026-11-02; owner's choice
 * 2026-11-02 10:49Z: an insurer's shortfall always goes to the patient's account): whether the patient's
 * policy covers it today, how its price splits, the split frozen on the treatment when it starts, and the
 * clause the patient signs in the treatment's contract.
 *
 * Rules it guarantees:
 * - a patient may hold several policies (decisions/0225); one covers a treatment, the one «درمان جدید» picks;
 * - a policy applies only while it is valid (no end date, or not past it), its insurer is active and today is
 *   within the insurer's contract dates (when set), and the insurer's coverage of the treatment pays
 *   something; otherwise the patient pays the whole price, as before;
 * - insurance pays per unit (decisions/0304, owner's decision 2026-11-10): a level's tariff and a rial ceiling are
 *   per tooth (or arch) of a per-unit treatment, and the coverage row's yearly limit («N بار در سال») counts units,
 *   those the patient already used this insurance year and those of earlier rows of the same plan; the units beyond
 *   it are the patient's («خارج از سقف امسال»);
 * - when nothing pays, the reason is said in words (no policy, not valid, not covered, «بدون بیمه» tariff, limit);
 * - the split is frozen on `patient_treatments.insurance` when the treatment starts, so a later change of the
 *   contract or the policy never changes a treatment already agreed;
 * - whenever an insurer pays part of a treatment, its contract carries a clause that names each part in
 *   rials and says in plain words that whatever the insurer does not pay goes to the patient's account;
 *   the patient's charges wait for that contract's signature (decisions/0171).
 * Never: read another clinic's policies, insurers or treatments; never charge or claim here (phase 4.3).
 */
import type { Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { fromJalali, localDate, toJalali } from '../../lib/time.js';
import { coverageForService, splitPrice, type CoverageTerms, type PriceSplit } from './coverage.js';
import { levelTariff, splitByTariff, type TariffTerms } from './levelTariffs.js';

/**
 * The insurer's part of one treatment, as frozen when it starts and as an offer shows it: by the insurer's
 * tariff for the treatment's price level (`tariff`, decisions/0223) or else by its percent coverage (`terms`).
 * Covers frozen before 0223 have `terms` and no `tariff`; covers frozen before 0304 have no `units` (one unit).
 * `units` (decisions/0304): how many units the price counts, how many of them the insurer pays (the rest are «خارج
 * از سقف امسال») and the yearly limit that decided it; `needs_approval`: the insurer approves before treatment.
 */
export interface TreatmentCover {
    insurer_id: number;
    insurer: string;
    terms: CoverageTerms | null;
    tariff?: (TariffTerms & { level: string; tariff: number; over: number }) | null;
    split: PriceSplit;
    price: number;
    priced_on: string;
    units?: CoverUnitsUsed;
    needs_approval?: boolean;
}

/** The units of a cover: counted, paid by the insurer, and the yearly limit that decided it (null: none). */
export interface CoverUnitsUsed { quantity: number; covered: number; limit: number | null }

/**
 * The units a price counts (decisions/0304) and, for a plan, the units of the same treatment its earlier rows already
 * take from each insurer's yearly limit (by insurer id), so the limit is spread over the rows in order.
 */
export interface CoverUnits { quantity: number; earlier?: Map<number, number> }

/** Why a policy pays nothing for a treatment. */
type NoCoverReason = 'policy_invalid' | 'not_covered' | 'tariff_without' | 'yearly_limit';
type NoCover = { reason: NoCoverReason; insurer: string; limit?: number | null };

/** One policy's answer: its cover, or why it has none. */
type Assessed = { cover: TreatmentCover } | NoCover;

const dayOf = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/**
 * The first day of the insurance year a yearly limit counts in: the Persian calendar year (1 Farvardin), as Iranian
 * supplementary insurers count «N بار در سال» (decided by the development team under the owner's go 2026-11-10; to review).
 */
export function insuranceYearStart(today: string): string {
    return fromJalali(toJalali(today).jy, 1, 1);
}

/**
 * How each of the patient's policies covers `price` of a treatment of `serviceId` at price level `level` (null: the
 * treatment without levels) for `units.quantity` units today, policy by policy, leaving out those that do not (policy
 * expired, insurer off or out of contract, nothing covered, the level's tariff says «بدون بیمه» and the price is above
 * it, or its yearly limit is used up). The level's tariff wins over the insurer's percent coverage (decisions/0223).
 * No side effects.
 */
export async function patientCovers(conn: Conn, clinicId: number, patientId: number, serviceId: number, price: number, level: string | null, units: CoverUnits = { quantity: 1 }): Promise<TreatmentCover[]> {
    const assessed = await assessPolicies(conn, { clinicId, patientId, serviceId }, { price, level }, units);
    return assessed.flatMap((a) => ('cover' in a ? [a.cover] : []));
}

/** Every policy of the patient, assessed for the treatment, oldest first. No side effects. */
async function assessPolicies(conn: Conn, t: { clinicId: number; patientId: number; serviceId: number }, p: { price: number; level: string | null }, units: CoverUnits): Promise<Assessed[]> {
    const today = localDate();
    const policies = await conn
        .selectFrom('patient_insurance as pi')
        .innerJoin('insurers as i', 'i.id', 'pi.insurer_id')
        .select(['i.id', 'i.name', 'i.is_active', 'i.contract_from', 'i.contract_until', 'pi.valid_until'])
        .where('pi.patient_id', '=', t.patientId)
        .where('pi.clinic_id', '=', t.clinicId)
        .orderBy('pi.id')
        .execute();
    const out: Assessed[] = [];
    for (const policy of policies) {
        if (!policyApplies(policy, today)) out.push({ reason: 'policy_invalid', insurer: policy.name });
        else out.push(await insurerCover(conn, t, { id: policy.id, name: policy.name }, { ...p, today }, units));
    }
    return out;
}

/** A policy applies today: its insurer is active, the policy not past its date, today within the insurer's contract. Pure. */
export function policyApplies(p: { is_active: number | boolean; valid_until: unknown; contract_from: unknown; contract_until: unknown }, today: string): boolean {
    const [validUntil, from, until] = [dayOf(p.valid_until), dayOf(p.contract_from), dayOf(p.contract_until)];
    return !!p.is_active && !(validUntil && validUntil < today) && !(from && from > today) && !(until && until < today);
}

/**
 * One insurer's cover of the price, by the level's tariff or else its percent coverage, applied per unit (decisions/
 * 0304): a tariff and a rial ceiling are per unit, and only the units its yearly limit still allows are covered (the
 * rest the patient pays in full). The coverage row's yearly limit and approval apply to the tariff too, since they are
 * the insurer's rules for the treatment, not for one way of pricing it.
 */
async function insurerCover(conn: Conn, t: { clinicId: number; patientId: number; serviceId: number }, insurer: { id: number; name: string }, p: { price: number; level: string | null; today: string }, units: CoverUnits): Promise<Assessed> {
    const price = Math.max(0, Math.floor(p.price));
    const rule = (await coverageForService(t.clinicId, t.serviceId, conn)).get(insurer.id)?.terms ?? null;
    const tariff = await levelTariff(conn, t.clinicId, insurer.id, t.serviceId, p.level);
    if (!tariff && !rule?.covered) return { reason: 'not_covered', insurer: insurer.name };
    const quantity = Math.max(1, Math.floor(units.quantity) || 1);
    const limit = rule?.yearly_limit ?? null;
    const left = limit === null ? quantity : Math.max(0, limit - (await unitsUsedThisYear(conn, t, insurer.id, p.today)) - (units.earlier?.get(insurer.id) ?? 0));
    const covered = Math.min(quantity, left);
    if (covered === 0) return { reason: 'yearly_limit', insurer: insurer.name, limit };
    // The covered units' part of the price; the units beyond the limit are the patient's, in the free remainder.
    const coveredPrice = covered === quantity ? price : Math.floor((price * covered) / quantity);
    const outside = price - coveredPrice;
    const base = { insurer_id: insurer.id, insurer: insurer.name, price, priced_on: p.today, units: { quantity, covered, limit }, ...(rule?.needs_approval ? { needs_approval: true } : {}) };
    if (tariff) {
        const { insurer_pays, patient_share, over_tariff } = tariff;
        const { tariff: total, over, ...split } = splitByTariff(coveredPrice, { insurer_pays: insurer_pays * covered, patient_share: patient_share * covered, over_tariff });
        if (split.insurer <= 0) return { reason: 'not_covered', insurer: insurer.name };
        if (over > 0 && over_tariff === 'without') return { reason: 'tariff_without', insurer: insurer.name };
        return { cover: { ...base, terms: null, tariff: { insurer_pays, patient_share, over_tariff, level: tariff.level_key, tariff: total, over }, split: { ...split, remainder: split.remainder + outside } } };
    }
    const terms = rule!;
    const split = splitPrice(coveredPrice, { ...terms, ceiling_rials: terms.ceiling_rials === null ? null : terms.ceiling_rials * covered });
    if (split.insurer <= 0 && split.waived <= 0) return { reason: 'not_covered', insurer: insurer.name };
    return { cover: { ...base, terms, split: { ...split, remainder: split.remainder + outside } } };
}

/**
 * Units of this treatment the insurer already pays for the patient this insurance year: each treatment of the same
 * service started this year with this insurer's cover (its covered units; one for a cover frozen before 0304),
 * whatever its status now, since its claim was opened. No side effects.
 */
export async function unitsUsedThisYear(conn: Conn, t: { clinicId: number; patientId: number; serviceId: number }, insurerId: number, today: string): Promise<number> {
    const rows = await conn
        .selectFrom('patient_treatments')
        .select('insurance')
        .where('clinic_id', '=', t.clinicId)
        .where('patient_id', '=', t.patientId)
        .where('service_id', '=', t.serviceId)
        .where('insurance', 'is not', null)
        .where('started_at', '>=', new Date(`${insuranceYearStart(today)}T00:00:00Z`))
        .execute();
    return rows.reduce((n, r) => {
        const c = readJson<TreatmentCover | null>(r.insurance, null);
        return c?.insurer_id === insurerId && c.split.insurer > 0 ? n + (c.units?.covered ?? 1) : n;
    }, 0);
}

/**
 * The cover a treatment gets: the named insurer's (null when that policy does not cover it), else, with
 * several policies, the one that pays the most (decided by the development team under the owner's go
 * 2026-11-03; to review). Null when nothing covers it. No side effects.
 */
export async function patientCover(conn: Conn, clinicId: number, patientId: number, serviceId: number, price: number, level: string | null, insurerId?: number | null, units: CoverUnits = { quantity: 1 }): Promise<TreatmentCover | null> {
    return (await coverOutcome(conn, clinicId, patientId, serviceId, price, level, insurerId, units)).cover;
}

/** A treatment's cover and, in words, why it pays nothing or what limits it (null when nothing to say). */
export interface CoverOutcome { cover: TreatmentCover | null; reason: string | null }

/**
 * As patientCover, with the reason in words (decisions/0304: the plan says it beside every zero insurer share): no
 * policy on the record, none valid, the insurer does not cover it, the price is above a «بدون بیمه» tariff, or the
 * yearly limit is used up. With a cover, what limits it (units beyond the yearly limit, approval needed), else null.
 * No side effects.
 */
export async function coverOutcome(conn: Conn, clinicId: number, patientId: number, serviceId: number, price: number, level: string | null, insurerId?: number | null, units: CoverUnits = { quantity: 1 }): Promise<CoverOutcome> {
    const assessed = await assessPolicies(conn, { clinicId, patientId, serviceId }, { price, level }, units);
    const covers = assessed.flatMap((a) => ('cover' in a ? [a.cover] : []));
    const cover = insurerId ? (covers.find((c) => c.insurer_id === insurerId) ?? null) : covers.reduce<TreatmentCover | null>((best, c) => (!best || c.split.insurer > best.split.insurer ? c : best), null);
    if (cover) return { cover, reason: coverNote(cover) };
    const misses = assessed.filter((a): a is NoCover => 'reason' in a);
    return { cover: null, reason: misses.length ? reasonWords(mostTelling(misses)) : NO_POLICY };
}

const NO_POLICY = 'بیمه‌ای در پرونده ثبت نشده است.';

/** The most telling reason among the policies: a used-up limit or a tariff before «does not cover», before «not valid». */
function mostTelling(misses: NoCover[]): NoCover {
    const order: NoCoverReason[] = ['yearly_limit', 'tariff_without', 'not_covered', 'policy_invalid'];
    return [...misses].sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason))[0];
}

/** A reason in plain Persian. Pure. */
function reasonWords(m: NoCover): string {
    if (m.reason === 'yearly_limit') return `سقف سالانهٔ ${m.insurer} برای این درمان پر شده است${m.limit ? ` (${m.limit.toLocaleString('fa-IR')} بار در سال)` : ''}؛ خارج از سقف امسال.`;
    if (m.reason === 'tariff_without') return `قیمت از تعرفهٔ ${m.insurer} بیشتر است و این درمان بدون بیمه ارائه می‌شود.`;
    if (m.reason === 'not_covered') return `${m.insurer} این درمان را پوشش نمی‌دهد.`;
    return `بیمهٔ ${m.insurer} معتبر نیست (تاریخ اعتبار یا قرارداد بیمه گذشته است).`;
}

/** What limits a cover that pays: units beyond the yearly limit and the insurer's approval before treatment. Pure. */
export function coverNote(c: TreatmentCover): string | null {
    const outside = c.units ? c.units.quantity - c.units.covered : 0;
    const notes = [
        outside > 0 ? `${outside.toLocaleString('fa-IR')} واحد خارج از سقف امسال (${(c.units!.limit ?? 0).toLocaleString('fa-IR')} بار در سال)` : null,
        c.needs_approval ? 'نیاز به تأیید بیمه پیش از درمان' : null,
    ].filter(Boolean);
    return notes.length ? `${notes.join('؛ ')}.` : null;
}

/** Freeze a treatment's cover when it starts (in startTreatment's transaction). Nothing is written when it has none. */
export async function freezeCover(tx: Conn, clinicId: number, treatmentId: number, cover: TreatmentCover | null): Promise<void> {
    if (cover) await tx.updateTable('patient_treatments').set({ insurance: toJson(cover) }).where('id', '=', treatmentId).where('clinic_id', '=', clinicId).execute();
}

/** The cover frozen on a treatment, or null. No side effects. */
export async function frozenCover(conn: Conn, clinicId: number, treatmentId: number): Promise<TreatmentCover | null> {
    const t = await conn.selectFrom('patient_treatments').select('insurance').where('id', '=', treatmentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    return readJson<TreatmentCover | null>(t?.insurance ?? null, null);
}

const rials = (n: number) => `${n.toLocaleString('fa-IR')} ریال`;

/**
 * The contract's insurance clause for a frozen cover: each part in rials and the shortfall rule in plain
 * words (owner's choice 2026-11-02: always the patient's account). Pure.
 */
export function coverClause(c: TreatmentCover): string {
    const own = c.split.franchise + c.split.remainder;
    const parts = [c.split.franchise ? `فرانشیز ${rials(c.split.franchise)}` : null, c.split.remainder ? `مابقی آزاد ${rials(c.split.remainder)}` : null].filter(Boolean).join(' و ');
    return [
        `از ${rials(c.price)} هزینهٔ این درمان، ${c.insurer} طبق قرارداد خود با مطب تا ${rials(c.split.insurer)} را می‌پردازد.`,
        own ? `سهم اینجانب ${rials(own)} است${parts ? ` (${parts})` : ''} و پرداخت آن را می‌پذیرم.` : 'از این هزینه سهمی بر عهدهٔ اینجانب نیست.',
        c.split.waived ? `${rials(c.split.waived)} بیش از تعرفهٔ بیمه را مطب تخفیف می‌دهد.` : null,
        c.units && c.units.covered < c.units.quantity ? `${(c.units.quantity - c.units.covered).toLocaleString('fa-IR')} واحد از ${c.units.quantity.toLocaleString('fa-IR')} واحد این درمان خارج از سقف سالانهٔ ${c.insurer} است و هزینهٔ کامل آن بر عهدهٔ اینجانب است.` : null,
        c.tariff?.over ? `تعرفهٔ ${c.insurer} برای این درمان ${rials(c.tariff.tariff)} است و ${rials(c.tariff.over)} مابه‌التفاوت تعرفهٔ مطب با آن، با رضایت اینجانب، بر عهدهٔ اینجانب است.` : null,
        `اگر ${c.insurer} سهم خود را کمتر از این مبلغ بپردازد یا نپردازد، کسری آن به حساب اینجانب منظور می‌شود و پرداختش را تعهد می‌کنم.`,
    ]
        .filter(Boolean)
        .join(' ');
}
