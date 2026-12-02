/**
 * «ارائهٔ طرح» (decisions/0306; review 2026-11-10: sales.md «سند قیمت‌دار پیش از شروع … تاریخ اعتبار، ابزار فوریت
 * فروش است», pm-reply.md phase 2): the priced document of a «پروندهٔ درمان» given to the patient before anything
 * starts — the open rows with quantity × unit price, the insurer's and the patient's parts, the package discount, the
 * clinic's ready payment options and the day the prices hold until.
 *
 * Rules it guarantees:
 * - it lists the file's open rows (proposed and accepted), priced from their treatments today (plans.ts `rowViews`, the
 *   same pricing as the page), and freezes each one's price until `valid_until` (policy `plan.proposal_days`, read by
 *   proposalPrices.ts); a new proposal replaces the earlier one (`superseded`) and prices again;
 * - its page is kept, unchangeable, in the patient's documents (kind «صورت‌حساب»), so the patient app lists it and it
 *   prints or saves as PDF; a signed link (`/tp/<token>`, nothing about the patient in it) opens the same page and can
 *   go out by SMS through the clinic's wallet;
 * - reception gets a call task 3 and 7 days later (`proposal:<id>:3|7`), closed once the patient answers (fileContract.ts
 *   `settleProposal`) or a newer proposal replaces it;
 * - it is the funnel's «طرح ارائه شد» stage with its amount (reports/funnel.ts).
 * Never: start a treatment, write money, change a row's state, or open another clinic's proposal by its link.
 */
import { createHash } from 'node:crypto';
import { config } from '../../config.js';
import { db, transaction, type Tx } from '../../db/index.js';
import { toJson } from '../../db/json.js';
import { linkSignatureValid, seal, signLink } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, jalaliLabel, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { currentLetterhead } from '../clinic/appearance.js';
import { storeGenerated } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { recipientOf } from '../messaging/visitText.js';
import { issuedPage, type Issued } from '../patients/generated.js';
import { documentFile } from '../patients/documents.js';
import { policy } from '../policies/policies.js';
import { createTask, closeTasks } from '../tasks/tasks.js';
import { proposalFollowUpPrefix } from './fileContract.js';
import { fileRule } from './fileMoney.js';
import { maxInstalments, minAdvance, paymentOptions, type PaymentOption } from './fileTerms.js';
import { OPEN_STATES } from './fileRows.js';
import { discountLeft, planServices, rowViews, type PlanRowView } from './plans.js';
import { currentProposal, fingerprint, type CurrentProposal, type ProposedRow } from './proposalPrices.js';

/** The days after a proposal when reception calls while nothing is answered (sales.md, pm-reply.md: «۳ و ۷ روز بعد»). */
export const FOLLOW_UP_DAYS = [3, 7] as const;

const fa = (n: number) => n.toLocaleString('fa-IR');
const rials = (n: number) => `${fa(n)} ریال`;
/** A date in Persian digits: the page is read and printed without the app's font (as generated.ts). */
const dayFa = (d: IsoDate) => jalaliLabel(d).replace(/\d/g, (x) => '۰۱۲۳۴۵۶۷۸۹'[Number(x)]);

const proposeSchema = z.object({
    /** Send the link by SMS (through the clinic's wallet) as well as keeping the page in the documents. */
    send: z.boolean().default(false),
});

/** What «ارائهٔ طرح» answers: the proposal, its link, and whether a message was queued. */
export interface Proposed {
    id: number;
    link: string;
    queued: boolean;
}

/**
 * Propose the file: price its open rows today, keep the page, freeze the prices, open the follow-ups, and optionally
 * send the link. Errors: 404 another clinic's file; 422 on `proposal` (closed file, nothing open to propose).
 * Side effects: a `plan_proposals` row (the earlier one superseded, its tasks closed), the page in the patient's
 * documents, two reception tasks, a patient notice when `send`; audit `plan.proposed`.
 */
