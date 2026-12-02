/**
 * Documents the system writes (phase 3.9, decisions/0072): a template filled with the record's data,
 * kept as a locked page in the patient's documents. It is the base the contracts (phase 4) and the
 * letters and referrals (phase 6) are built on.
 *
 * Rules:
 * - a person asks for it, sees the preview and confirms; nothing is written into a record by itself
 *   (the phase's gate, owner's decision 2026-10-27);
 * - once issued it never changes: the page is stored sealed with its fingerprint, the data it was
 *   written from is kept sealed beside it, and the template's version is recorded. A later issue
 *   (after the record changed) is a new document that names the one it replaces; both stay;
 * - every value is escaped and the page carries no script, so a name typed into the record cannot
 *   become code; it is served in a sandbox (http/controllers/portal.ts sendFile);
 * - a template reads only this clinic's records of this patient; a payment receipt also needs
 *   `payments.record`, since it shows amounts;
 * - a contract, a consent and a contract's addendum are issued only with the patient's (or
 *   guardian's) SMS code on them (signatures.ts, decisions/0076); their terms are the treatment's own
 *   clauses when its service lists them (contractClauses.ts, decisions/0187), else the clinic's own
 *   wording (documentTexts.ts), copied into the document's data; a contract prints its frozen price
 *   and installments.
 * Never: change or delete an issued document; issue one from another clinic's or patient's record.
 */