export async function proposePlan(user: AuthUser, bundleId: number, input: unknown): Promise<Proposed> {
    const clinicId = user.clinic!.clinicId;
    const bundle = await db().selectFrom('treatment_bundles').select(['id', 'patient_id', 'kind', 'status', 'discount']).where('id', '=', bundleId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!bundle || bundle.kind !== 'general') throw new HttpError(404);
    const i = parse(proposeSchema, input);
    if (bundle.status !== 'open') throw ValidationError.of('proposal', 'این پروندهٔ درمان بسته است.');
    // Priced today, not at an earlier proposal's held prices: a new proposal is a new price (decisions/0306).
    const views = (await rowViews(clinicId, bundle.patient_id, bundleId, await planServices(db(), clinicId))).filter((r) => r.treatment_id === null && OPEN_STATES.includes(r.state));
    if (!views.length) throw ValidationError.of('proposal', 'ردیف پیشنهادی یا پذیرفته‌ای برای ارائه نیست؛ اول درمان‌ها را بنویسید و ذخیره کنید.');
    const parts = views.reduce((s, r) => s + r.patient_share, 0);
    const discount = Math.min(parts, await discountLeft(db(), bundleId, Number(bundle.discount)));
    const payable = parts - discount;
    const options = paymentOptions(payable, await policy(clinicId, 'plan.instalments'));
    const validUntil = addDays(localDate(), await policy(clinicId, 'plan.proposal_days'));
    const rows = views.map(snapshotRow);
    const money = { amount: views.reduce((s, r) => s + r.amount, 0), insurance: views.reduce((s, r) => s + r.insurance_share, 0), discount, payable };
    const id = await transaction(async (tx) => {
        await supersede(tx, clinicId, bundleId, user.id);
        const r = await tx.insertInto('plan_proposals').values({ clinic_id: clinicId, bundle_id: bundleId, patient_id: bundle.patient_id, valid_until: validUntil, ...money, snapshot: toJson(rows), options: toJson(options), proposed_by: user.id }).executeTakeFirstOrThrow();
        const proposalId = Number(r.insertId);
        await openFollowUps(tx, { clinicId, patientId: bundle.patient_id, proposalId, userId: user.id });
        await audit('plan.proposed', { type: 'patient', id: bundle.patient_id }, { bundle: bundleId, proposal: proposalId, rows: rows.length, valid_until: validUntil, ...money }, tx);
        return proposalId;
    });
    const documentId = await keepPage(user, bundle.patient_id, id, { rows, options, validUntil, ...money });
    await db().updateTable('plan_proposals').set({ document_id: documentId }).where('id', '=', id).execute();
    const link = proposalLink(id);
    const queued = i.send ? await queueLink(clinicId, bundle.patient_id, id, link, validUntil) : false;
    return { id, link, queued };
}

/** A priced row as the proposal freezes it, with its fingerprint (proposalPrices.ts). Pure. */
function snapshotRow(r: PlanRowView): ProposedRow {
    return {
        row_id: r.id,
        fingerprint: fingerprint({ service_id: r.service_id, teeth: r.teeth, level: r.level, quantity: r.quantity, insurance: r.insurance, levels: r.levels, extras: r.extras }),
        service: r.service,
        teeth: r.teeth,
        clinician: r.clinician,
        level_label: r.level_label,
        quantity_label: r.quantity_label,
        unit_price: r.unit_price,
        amount: r.amount,
        insurer: r.insurer,
        insurance_share: r.insurance_share,
        insurance_note: r.insurance_note,
        patient_share: r.patient_share,
    };
}

/** The file's earlier open or answered proposal gives way to the new one; its follow-ups close. */
async function supersede(tx: Tx, clinicId: number, bundleId: number, userId: number): Promise<void> {
    const earlier = await tx.selectFrom('plan_proposals').select('id').where('clinic_id', '=', clinicId).where('bundle_id', '=', bundleId).where('status', '!=', 'superseded').forUpdate().execute();
    for (const e of earlier) {
        await tx.updateTable('plan_proposals').set({ status: 'superseded', closed_at: new Date() }).where('id', '=', e.id).execute();
        await closeTasks(tx, { clinicId, sourcePrefix: proposalFollowUpPrefix(e.id), doneBy: userId });
    }
}

/** Reception's calls 3 and 7 days after the proposal, at ten, opening the file (sales.md «پیگیری ۳ و ۷ روز بعد»). */
async function openFollowUps(tx: Tx, f: { clinicId: number; patientId: number; proposalId: number; userId: number }): Promise<void> {
    for (const days of FOLLOW_UP_DAYS) {
        await createTask(
            {
                clinicId: f.clinicId,
                patientId: f.patientId,
                category: 'call',
                role: 'reception',
                title: `پیگیری طرح درمان ارائه‌شده (${fa(days)} روز بعد)`,
                body: 'طرح درمان به بیمار ارائه شد و هنوز پاسخی ثبت نشده است. تماس بگیرید و پاسخ هر ردیف (پذیرفت، بعداً، رد) را در پروندهٔ درمان ثبت کنید.',
                dueAt: zonedInstant(addDays(localDate(), days), 10 * 60),
                source: 'data',
                sourceRef: `${proposalFollowUpPrefix(f.proposalId)}${days}`,
                link: `/patients/${f.patientId}/plan`,
                createdBy: f.userId,
            },
            tx,
        );
    }
}