import { createHash } from 'node:crypto';
import { db, transaction } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { jalaliLabel, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { storeGenerated } from '../files/files.js';
import { currentLetterhead, DEFAULT_LAYOUT, printFrame, type Letterhead, type PrintFrame } from '../clinic/appearance.js';
import { esc, frameCss, frameFooter, frameHeader } from '../clinic/printPage.js';
import type { AuthUser } from '../identity/users.js';
import { METHOD_LABELS } from '../payments/payments.js';
import { citableRules, type CitedRule } from '../payments/incentives.js';
import { currentTerms, type TextCode } from './documentTexts.js';
import { insuranceOf, invoiceFigures } from '../payments/insurance.js';
import { coverClause, frozenCover, type TreatmentCover } from '../payments/patientCover.js';
import { openPatient } from './patients.js';
import { fieldLabel, treatmentTerms, type ContractTerms } from './contractClauses.js';
import { readJson } from '../../db/json.js';
import { formAnswers } from '../services/definition.js';
import { levelFor } from '../services/pricing.js';
import { effectiveLayer, sourceLabel } from '../services/contractLayers.js';
import { readDefinition } from '../services/store.js';
import { pricedTreatment, type PricedTreatment } from '../services/treatmentPrice.js';
import { pricedAt, quantityLabel } from '../services/unitPrice.js';
import { afterConditionChange } from '../services/conditionTasks.js';
import { planSiblings } from '../treatments/planRows.js';
import { planTable, possibleCompanions, type PlanTable, type PlanTableRow, type PossibleCompanion } from '../treatments/planDocument.js';

/**
 * Where a template takes its data from: a treatment, a payment, or an earlier document (an addendum's contract); or a
 * file's priced proposal («ارائهٔ طرح», decisions/0306), written by treatments/proposals.ts and never from this list.
 */
type Source = 'treatment' | 'payment' | 'document' | 'proposal';

/** What a template writes: a title, rows of label and value, an optional note and numbered terms. */
interface Content {
    title: string;
    rows: Array<[string, string]>;
    note?: string;
    terms?: string[];
    /** The penalty and reward rule versions a contract cites (decisions/0080); kept with the signed page. */
    incentives?: CitedRule[];
    /** The clause versions the page printed (decisions/0187). */
    clauses?: Array<{ code: string; version: number }>;
    /** Which layer the terms came from (decisions/0230): «همین درمان»، «دستهٔ «ترمیمی»» or «متن کلی مطب». */
    layer?: string;
}

/** What a template may need besides its record: the clinic's wording of its terms, or the text a person wrote (an addendum). */
interface Extra {
    terms: string[];
    text: string | null;
    incentives: CitedRule[];
    /** The patient's policy and the treatment's figures, for an insurance invoice (decisions/0117). */
    insurance: InsuranceExtra | null;
    /** The clauses of the layer that prints (decisions/0187, 0230), filled; null for the clinic's wording. */
    clauses: ContractTerms | null;
    /** The name of that layer, kept on the page (decisions/0230); absent for documents without layers. */
    layer?: string;
    /** What the contract prints about the price: the frozen lines, the discount and each installment. */
    price: PriceExtra | null;
    /** The treatment plan it was started with (decisions/0298): every row, for its plan and its one contract; null alone. */
    plan: PlanTable | null;
    /** Companions the doctor may still start (decisions/0319), printed «احتمالی» outside every total. */
    possible: PossibleCompanion[];
}

/** The contract's price table (decisions/0187). */
interface PriceExtra {
    level: string | null;
    lines: Array<{ label: string; amount: number }>;
    discount: number;
    schedule: Array<{ due_on: string; amount: number }>;
    /** The insurer's part frozen at start (decisions/0213); null when no insurer covers it. */
    cover: TreatmentCover | null;
}

/** What an insurance invoice prints besides the treatment. */
interface InsuranceExtra {
    insurer: string;
    policy_no: string | null;
    valid_until: string | null;
    national_code: string | null;
    figures: { billed: number; paid: number; insurer: number; patient: number };
}

/** One record a template can be written from, already read from this clinic's tables. */
interface TreatmentRow {
    id: number;
    service: string;
    clinician: string | null;
    status: string;
    started_at: Date;
    ended_at: Date | null;
    signed: number;
    plan_total: number;
    plan_count: number;
    /** The price level it started at, by its label (decisions/0132); null without levels. */
    level: string | null;
    /** The treatment form's answers in words (formAnswers), what a treatment plan prints. */
    details: Array<[string, string]>;
    /** The insurer's part frozen at start (decisions/0213); null without insurance. */
    cover: TreatmentCover | null;
}
interface PaymentRow { id: number; amount: number; method: string; status: string; paid_at: Date | null; ref_id: string | null; tracking_code: string | null }
interface ContractRow { id: number; title: string | null; taken_on: string | null }

interface Template<R> {
    version: number;
    kind: string;
    label: string;
    source: Source;
    /** Signed by the patient's SMS code; never issued without it (decisions/0076). */
    signed?: true;
    /** The clinic's wording the page carries (documentTexts.ts). */
    terms?: TextCode;
    /** A person writes the page's text (an addendum's change). */
    needsText?: true;
    /** Prints the clinic's active penalty and reward rules, which then apply to the patient (decisions/0080). */
    incentives?: true;
    /** Needs the patient's insurance policy and shows amounts (decisions/0117). */
    insurance?: true;
    /** Offered only when one of the patient's records accepts it (a consent most treatments never need). */
    onlyWhenAccepted?: true;
    /** Whether this record can be written up (a certificate needs a finished treatment). */
    accepts(row: R): boolean;
    content(row: R, extra: Extra): Content;
}

/** A treatment's status as patients' documents and finance pages name it. */
export const TREATMENT_STATUS: Record<string, string> = { active: 'در حال درمان', completed: 'پایان‌یافته', stopped: 'متوقف‌شده' };
/** A date in Persian digits: the page is read and printed without the app's font, which would draw them. */
const day = (d: Date | null) => (d ? jalaliLabel(localDate(d)).replace(/\d/g, (x) => '۰۱۲۳۴۵۶۷۸۹'[Number(x)]) : '—');
const fa = (n: number) => n.toLocaleString('fa-IR');
const rials = (n: number) => (n > 0 ? `${fa(n)} ریال` : '—');

/** The frozen price's lines and discount as the contract's rows. */
function priceRows(p: PriceExtra | null): Array<[string, string]> {
    if (!p?.lines.length) return [];
    return [...p.lines.map((l) => [l.label, rials(l.amount)] as [string, string]), ...(p.discount ? [['تخفیف', rials(p.discount)] as [string, string]] : [])];
}

/** Each installment as a row: «قسط ۲ · ۱۴۰۵/۰۹/۰۱». */
/** The insurer's and the patient's parts of a covered treatment, for the contract's table. */
function coverRows(c: TreatmentCover | null): Array<[string, string]> {
    if (!c) return [];
    return [[`سهم ${c.insurer}`, rials(c.split.insurer)], ['سهم بیمار', rials(c.split.franchise + c.split.remainder)], ...(c.split.waived ? [['تخفیف مطب (تعرفهٔ بیمه)', rials(c.split.waived)] as [string, string]] : [])];
}

/**
 * The consent's page: each figure in rials and, in plain words, that the patient chose to be treated with
 * insurance and pays the difference and any shortfall (owner's choice 2026-11-02 10:49Z). Pure.
 */
function insuranceConsent(t: TreatmentRow, c: TreatmentCover): Content {
    const tariff = c.tariff!;
    const own = c.split.franchise + c.split.remainder;
    return {
        title: `رضایت‌نامهٔ مابه‌التفاوت بیمه: ${t.service}`,
        rows: [
            ['بیمه', c.insurer],
            ['درمان', t.service],
            ...(t.level ? [['سطح درمان', t.level] as [string, string]] : []),
            ['پزشک', t.clinician ?? '—'],
            ['هزینهٔ درمان در مطب', rials(c.price)],
            ['تعرفهٔ بیمه', rials(tariff.tariff)],
            ['پرداختی بیمه', rials(c.split.insurer)],
            ['سهم بیمار طبق تعرفه', rials(c.split.franchise)],
            ['مابه‌التفاوت', rials(tariff.over)],
            ['جمع پرداختی بیمار', rials(own)],
        ],
        terms: [
            `اینجانب آگاه شدم که هزینهٔ این درمان در مطب ${rials(c.price)} و تعرفهٔ ${c.insurer} برای آن ${rials(tariff.tariff)} است.`,
            `${c.insurer} طبق تعرفهٔ خود تا ${rials(c.split.insurer)} را می‌پردازد و سهم بیمار طبق تعرفه ${rials(c.split.franchise)} است.`,
            `می‌دانستم که می‌توانم این خدمت را بدون استفاده از بیمه دریافت کنم و به انتخاب خود، انجام درمان با بیمه را پذیرفتم.`,
            `مابه‌التفاوت ${rials(tariff.over)}، که بیمه آن را نمی‌پردازد، بر عهدهٔ اینجانب است و با سهم بیمار، جمعاً ${rials(own)}، طبق برنامهٔ پرداخت درمان می‌پردازم.`,
            `اگر ${c.insurer} سهم خود را کمتر از این مبلغ بپردازد یا نپردازد، کسری آن به حساب اینجانب منظور می‌شود و پرداختش را تعهد می‌کنم.`,
        ],
    };
}

/** «۱. درمان ریشه (۱۴) · دکتر الف»: a plan row as the plan and contract name it. Pure. */
function planRowLabel(r: PlanTableRow, n: number): string {
    return `${fa(n + 1)}. ${r.service}${r.teeth.length ? ` (دندان ${r.teeth.map((t) => fa(t)).join('، ')})` : ''}${r.clinician ? ` · ${r.clinician}` : ''}`;
}

/**
 * A treatment plan's one contract (decisions/0298): each row's price with the insurer's share and the patient's part
 * (insurance pays per treatment), the package discount, the patient's total and the instalments; the clauses of the
 * treatment it is issued on and each covered row's insurance clause. Pure.
 */
function planContract(x: Extra): Content {
    const p = x.plan!;
    const amount = p.rows.reduce((s, r) => s + r.amount, 0);
    const services = p.rows.map((r) => r.service).join('، ');
    // A later part of the file's one contract is its annex (decisions/0306): the signed contract never changes.
    const annex = p.annex;
    return {
        title: annex ? `الحاقیهٔ ${fa(annex.number)} قرارداد طرح درمان: ${services}` : `قرارداد طرح درمان: ${services}`,
        rows: [
            ...(annex ? [['قرارداد اصلی', annex.contract ? `${annex.contract.title}${annex.contract.taken_on ? ` · ${day(new Date(`${annex.contract.taken_on}T12:00:00Z`))}` : ''}` : 'قرارداد پیشین همین پروندهٔ درمان'] as [string, string]] : []),
            ...p.rows.map((r, n): [string, string] => [planRowLabel(r, n), `${r.units ? `${r.units} = ` : ''}${rials(r.amount)}${r.insurer ? ` · سهم بیمه ${rials(r.insurer)} · سهم بیمار ${rials(r.patient)}` : ''}`]),
            ['جمع هزینهٔ درمان‌ها', rials(amount)],
            ...(p.discount ? [['تخفیف طرح درمان', rials(p.discount)] as [string, string]] : []),
            ['جمع پرداختی بیمار', rials(p.payable)],
            ...(p.schedule.length > 1 ? p.schedule.map((i, n): [string, string] => [`قسط ${fa(n + 1)} · ${day(new Date(`${i.due_on}T12:00:00Z`))}`, rials(i.amount)]) : []),
            ...possibleRows(x, true),
        ],
        terms: [...(x.clauses?.terms ?? x.terms), ...p.rows.filter((r) => r.cover).map((r) => coverClause(r.cover!)), ...possibleTerms(x), ...x.incentives.map((r) => r.sentence)],
        ...(x.incentives.length ? { incentives: x.incentives } : {}),
        ...(x.clauses ? { clauses: x.clauses.clauses } : {}),
        ...(x.layer ? { layer: x.layer } : {}),
    };
}

/**
 * «احتمالی» rows (decisions/0319, owner's go 2026-11-12: «با برچسب احتمالی و قیمت در طرح و قرارداد؛ بدهی فقط با
 * شروع»): each companion the doctor may start, with its price on the contract, after the totals they are not part of.
 */
function possibleRows(x: Extra, priced: boolean): Array<[string, string]> {
    return x.possible.map((c): [string, string] => [`احتمالی: ${c.service}`, priced ? `${c.amount ? rials(c.amount) : 'رایگان، جزو همین درمان'} · اگر پزشک لازم بداند` : 'اگر پزشک لازم بداند']);
}

/** The sentence that says an «احتمالی» row is charged only once it starts; none without one. */
function possibleTerms(x: Extra): string[] {
    return x.possible.some((c) => c.amount) ? ['هزینهٔ درمان‌های «احتمالی» فقط وقتی پزشک آن را لازم بداند و درمان شروع شود دریافت می‌شود، به قیمت روز شروع.'] : [];
}

function scheduleRows(p: PriceExtra | null): Array<[string, string]> {
    if (!p || p.schedule.length < 2) return [];
    return p.schedule.map((i, n) => [`قسط ${fa(n + 1)} · ${day(new Date(`${i.due_on}T12:00:00Z`))}`, rials(i.amount)]);
}

/**
 * The templates, by code. A wording change is a new version: the documents already issued keep the
 * version they name. Clinic-edited templates come with the letters (phase 6).
 */
const TEMPLATES = {
    treatment_summary: {
        version: 1,
        kind: 'progress_report',
        label: 'خلاصهٔ درمان',
        source: 'treatment',
        accepts: () => true,
        content: (t: TreatmentRow) => ({
            title: `خلاصهٔ درمان: ${t.service}`,
            rows: [['درمان', t.service], ['پزشک', t.clinician ?? '—'], ['شروع', day(t.started_at)], ['وضعیت', TREATMENT_STATUS[t.status] ?? t.status], ['پایان', day(t.ended_at)], ['جلسه‌های امضاشده', fa(t.signed)]],
        }),
    } satisfies Template<TreatmentRow>,
    certificate: {
        version: 1,
        kind: 'certificate',
        label: 'گواهی پایان درمان',
        source: 'treatment',
        accepts: (t: TreatmentRow) => t.status === 'completed',
        content: (t: TreatmentRow) => ({
            title: 'گواهی پایان درمان',
            rows: [['درمان', t.service], ['پزشک', t.clinician ?? '—'], ['شروع', day(t.started_at)], ['پایان', day(t.ended_at)]],
            note: `بدین‌وسیله گواهی می‌شود درمان «${t.service}» از ${day(t.started_at)} تا ${day(t.ended_at)} در این مطب انجام شد و به پایان رسید.`,
        }),
    } satisfies Template<TreatmentRow>,
    payment_receipt: {
        version: 1,
        kind: 'payment_receipt',
        label: 'رسید پرداخت',
        source: 'payment',
        accepts: (p: PaymentRow) => p.status === 'paid',
        content: (p: PaymentRow) => ({
            title: 'رسید پرداخت',
            rows: [['شمارهٔ رسید', fa(p.id)], ['مبلغ', `${fa(p.amount)} ریال`], ['روش', METHOD_LABELS[p.method as keyof typeof METHOD_LABELS] ?? p.method], ['تاریخ پرداخت', day(p.paid_at)], ...(p.ref_id || p.tracking_code ? [['کد پیگیری', (p.ref_id ?? p.tracking_code)!] as [string, string]] : [])],
        }),
    } satisfies Template<PaymentRow>,
    treatment_contract: {
        // v2 (decisions/0187): the treatment's own clauses when its service lists them, and the price table.
        // v3 (decisions/0213): the insurer's part and the patient's, and the insurance clause with the shortfall rule.
        // v4 (decisions/0298): a treatment plan's one contract lists every row with its price and insurer's share.
        // v5 (decisions/0304): a per-tooth or per-arch price prints «تعداد × فی», on a single treatment and on each plan row.
        // v6 (decisions/0306): one contract per file; a part activated after it was signed prints as its annex.
        // v7 (decisions/0319): a companion «اگر پزشک گفت» prints «احتمالی» with its price, outside the totals.
        version: 7,
        kind: 'contract',
        label: 'قرارداد درمان',
        source: 'treatment',
        signed: true,
        terms: 'contract',
        incentives: true,
        accepts: (t: TreatmentRow) => t.status === 'active',
        content: (t: TreatmentRow, x: Extra) => x.plan ? planContract(x) : ({
            title: `قرارداد درمان: ${t.service}`,
            rows: [['درمان', t.service], ...(x.price?.level ? [['سطح درمان', x.price.level] as [string, string]] : []), ['پزشک', t.clinician ?? '—'], ['شروع', day(t.started_at)], ...priceRows(x.price), ['هزینهٔ درمان', rials(t.plan_total)], ...coverRows(x.price?.cover ?? null), ['اقساط', t.plan_count ? fa(t.plan_count) : '—'], ...scheduleRows(x.price), ...possibleRows(x, true)],
            terms: [...(x.clauses?.terms ?? x.terms), ...(x.price?.cover ? [coverClause(x.price.cover)] : []), ...possibleTerms(x), ...x.incentives.map((r) => r.sentence)],
            ...(x.incentives.length ? { incentives: x.incentives } : {}),
            ...(x.clauses ? { clauses: x.clauses.clauses } : {}),
            ...(x.layer ? { layer: x.layer } : {}),
        }),
    } satisfies Template<TreatmentRow>,
    treatment_plan: {
        // v2 (decisions/0298): a treatment plan's rows, each with its teeth and doctor.
        // v3 (decisions/0319): a companion «اگر پزشک گفت» is listed «احتمالی».
        version: 3,
        kind: 'treatment_plan',
        label: 'طرح درمان',
        source: 'treatment',
        signed: true,
        terms: 'plan',
        accepts: (t: TreatmentRow) => t.status === 'active',
        // What will be done, signed apart from the contract's money (decisions/0173, owner's flowchart 2026-11-01).
        content: (t: TreatmentRow, x: Extra) => x.plan ? { title: `طرح درمان: ${x.plan.rows.map((r) => r.service).join('، ')}`, rows: [...x.plan.rows.map((r, n): [string, string] => [planRowLabel(r, n), r.level ?? '—']), ...possibleRows(x, false)], terms: x.terms } : ({
            title: `طرح درمان: ${t.service}`,
            rows: [['درمان', t.service], ...(t.level ? [['سطح درمان', t.level] as [string, string]] : []), ['پزشک', t.clinician ?? '—'], ...t.details.map(([k, v]): [string, string] => [k, /^\d{4}-\d{2}-\d{2}$/.test(v) ? day(new Date(`${v}T12:00:00Z`)) : v]), ...possibleRows(x, false)],
            terms: x.terms,
        }),
    } satisfies Template<TreatmentRow>,
    treatment_consent: {
        version: 2,
        kind: 'consent',
        label: 'رضایت‌نامهٔ درمان',
        source: 'treatment',
        signed: true,
        terms: 'consent',
        accepts: (t: TreatmentRow) => t.status === 'active',
        content: (t: TreatmentRow, x: Extra) => ({ title: `رضایت‌نامهٔ درمان: ${t.service}`, rows: [['درمان', t.service], ['پزشک', t.clinician ?? '—']], terms: x.clauses?.terms ?? x.terms, ...(x.clauses ? { clauses: x.clauses.clauses } : {}), ...(x.layer ? { layer: x.layer } : {}) }),
    } satisfies Template<TreatmentRow>,
    insurance_consent: {
        // «رضایت‌نامهٔ مابه‌التفاوت بیمه» (decisions/0224, owner's ask 2026-11-03): written from the cover frozen
        // at «درمان جدید», only for a treatment whose price is above the insurer's tariff; signed before the contract.
        version: 1,
        kind: 'consent',
        label: 'رضایت‌نامهٔ مابه‌التفاوت بیمه',
        source: 'treatment',
        signed: true,
        onlyWhenAccepted: true,
        accepts: (t: TreatmentRow) => t.status === 'active' && (t.cover?.tariff?.over ?? 0) > 0,
        content: (t: TreatmentRow) => insuranceConsent(t, t.cover!),
    } satisfies Template<TreatmentRow>,
    insurance_invoice: {
        version: 2,
        kind: 'invoice',
        label: 'صورت‌حساب بیمه',
        source: 'treatment',
        insurance: true,
        accepts: () => true,
        content: (t: TreatmentRow, x: Extra) => {
            const i = x.insurance!;
            return {
                title: `صورت‌حساب بیمه: ${t.service}`,
                rows: [
                    ['بیمه', i.insurer],
                    ['شمارهٔ بیمه', i.policy_no ?? '—'],
                    ['اعتبار تا', i.valid_until ? day(new Date(`${i.valid_until}T12:00:00Z`)) : '—'],
                    ['کد ملی', i.national_code ? i.national_code.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]) : '—'],
                    ['درمان', t.service],
                    ['پزشک', t.clinician ?? '—'],
                    ['شروع', day(t.started_at)],
                    ['پایان', day(t.ended_at)],
                    ['جمع صورت‌حساب', rials(i.figures.billed)],
                    ['پرداخت‌شده تا امروز', rials(i.figures.paid)],
                    ['سهم بیمه (طبق قرارداد)', rials(i.figures.insurer)],
                    ['سهم بیمار', rials(i.figures.patient)],
                ],
                note: 'مبلغ‌ها از دفتر بیمار در این مطب است. سهم بیمه بر پایهٔ پوششی است که قرارداد این بیمه برای این درمان دارد و پرداخت آن با بیمه است.',
            };
        },
    } satisfies Template<TreatmentRow>,
    contract_addendum: {
        version: 1,
        kind: 'contract',
        label: 'الحاقیهٔ قرارداد',
        source: 'document',
        signed: true,
        needsText: true,
        accepts: () => true,
        content: (c: ContractRow, x: Extra) => ({ title: 'الحاقیهٔ قرارداد', rows: [['قرارداد اصلی', `${c.title ?? 'قرارداد'} · ${c.taken_on ? day(new Date(`${c.taken_on}T12:00:00Z`)) : '—'}`]], terms: (x.text ?? '').split(/\n+/).map((l) => l.trim()).filter(Boolean) }),
    } satisfies Template<ContractRow>,
};
type Code = keyof typeof TEMPLATES;

/**
 * Who signed a page: with their SMS code (decisions/0076; the mobile kept masked) or by drawing on the clinic's tablet
 * (decisions/0332; `image` is the drawing as a PNG data URL, `mobile` empty when the signer has none on file).
 */
export interface Signature {
    name: string;
    relation: string | null;
    mobile: string;
    signed_at: string;
    request: number;
    /** Absent on pages signed before tablet signatures, which were all by code. */
    method?: 'sms' | 'tablet';
    image?: string;
}

/** The data an issued document was written from, kept sealed beside it. */
export interface Issued {
    template: string;
    issued_at: string;
    issued_by: string;
    clinic: { name: string; phone: string | null; address: string | null };
    patient: { id: number; name: string };
    content: Content;
    source: { type: Source; id: number };
    signature?: Signature;
    /** The clinic's print layout and logo when the page was written (decisions/0282); absent on pages issued before it. */
    letterhead?: Letterhead;
}

/** What a person can issue for a patient: each template with the records it can be written from. */
export interface GeneratedOptions {
    templates: Array<{ code: string; label: string; source: Source; signed: boolean; needs_text: boolean; records: Array<{ id: number; label: string }> }>;
}

/**
 * The templates this person can issue for this patient, each with the patient's records it accepts.
 * Throws 404 for another clinic's patient. No side effects.
 */