/** What the page prints besides the rows. */
interface PageMoney { rows: ProposedRow[]; options: PaymentOption[]; validUntil: IsoDate; amount: number; insurance: number; discount: number; payable: number }

/** «۱. ایمپلنت (دندان ۱۵، ۱۷) · دکتر الف». Pure. */
function rowLabel(r: ProposedRow, n: number): string {
    return `${fa(n + 1)}. ${r.service}${r.teeth.length ? ` (دندان ${r.teeth.map(fa).join('، ')})` : ''}${r.clinician ? ` · ${r.clinician}` : ''}`;
}

/** «۳ دندان × … = …؛ سهم بیمه …؛ سهم بیمار …», or the reason the insurer pays nothing. Pure. */
function rowValue(r: ProposedRow): string {
    const price = `${r.quantity_label ? `${r.quantity_label} = ` : ''}${rials(r.amount)}`;
    const cover = r.insurance_share > 0 ? `سهم ${r.insurer ?? 'بیمه'} ${rials(r.insurance_share)}` : r.insurance_note ? `بیمه: ${r.insurance_note}` : '';
    return [price, cover, `سهم بیمار ${rials(r.patient_share)}`].filter(Boolean).join(' · ');
}

/** «۳ قسط: پیش‌پرداخت … و ۳ قسط ماهانهٔ حدود …». Pure. */
function optionValue(o: PaymentOption): string {
    if (o.count === 1) return `${rials(o.total)} یک‌جا${o.discount ? ` (${rials(o.discount)} تخفیف)` : ''}`;
    const every = o.every_months === 1 ? 'ماهانه' : `هر ${fa(o.every_months)} ماه`;
    return `${o.down_payment ? `پیش‌پرداخت ${rials(o.down_payment)} و ` : ''}${fa(o.count)} قسط ${every} حدود ${rials(o.each)}${o.discount ? ` (${rials(o.discount)} تخفیف)` : ''}`;
}

/** The page's content: the rows, the money, the options and the validity, in rials. Pure. */
export function proposalContent(m: PageMoney): Issued['content'] {
    return {
        title: `ارائهٔ طرح درمان، معتبر تا ${dayFa(m.validUntil)}`,
        rows: [
            ...m.rows.map((r, n): [string, string] => [rowLabel(r, n), rowValue(r)]),
            ['جمع هزینهٔ درمان‌ها', rials(m.amount)],
            ...(m.insurance ? [['سهم بیمه', rials(m.insurance)] as [string, string]] : []),
            ...(m.discount ? [['تخفیف پرونده', rials(m.discount)] as [string, string]] : []),
            ['قابل پرداخت بیمار', rials(m.payable)],
            ...m.options.map((o): [string, string] => [`گزینهٔ پرداخت: ${o.label}`, optionValue(o)]),
            ['اعتبار قیمت‌ها تا', dayFa(m.validUntil)],
        ],
        note: 'این برگه پیشنهاد مطب است و قرارداد نیست. قیمت هر درمان تا تاریخ اعتبار ثابت می‌ماند؛ سهم بیمه را بیمه تعیین می‌کند و هنگام شروع درمان دوباره حساب می‌شود. با پذیرش هر درمان، قرارداد و برنامهٔ پرداخت همان درمان‌ها امضا می‌شود.',
    };
}

/** Keep the page, sealed and unchangeable, in the patient's documents. Result: the document id. Side effect: audit `document.generated`. */
async function keepPage(user: AuthUser, patientId: number, proposalId: number, m: PageMoney): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const clinic = await db().selectFrom('clinics').select(['name', 'phone', 'address']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    const p = await db().selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', patientId).executeTakeFirstOrThrow();
    const data: Issued = { template: 'treatment_proposal@1', issued_at: new Date().toISOString(), issued_by: user.name, clinic, patient: { id: patientId, name: `${p.first_name} ${p.last_name}` }, content: proposalContent(m), source: { type: 'proposal', id: proposalId }, letterhead: await currentLetterhead(clinicId) };
    const html = await issuedPage(clinicId, data);
    const file = await storeGenerated(clinicId, patientId, html);
    const r = await db()
        .insertInto('documents')
        .values({ clinic_id: clinicId, patient_id: patientId, treatment_id: null, kind: 'invoice', title: data.content.title, taken_on: localDate(), file_path: file.path, mime: file.mime, size: file.size, sha256: createHash('sha256').update(html).digest('hex'), source: 'system', template: data.template, generated_data: seal(JSON.stringify(data)), created_by: user.id, accepted_by: user.id, accepted_at: new Date() })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('document.generated', { type: 'patient', id: patientId }, { document: id, template: data.template, source: data.source });
    return id;
}