export async function generatedOptions(user: AuthUser, patientId: number): Promise<GeneratedOptions> {
    const clinicId = user.clinic!.clinicId;
    await patientName(clinicId, patientId);
    const [treatments, payments, contracts] = await Promise.all([treatmentRows(clinicId, patientId), user.can('payments.record') ? paymentRows(clinicId, patientId) : Promise.resolve([]), contractRows(clinicId, patientId)]);
    const insured = !!(await insuranceOf(clinicId, patientId));
    const templates = (Object.keys(TEMPLATES) as Code[]).filter((code) => allowed(user, code) && (insured || !(TEMPLATES[code] as Template<never>).insurance)).map((code) => {
        const t: Template<never> = TEMPLATES[code];
        const records =
            t.source === 'treatment'
                ? treatments.filter((r) => (t as Template<TreatmentRow>).accepts(r)).map((r) => ({ id: r.id, label: `${r.service} · ${day(r.started_at)}` }))
                : t.source === 'payment'
                  ? payments.filter((r) => (t as Template<PaymentRow>).accepts(r)).map((r) => ({ id: r.id, label: `${fa(r.amount)} ریال · ${day(r.paid_at)}` }))
                  : contracts.map((r) => ({ id: r.id, label: `${r.title ?? 'قرارداد'} · ${r.taken_on ? day(new Date(`${r.taken_on}T12:00:00Z`)) : '—'}` }));
        return { code, label: t.label, source: t.source, signed: !!t.signed, needs_text: !!t.needsText, records, hidden: !!t.onlyWhenAccepted && !records.length };
    });
    return { templates: templates.filter((t) => !t.hidden).map(({ hidden: _, ...t }) => t) };
}

const issueSchema = z.object({
    template: z.string(),
    source_id: z.coerce.number().int().positive({ message: 'موردی را انتخاب کنید.' }),
    supersedes_id: z.coerce.number().int().positive().nullable().optional(),
    text: z.string().trim().max(4000).nullish(),
});

/**
 * The page a template writes for this patient's record, for the person to read before issuing.
 * Throws 404 for another clinic's patient, ValidationError('template') for an unknown template or one
 * this person may not issue, ('source_id') for a record of another patient or one the template does
 * not accept. No side effects (nothing is stored or audited until it is issued).
 */
export async function previewGenerated(user: AuthUser, patientId: number, input: unknown): Promise<string> {
    return issuedPage(user.clinic!.clinicId, await gather(user, patientId, input));
}

/**
 * Issue the document: the page is stored sealed in the patient's documents under the template's kind,
 * with its data and template version, locked. `supersedes_id` names an earlier issue of the same
 * template for the same record that this one replaces. Result: the document id. Same errors as the
 * preview, and ValidationError('supersedes_id') for a document that is not such an issue. Side
 * effects: the sealed file stored; audit `document.generated`.
 */
export async function issueGenerated(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const data = await gather(user, patientId, input);
    if (isSigned(data.template)) throw ValidationError.of('template', 'این سند فقط با کد امضای بیمار صادر می‌شود.');
    const supersedes = parse(issueSchema, input).supersedes_id ?? null;
    if (supersedes) await assertEarlierIssue(user.clinic!.clinicId, patientId, supersedes, data);
    return storeIssued(user, patientId, data, supersedes);
}

/** Whether a template (`code@version`) is issued only with the patient's signature. */
export const isSigned = (template: string) => !!(TEMPLATES[template.split('@')[0] as Code] as Template<never> | undefined)?.signed;