/** The signed token of a proposal's link: `<id>.<signature>`. */
export const proposalToken = (id: number): string => `${id}.${signLink(`proposal.${id}`)}`;

/** The proposal's public link on the clinic's own address. */
export const proposalLink = (id: number): string => `${config.appUrl}/tp/${proposalToken(id)}`;

/** The proposal a token names, or 404 for a changed or foreign token. */
function proposalOfToken(token: string): number {
    const [id, tag] = token.split('.');
    if (!/^\d+$/.test(id ?? '') || !tag || !linkSignatureValid(`proposal.${id}`, tag)) throw new HttpError(404);
    return Number(id);
}

/**
 * Queue «طرح درمان شما» with its link, once per proposal, through the clinic's wallet on the notices' channel. Result:
 * whether it was queued (no wallet, notices off or no number: the desk sends the link by hand). Side effect: a
 * `patient_notices` row; audit `plan.proposal_sent`.
 */
async function queueLink(clinicId: number, patientId: number, proposalId: number, link: string, validUntil: IsoDate): Promise<boolean> {
    const rule = await policy(clinicId, 'notices.events');
    const p = await db().selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'c.name', 'c.core_account_id']).where('p.id', '=', patientId).where('p.clinic_id', '=', clinicId).executeTakeFirstOrThrow();
    const queued = rule.mode !== 'off' && !!p.core_account_id && !!(await recipientOf(patientId));
    if (queued) {
        const text = `${p.first_name} عزیز، طرح درمان شما در ${p.name} (قیمت‌ها معتبر تا ${jalaliLabel(validUntil)}): ${link}`;
        await db().insertInto('patient_notices').ignore().values({ clinic_id: clinicId, patient_id: patientId, appointment_id: null, kind: 'plan_proposal', notice_key: `plan_proposal-${proposalId}`, channel: rule.mode, text }).execute();
    }
    await audit('plan.proposal_sent', { type: 'patient', id: patientId }, { proposal: proposalId, queued });
    return queued;
}

/**
 * The page a proposal's link opens (/tp/<token>): the kept page itself. A proposal replaced by a newer one answers 404
 * (its prices no longer hold). Errors: 404 bad token or replaced. Side effect: audit `document.viewed`.
 */
export async function proposalPage(token: string) {
    const id = proposalOfToken(token);
    const p = await db().selectFrom('plan_proposals').select(['clinic_id', 'patient_id', 'status', 'document_id']).where('id', '=', id).executeTakeFirst();
    if (!p || p.status === 'superseded' || !p.document_id) throw new HttpError(404);
    return documentFile(p.clinic_id, p.document_id, [p.patient_id]);
}

/** What the file page shows about the proposal: the current one with its link, and the ready options for what «شروع» would take. */
export interface ProposalProps {
    proposal: (Omit<CurrentProposal, 'rows'> & { link: string; rows: number }) | null;
    /** The ready options for the activation's payable (decisions/0306), the proposal's discounts while it is valid. */
    payment_options: PaymentOption[];
    /** The rule's least advance and most instalments for that payable, for terms typed at the desk. */
    payment_rule: { min_advance: number; max_count: number; every_months: number };
}

/**
 * The file page's proposal and payment props for a file (null bundle: none yet) and the payable «شروع» would take.
 * No side effects.
 */
export async function proposalProps(clinicId: number, bundleId: number | null, payable: number): Promise<ProposalProps> {
    const rule = bundleId ? await fileRule(db(), clinicId, bundleId) : await policy(clinicId, 'plan.instalments');
    const p = bundleId ? await currentProposal(db(), clinicId, bundleId) : null;
    return {
        proposal: p ? { ...p, rows: p.rows.length, link: proposalLink(p.id) } : null,
        payment_options: paymentOptions(payable, rule),
        payment_rule: { min_advance: minAdvance(payable, rule), max_count: maxInstalments(payable, rule), every_months: rule.every_months },
    };
}