/**
 * Store an issued page and its document row, locked. Used by issueGenerated and, with the signature
 * in `data`, by signatures.ts. Result: the document id. Side effects: the sealed file; audit
 * `document.generated`.
 */
export async function storeIssued(user: AuthUser, patientId: number, data: Issued, supersedes: number | null = null): Promise<number> {
    const html = await issuedPage(user.clinic!.clinicId, data);
    const file = await storeGenerated(user.clinic!.clinicId, patientId, html);
    const code = data.template.split('@')[0] as Code;
    return transaction(async (tx) => {
        const r = await tx
            .insertInto('documents')
            .values({
                clinic_id: user.clinic!.clinicId,
                patient_id: patientId,
                treatment_id: data.source.type === 'treatment' ? data.source.id : await treatmentOfDocument(data),
                kind: TEMPLATES[code].kind,
                title: data.content.title,
                // The clinic's own day, not UTC's: a page issued at 01:40 Tehran time is that day's (e2e baseline, decisions/0299).
                taken_on: localDate(new Date(data.issued_at)),
                file_path: file.path,
                mime: file.mime,
                size: file.size,
                sha256: createHash('sha256').update(html).digest('hex'),
                source: 'system',
                template: data.template,
                generated_data: seal(JSON.stringify(data)),
                supersedes_id: supersedes,
                created_by: user.id,
                accepted_by: user.id,
                accepted_at: new Date(),
            })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await audit('document.generated', { type: 'patient', id: patientId }, { document: id, template: data.template, source: data.source, ...(supersedes ? { supersedes } : {}) }, tx);
        // A signed page counts once its request is marked signed (signatures.ts runs the same step then).
        if (!data.signature) await afterConditionChange(tx, user.clinic!.clinicId, patientId, user.id);
        return id;
    });
}

/** The data an issued document was written from, for explaining it later. Throws 404 when it is not one of this clinic's issued documents. No side effects. */
export async function issuedData(clinicId: number, documentId: number): Promise<Issued> {
    const d = await db().selectFrom('documents').select('generated_data').where('id', '=', documentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    const plain = open(d?.generated_data);
    if (!plain) throw new HttpError(404);
    return JSON.parse(plain) as Issued;
}

/** An addendum belongs to its contract's treatment. */
async function treatmentOfDocument(data: Issued): Promise<number | null> {
    if (data.source.type !== 'document') return null;
    return (await db().selectFrom('documents').select('treatment_id').where('id', '=', data.source.id).executeTakeFirst())?.treatment_id ?? null;
}

/**
 * Read the request, check the template and record, and gather everything the page shows. Exported
 * for signatures.ts, which shows the same page before the code is sent. Errors as previewGenerated.
 */
export async function gather(user: AuthUser, patientId: number, input: unknown): Promise<Issued> {
    const clinicId = user.clinic!.clinicId;
    // The patient first: another clinic's patient is a 404 whatever the body says.
    const patient = await patientName(clinicId, patientId);
    const i = parse(issueSchema, input);
    if (!(i.template in TEMPLATES) || !allowed(user, i.template as Code)) throw ValidationError.of('template', 'این سند را نمی‌توانید بسازید.');
    const code = i.template as Code;
    const t: Template<never> = TEMPLATES[code];
    if (t.needsText && (i.text ?? '').length < 10) throw ValidationError.of('text', 'متن الحاقیه را بنویسید.');
    // The treatment plan keeps the clinic's one wording: services list clauses only for the contract and the consent (decisions/0173).
    const own: { clauses: ContractTerms | null; price: PriceExtra | null; layer?: string } = t.terms && t.terms !== 'plan' && t.source === 'treatment' ? await ownTerms(clinicId, patientId, i.source_id, t.terms) : { clauses: null, price: null };
    // A treatment plan's plan and contract list every row started with it (decisions/0298).
    const plan = code === 'treatment_contract' || code === 'treatment_plan' ? await planTable(db(), clinicId, i.source_id) : null;
    const possible = code === 'treatment_contract' || code === 'treatment_plan' ? await possibleCompanions(db(), clinicId, [i.source_id, ...(plan ? await planSiblings(db(), i.source_id) : [])]) : [];
    const extra: Extra = { terms: t.terms && !own.clauses ? await currentTerms(clinicId, t.terms) : [], text: i.text ?? null, incentives: t.incentives ? await citableRules(clinicId) : [], insurance: t.insurance ? await insuranceExtra(clinicId, patientId, i.source_id) : null, plan, possible, ...own };
    const content =
        t.source === 'treatment'
            ? fromRecord(t as Template<TreatmentRow>, await treatmentRows(clinicId, patientId, i.source_id), extra)
            : t.source === 'payment'
              ? fromRecord(t as Template<PaymentRow>, await paymentRows(clinicId, patientId, i.source_id), extra)
              : fromRecord(t as Template<ContractRow>, await contractRows(clinicId, patientId, i.source_id), extra);
    const clinic = await db().selectFrom('clinics').select(['name', 'phone', 'address']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    return { template: `${code}@${t.version}`, issued_at: new Date().toISOString(), issued_by: user.name, clinic, patient: { id: patientId, name: patient }, content, source: { type: t.source, id: i.source_id }, letterhead: await currentLetterhead(clinicId) };
}

/**
 * The clauses of the layer that prints for a treatment (decisions/0187, 0230: the treatment's own, its
 * category's or the clinic's wording), filled, and the contract's price table. Throws
 * ValidationError('source_id') naming what the record lacks when a clause needs it, so the page is never
 * shown for signing with a blank in it.
 */
/** A frozen quote's line as the contract names it: an extra's uses, a per-unit level's «تعداد × فی» (decisions/0304). */
function lineLabel(l: { kind: string; label: string; qty: number; included: number; unit: number }): string {
    if (l.kind === 'extra') return `${l.label} (${fa(l.qty)} بار${l.included ? `، ${fa(l.included)} بار در قیمت` : ''})`;
    return l.qty > 1 ? `${l.label} (${fa(l.qty)} × ${rials(l.unit)})` : l.label;
}

/**
 * The price line of a per-unit treatment started without an offer (decisions/0304): «ایمپلنت (۳ دندان × …)» and its
 * amount, so the contract shows how the price was made. None for one «کل درمان», as before.
 */
function unitLines(p: PricedTreatment | null): PriceExtra['lines'] {
    if (!p) return [];
    const u = pricedAt(p.pricing, p.level, p.quantity);
    return u.unit === 'treatment' ? [] : [{ label: `${p.level?.label ?? 'قیمت درمان'} (${quantityLabel(u.unit, u.quantity, u.unit_price)})`, amount: u.amount }];
}

async function ownTerms(clinicId: number, patientId: number, treatmentId: number, kind: Exclude<TextCode, 'plan'>): Promise<{ clauses: ContractTerms | null; price: PriceExtra | null; layer?: string }> {
    const t = await db().selectFrom('patient_treatments').select('service_id').where('id', '=', treatmentId).where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!t) return { clauses: null, price: null };
    const layer = await effectiveLayer(clinicId, t.service_id, kind);
    const clauses = layer.clauses ? await treatmentTerms(clinicId, treatmentId, kind, layer.clauses) : null;
    if (clauses?.missing.length) throw ValidationError.of('source_id', `پیش از امضا این‌ها را در پرونده کامل کنید: ${clauses.missing.map(fieldLabel).join('، ')}.`);
    const named = { layer: sourceLabel(layer.source) };
    if (kind !== 'contract') return { clauses, price: null, ...named };
    const priced = await pricedTreatment(db(), clinicId, treatmentId);
    const schedule = await db()
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .select(['i.due_on', 'i.amount'])
        .where('p.treatment_id', '=', treatmentId)
        .where('p.clinic_id', '=', clinicId)
        .where('p.status', '!=', 'cancelled')
        .orderBy('i.due_on')
        .execute();
    const lines = priced?.frozen ? priced.frozen.lines.filter((l) => l.amount > 0 || l.kind !== 'extra').map((l) => ({ label: lineLabel(l), amount: l.amount })) : unitLines(priced);
    const cover = await frozenCover(db(), clinicId, treatmentId);
    return { ...named, clauses, price: { level: priced?.level?.label ?? null, lines, discount: priced?.frozen?.discount ?? 0, schedule: schedule.map((r) => ({ due_on: String(r.due_on), amount: Number(r.amount) })), cover } };
}

const NOT_ACCEPTED: Record<Source, string> = {
    payment: 'رسید فقط برای پرداخت انجام‌شدهٔ همین بیمار ساخته می‌شود.',
    treatment: 'این درمان برای این سند مناسب نیست.',
    document: 'الحاقیه فقط برای قرارداد امضاشدهٔ همین بیمار نوشته می‌شود.',
    proposal: 'برگهٔ ارائهٔ طرح از صفحهٔ پروندهٔ درمان ساخته می‌شود.',
};

function fromRecord<R>(t: Template<R>, rows: R[], extra: Extra): Content {
    const row = rows[0];
    if (!row || !t.accepts(row)) throw ValidationError.of('source_id', NOT_ACCEPTED[t.source]);
    return t.content(row, extra);
}

/** A receipt and an insurance invoice show amounts: they need `payments.record` besides filing documents. */
const allowed = (user: AuthUser, code: Code) => (TEMPLATES[code].source !== 'payment' && !(TEMPLATES[code] as Template<never>).insurance) || user.can('payments.record');

async function assertEarlierIssue(clinicId: number, patientId: number, id: number, data: Issued): Promise<void> {
    const d = await db().selectFrom('documents').select(['template', 'generated_data']).where('id', '=', id).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).executeTakeFirst();
    const earlier = d?.generated_data ? (JSON.parse(open(d.generated_data)!) as Issued) : null;
    if (!earlier || earlier.template.split('@')[0] !== data.template.split('@')[0] || earlier.source.id !== data.source.id) throw ValidationError.of('supersedes_id', 'سند قبلی از همین نوع و برای همین مورد نیست.');
}

/** The patient's policy, national code and the treatment's figures; ValidationError when there is no policy. */
async function insuranceExtra(clinicId: number, patientId: number, treatmentId: number): Promise<InsuranceExtra> {
    // The policy the treatment started under (decisions/0225), else the patient's first.
    const policy = await insuranceOf(clinicId, patientId, (await frozenCover(db(), clinicId, treatmentId))?.insurer_id);
    if (!policy) throw ValidationError.of('template', 'ابتدا بیمهٔ بیمار را در پرونده ثبت کنید.');
    const row = await db().selectFrom('patients').select('national_code').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirstOrThrow();
    return { insurer: policy.insurer, policy_no: policy.policy_no, valid_until: policy.valid_until, national_code: openPatient(row).national_code, figures: await invoiceFigures(clinicId, treatmentId, policy.insurer_id) };
}

async function patientName(clinicId: number, patientId: number): Promise<string> {
    const p = await db().selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    return `${p.first_name} ${p.last_name}`;
}

async function treatmentRows(clinicId: number, patientId: number, id?: number): Promise<TreatmentRow[]> {
    let q = db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .leftJoin('staff as st', 'st.id', 't.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select((eb) => ['t.id', 's.name as service', 'u.name as clinician', 't.status', 't.started_at', 't.ended_at', 't.form_data', 't.price', 't.insurance', 'v.definition', eb.selectFrom('clinical_sessions as c').select((e) => e.fn.countAll<number>().as('n')).whereRef('c.treatment_id', '=', 't.id').where('c.status', '=', 'signed').as('signed')])
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', '=', patientId);
    if (id) q = q.where('t.id', '=', id);
    const rows = await q.orderBy('t.id', 'desc').execute();
    // What was agreed for each treatment: its plans' totals and installments (cancelled plans left out).
    const plans = rows.length
        ? await db()
              .selectFrom('payment_plans as p')
              .innerJoin('plan_installments as i', 'i.plan_id', 'p.id')
              .select(['p.id', 'p.treatment_id', 'p.total'])
              .where('p.clinic_id', '=', clinicId)
              .where('p.status', '!=', 'cancelled')
              .where('p.treatment_id', 'in', rows.map((r) => r.id))
              .execute()
        : [];
    return rows.map((r) => {
        const own = plans.filter((p) => p.treatment_id === r.id);
        const total = [...new Map(own.map((p) => [p.id, Number(p.total)])).values()].reduce((a, b) => a + b, 0);
        const { form_data, price, definition, insurance, ...rest } = r;
        const def = readDefinition(definition);
        const form = readJson<Record<string, unknown>>(form_data, {});
        // As treatmentPrice.ts reads it: the frozen quote's level, else the one the form's answers pick.
        const frozen = readJson<{ level?: string | null } | null>(price, null);
        const level = frozen ? def.pricing.levels.find((l) => l.key === frozen.level) : levelFor(def.pricing, form);
        return { ...rest, signed: Number(r.signed ?? 0), plan_total: total, plan_count: own.length, level: level?.label ?? null, details: formAnswers(def, form), cover: readJson<TreatmentCover | null>(insurance, null) };
    });
}

/** This patient's signed contracts (not addenda), the records an addendum is written for. */
async function contractRows(clinicId: number, patientId: number, id?: number): Promise<ContractRow[]> {
    let q = db().selectFrom('documents').select(['id', 'title', 'taken_on']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('template', 'like', 'treatment_contract@%');
    if (id) q = q.where('id', '=', id);
    return q.orderBy('id', 'desc').limit(20).execute();
}

async function paymentRows(clinicId: number, patientId: number, id?: number): Promise<PaymentRow[]> {
    let q = db().selectFrom('payments').select(['id', 'amount', 'method', 'status', 'paid_at', 'ref_id', 'tracking_code']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId);
    if (id) q = q.where('id', '=', id);
    return q.orderBy('id', 'desc').limit(id ? 1 : 50).execute();
}

/** A drawn signature is only ever a PNG data URL; anything else is left off the page rather than written into it. */
const DRAWN_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;

/** The signature as the page shows it: who, how they are related, how (code and masked mobile, or drawn) and when. */
function signatureBlock(s: Signature): string {
    const when = new Date(s.signed_at);
    const time = when.toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' });
    const who = `${esc(s.name)}${s.relation ? ` (${esc(s.relation)})` : ''}`;
    const tail = `${esc(day(when))} ساعت ${esc(time)} · شمارهٔ امضا ${esc(fa(s.request))}`;
    if (s.method === 'tablet') {
        const drawn = s.image && DRAWN_PNG.test(s.image) ? `<img class="drawn" src="${s.image}" alt="امضا">` : '';
        return `<div class="signature"><p>امضا روی تبلت مطب: ${who}، ${tail}</p>${drawn}</div>`;
    }
    return `<p class="signature">امضا با کد پیامکی: ${who}، موبایل ${esc(s.mobile)}، ${tail}</p>`;
}

/**
 * The page of an issued document in the print layout it was written with (decisions/0282): the layout and logo
 * kept in `d.letterhead`, the clinic's name and contact details as issued. A page from before the layout
 * existed prints in the default layout. No side effects.
 */
export async function issuedPage(clinicId: number, d: Issued): Promise<string> {
    return renderPage(d, await printFrame(clinicId, { letterhead: d.letterhead ?? { layout: DEFAULT_LAYOUT, logo_id: null, stamps: {} }, clinic: d.clinic }));
}

/**
 * The page itself: plain HTML with its own styles, no script and nothing loaded from elsewhere, so it
 * prints and reads the same years later. Every value is escaped. The frame (paper, letterhead, footer) is
 * the clinic's print layout (clinic/printPage.ts).
 */
export function renderPage(d: Issued, frame: PrintFrame): string {
    const c = d.content;
    const rows = c.rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
    return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(c.title)}</title>
<style>
body{font-family:Vazirmatn,Tahoma,"DejaVu Sans",sans-serif;color:#1f2933;margin:0;padding:32px;line-height:1.9;background:#fff}
h2{font-size:1.28em;margin:0 0 16px}
table{width:100%;border-collapse:collapse;font-size:1.07em}
th,td{text-align:start;padding:8px 10px;border-bottom:1px solid #e4e7eb;vertical-align:top}th{width:35%;color:#52606d;font-weight:500}
.note{margin-top:20px;font-size:1.07em}
.terms{margin-top:20px;padding-inline-start:22px}.terms li{margin-bottom:6px}
.signature{margin-top:24px;padding:12px 14px;border:1px solid var(--accent);border-radius:8px}.signature p{margin:0}.signature .drawn{display:block;max-height:110px;max-width:280px;margin-top:8px}
@media (max-width:520px){body{padding:16px}}
${frameCss(frame)}
</style></head>
<body><main>
${frameHeader(frame)}
<h2>${esc(c.title)}</h2>
<table><tr><th>بیمار</th><td>${esc(d.patient.name)} (پروندهٔ ${esc(fa(d.patient.id))})</td></tr>${rows}</table>
${c.note ? `<p class="note">${esc(c.note)}</p>` : ''}
${c.terms?.length ? `<ol class="terms">${c.terms.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}
${d.signature ? signatureBlock(d.signature) : ''}
${frameFooter(frame, `صادرشده در ${esc(day(new Date(d.issued_at)))} توسط ${esc(d.issued_by)} · این سند پس از صدور تغییر نمی‌کند (${esc(d.template)})`)}
</main></body></html>
`;
}
