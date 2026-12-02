/**
 * «شروع» of a treatment file (decisions/0298, 0305; owner's decision 2 of 2026-11-10: «شروع درمان باید فعال شدن طرح
 * درمان باشه»): the rows the patient accepted become treatments, in the order the treatments' rules give, in one
 * transaction, with one instalment plan for the rows activated together.
 *
 * Rules it guarantees:
 * - it takes the chosen rows, else the accepted ones, else every proposed one (`rowsToActivate`); a row put off
 *   («بعداً») starts only when chosen, a declined one never; the others stay in the file as they are;
 * - all or nothing: a row that cannot start (its treatment switched off, its path not active, an answer its form
 *   needs, a doctor «شروع درمان» would refuse, decisions/0303) stops the whole activation and nothing is written;
 * - each row's treatment pins its service's current version, is priced at the row's level and answers that level's
 *   questions, carries the row's teeth (its sessions start with them ticked), units (unit price × its teeth,
 *   decisions/0304) and doctor, and freezes the insurer's cover of its own price (insurance pays per treatment,
 *   owner 2026-11-09), with its claim; the row becomes `started`;
 * - one instalment plan for the patient's parts of the activated rows less what is left of the package discount (it
 *   is given once over the file's activations) and the chosen payment option's discount; its charge is posted row by row (payments/ledger.ts) and, like a
 *   single start, waits for the contract when any row's policy says so (`contract.before_charge`, decisions/0171);
 * - a paid consultation fee is credited once when `consult.fee_credit` is on (crm/consultFeeCredit.ts, decisions/0308);
 * - the form's request key makes a second click return the same file (decisions/0261);
 * - each process starts only after the money is set, so its first stage sees the plan; a row whose predecessor is
 *   not done opens but cannot be booked (planGates.ts).
 * - the instalment terms are the file's (policy `plan.instalments`, fileMoney.ts), never the first row's; a row the
 *   file's proposal priced keeps that price until the proposal's day, and after it a moved price needs a new
 *   proposal (proposalPrices.ts); each row joins the file's contract part (fileContract.ts); the proposal is settled
 *   (decisions/0306);
 * - an orthodontic (periodic) row starts as «شروع درمان» starts orthodontics (decisions/0307, periodicRows.ts): its own
 *   periodic bundle, its own instalment plan (`periodic_plan`, else its level's terms) and contract (no contract part),
 *   outside the file's instalment plan and package discount;
 * - a row with extras keeps its quote on its treatment (fileOptions.ts), as a treatment started from an offer did;
 * - a package discount waiting for approval (fileDiscount.ts) stops the activation.
 * `planOf` is the one place the activation's instalment plan is made.
 * Never: start a row twice, start a declined row or a row of a closed file, or put orthodontics in the file's plan.
 */
import { db, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { toJson } from '../../db/json.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { fillNationalCode } from '../patients/patients.js';
import { chargeAfterContract } from '../payments/contractCharge.js';
import { differenceOf } from '../payments/insuranceChoice.js';
import { insertPlan, parsePlan } from '../payments/plans.js';
import { cleanFormData, type Definition } from '../services/definition.js';
import { coverTreatment, insertTreatment, launchTreatment, starterOf } from '../services/store.js';
import { oncePerRequest, requestKeyField } from '../system/requestKeys.js';
import { assertStartDoctor } from './guidedStart.js';
import { orderRows } from './planOrder.js';
import { discountLeft, MAX_PLAN_ROWS, planServices, type PlanService } from './plans.js';
import { followUpRef, rowsToActivate } from './fileRows.js';
import { creditConsultFees } from '../crm/consultFeeCredit.js';
import { closeTasks } from '../tasks/tasks.js';
import { patientPart, storedTeeth } from './planRows.js';
import { filePriced, freezeRowQuote, storedExtras, storedLevels, withHeldPrice, type RowExtra } from './fileOptions.js';
import { periodicAwaits, startPeriodicPlan } from './periodicRows.js';
import { fileTerms } from './fileMoney.js';
import { fileContractPart, settleProposal } from './fileContract.js';
import { currentProposal, heldPrice, repriceProblem, type ProposedRow } from './proposalPrices.js';

const startSchema = z.object({
    /**
     * The rows to activate (decisions/0305): proposed, accepted or put-off rows of this file. None: the accepted rows,
     * or, when none is marked accepted, every proposed one (the patient accepted the whole file at the desk).
     */
    rows: z.array(z.coerce.number().int().positive()).max(MAX_PLAN_ROWS).nullish(),
    /** The instalment terms (payments/plans.ts), checked against `plan.instalments` (fileTerms.ts); none: the desk records the plan later in «مالی». */
    plan: z.record(z.unknown()).nullish(),
    /** The ready payment option chosen (its count, decisions/0306): its discount comes from the proposal or the policy. */
    option: z.coerce.number().int().min(1).max(60).nullish(),
    /** An orthodontic row's own terms (decisions/0307); none: its level's, when `plan` is given (else recorded later). */
    periodic_plan: z.record(z.unknown()).nullish(),
    national_code: z.string().trim().max(20).nullish(),
    zero_price_ok: z.boolean().optional(),
    request_key: requestKeyField,
});

/** A planned row ready to start: the row, its treatment as published now, and the answers its form starts with. */
interface Ready {
    row: { id: number; seq: number; service_id: number; clinician_id: number | null; teeth: number[]; level: string | null; insurance: 'with' | 'without' | null; extras: RowExtra[] };
    /** Units of the row's price (decisions/0304): its teeth for «هر دندان». */
    quantity: number;
    service: PlanService & { def: Definition; category: string };
    versionId: number;
    processVersionId: number;
    data: Record<string, unknown>;
    level: string | null;
    amount: number;
    /** The doctor's share of `amount`: the level's and the extras' (fileOptions.ts). */
    doctorShare: number;
}

/**
 * Start the plan's rows not started yet. Result: the plan's (bundle's) id. Errors: 404 another clinic's plan; 422 on
 * `plan` (closed, orthodontic, nothing to start), `rows.<n>` (a row that cannot start, said in words),
 * `zero_price_ok` (every row priced at nothing, not confirmed), `discount` (waiting for approval), `plan.<field>`
 * and `periodic_plan.<field>` (instalment terms). Side effects: the treatments, their covers and claims, the instalment plan and its charges (or
 * its pre-invoice while it waits for the contract), each process's first stage, leads closed and a file number;
 * audit `treatment.started` per row, `plan.created`, `plan.started`.
 */
export async function startTreatmentPlan(user: AuthUser, bundleId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const bundle = await db().selectFrom('treatment_bundles').selectAll().where('id', '=', bundleId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!bundle) throw new HttpError(404);
    const i = parse(startSchema, input);
    if (bundle.kind !== 'general' || bundle.status !== 'open') throw ValidationError.of('plan', 'این طرح درمان باز نیست.');
    const ready = await readyRows(clinicId, bundleId, i.rows ?? null);
    // A repeated tap with the same key answers what the first one made, not "nothing left to start".
    if (!ready.length) return oncePerRequest(clinicId, 'plan.start', i.request_key, async () => { throw ValidationError.of('plan', 'ردیف پیشنهادی یا پذیرفته‌ای برای شروع در این پرونده نیست.'); });
    if (bundle.discount_awaiting && (await discountLeft(db(), bundleId, Number(bundle.discount))) > 0) throw ValidationError.of('discount', 'تخفیف این پرونده از سقف تخفیف بیشتر است و منتظر تأیید مدیر است.');
    if (ready.every((r) => r.amount === 0) && !i.zero_price_ok) throw ValidationError.of('zero_price_ok', 'درمان‌های این طرح قیمت ندارند و با صفر ریال شروع می‌شوند. اگر درست است، «شروع با مبلغ صفر» را تأیید کنید.');
    // The file's contract waits for its general rows' policies; an orthodontic row waits for its own (decisions/0307).
    let awaiting = false;
    for (const r of ready.filter((x) => x.service.kind === 'general')) awaiting ||= await chargeAfterContract(clinicId, r.service.id);
    return oncePerRequest(clinicId, 'plan.start', i.request_key, async (tx) => {
        await tx.selectFrom('treatment_bundles').select('id').where('id', '=', bundleId).forUpdate().executeTakeFirst();
        // A start that raced this one already took the rows: nothing is started twice.
        const still = new Set((await tx.selectFrom('treatment_plan_rows').select('id').where('bundle_id', '=', bundleId).where('treatment_id', 'is', null).where('state', '!=', 'declined').execute()).map((r) => r.id));
        const rows = ready.filter((r) => still.has(r.row.id));
        if (!rows.length) return bundleId;
        if (i.national_code) await fillNationalCode(tx, clinicId, bundle.patient_id, i.national_code);
        const started = [];
        for (const r of rows) started.push(await startRow(tx, user, bundle.patient_id, bundleId, r, r.service.kind === 'periodic' ? await periodicAwaits(clinicId, r.service.id) : awaiting));
        await startPeriodicPlans(tx, user, bundle.patient_id, rows, started, i.periodic_plan ?? (i.plan ? { first_due_on: i.plan.first_due_on } : null));
        const generalRows = rows.filter((r) => r.service.kind === 'general');
        const general = started.filter((_, n) => rows[n].service.kind === 'general');
        const parts = general.reduce((s, x) => s + x.patientShare, 0);
        // The file's one package discount is given once: what earlier activations' instalment plans took is not given
        // again, and an activation smaller than what is left takes only its parts (decisions/0305).
        const discount = Math.min(parts, await discountLeft(tx, bundleId, Number(bundle.discount)));
        const payable = parts - discount;
        const lead = general[0];
        if (i.plan && payable > 0 && lead) {
            // The clinic's file-level terms (decisions/0306), not the first row's: an option's discount, the checked advance and count.
            const terms = await fileTerms(tx, user, bundleId, payable, i.plan, i.option ?? null);
            const plan = { ...terms.input, title: `طرح درمان ${generalRows.map((r) => r.service.name).join('، ')}`.slice(0, 160), treatment_id: lead.treatmentId };
            const waits = awaiting || general.some((x) => x.difference > 0);
            await planOf(tx, { clinicId, patientId: bundle.patient_id, userId: user.id, bundleId, rowIds: generalRows.map((r) => r.row.id), cashDiscount: terms.cashDiscount }, plan, waits);
        }
        // A paid consultation's fee comes off this activation once, when the clinic's `consult.fee_credit` is on
        // (decisions/0308; off by default, decided by the development team under the owner's go 2026-11-10; to review).
        await creditConsultFees(tx, { clinicId, patientId: bundle.patient_id, treatmentId: started[0].treatmentId, actor: user.id });
        for (const r of rows) await closeTasks(tx, { clinicId, sourceRef: followUpRef(r.row.id), doneBy: user.id });
        // The patient took the file's proposal: its 3- and 7-day follow-ups close (decisions/0306).
        await settleProposal(tx, clinicId, bundleId, user.id);
        for (const [n, r] of rows.entries()) await launchTreatment(tx, starterOf(user), bundle.patient_id, { treatmentId: started[n].treatmentId, service: r.service, processVersionId: r.processVersionId });
        await audit('plan.started', { type: 'patient', id: bundle.patient_id }, { bundle: bundleId, rows: rows.length, treatments: started.map((x) => x.treatmentId), payable }, tx);
        return bundleId;
    });
}

/**
 * The rows this activation takes (`chosen`, else the accepted ones, else every proposed one), in the file's order,
 * each checked against its treatment as published now. Errors: 422 on `rows` (a chosen row is declined, started or
 * not of this file) and on `rows.<n>` naming the row and what stops it.
 */
async function readyRows(clinicId: number, bundleId: number, chosen: number[] | null): Promise<Ready[]> {
    const rows = await db().selectFrom('treatment_plan_rows').select(['id', 'seq', 'service_id', 'clinician_id', 'teeth', 'level', 'levels', 'quantity', 'insurance', 'extras', 'treatment_id', 'state']).where('bundle_id', '=', bundleId).where('clinic_id', '=', clinicId).execute();
    const services = await planServices(db(), clinicId);
    const planned = rowsToActivate(rows, chosen);
    // The prices the file's proposal holds until its day (decisions/0306); after it, a moved price needs a new proposal.
    const proposal = await currentProposal(db(), clinicId, bundleId);
    const held = new Map<number, ProposedRow>(proposal && !proposal.expired ? proposal.rows.map((r) => [r.row_id, r]) : []);
    const withRules = rows.map((r) => {
        const s = services.find((x) => x.id === r.service_id);
        return { ...r, code: s?.code ?? '', teeth: storedTeeth(r.teeth), rules: s?.order ?? [] };
    });
    const errors: Record<string, string> = {};
    const ready: Ready[] = [];
    for (const r of orderRows(withRules).filter((x) => planned.some((p) => p.id === x.id))) {
        const n = rows.findIndex((x) => x.id === r.id);
        const s = services.find((x) => x.id === r.service_id);
        const meta = await db().selectFrom('services').select(['name', 'category', 'current_version_id']).where('id', '=', r.service_id).executeTakeFirst();
        if (!s || !meta?.current_version_id) {
            errors[`rows.${n}`] = `«${meta?.name ?? 'این درمان'}» دیگر فعال نیست یا در طرح درمان نمی‌آید؛ ردیفش را بردارید.`;
            continue;
        }
        const proc = await db().selectFrom('process_definitions').select('current_version_id').where('clinic_id', '=', clinicId).where('code', '=', s.def.process).executeTakeFirst();
        if (!proc?.current_version_id) {
            errors[`rows.${n}`] = `مسیر درمان «${s.name}» فعال نشده است.`;
            continue;
        }
        const doctor = await startDoctorProblem(clinicId, r.service_id, r.clinician_id);
        if (doctor) {
            errors[`rows.${n}`] = `«${s.name}»: ${doctor}`;
            continue;
        }
        const extras = storedExtras(r.extras).filter((x) => s.def.pricing.extras.some((e) => e.key === x.key));
        const today = filePriced(s.def, r.level, r.teeth, r.quantity, extras);
        const { level, quantity } = today;
        const shape = { service_id: r.service_id, teeth: r.teeth, level: level?.key ?? r.level, quantity, insurance: r.insurance, levels: storedLevels(r.levels), extras: storedExtras(r.extras) };
        const kept = heldPrice(held, r.id, shape);
        const { amount, doctor_share: doctorShare } = kept ? withHeldPrice(today, kept) : today;
        const moved = repriceProblem(proposal, [{ ...shape, id: r.id, amount, name: s.name }]);
        if (moved) {
            errors[`rows.${n}`] = moved;
            continue;
        }
        const { data, errors: formErrors } = cleanFormData(s.def, startingAnswers(s.def, level?.answers ?? {}, r.teeth));
        if (Object.keys(formErrors).length) {
            const missing = s.def.fields.filter((f) => formErrors[`form.${f.key}`]).map((f) => f.label);
            errors[`rows.${n}`] = `«${s.name}» پیش از شروع این‌ها را می‌خواهد: ${missing.join('، ')}. آن را از «درمان جدید» جدا شروع کنید.`;
            continue;
        }
        ready.push({ row: { id: r.id, seq: r.seq, service_id: r.service_id, clinician_id: r.clinician_id, teeth: r.teeth, level: r.level, insurance: (r.insurance as 'with' | 'without' | null) ?? null, extras }, service: { ...s, category: meta.category }, versionId: meta.current_version_id, processVersionId: proc.current_version_id, data, level: level?.key ?? null, amount, doctorShare, quantity });
    }
    if (Object.keys(errors).length) throw new ValidationError(errors);
    return ready;
}

/**
 * The doctor rule of «شروع درمان» (guidedStart.ts `assertStartDoctor`) for one row, in words; null when the row's
 * doctor may start it. A row saved with «بعداً» for its doctor is fine in the plan, but not when it becomes a
 * treatment: «شروع طرح» skipped this check, so a plan could start what «شروع درمان» refuses (owner's review
 * 2026-11-10, decisions/0303).
 */
async function startDoctorProblem(clinicId: number, serviceId: number, clinicianId: number | null): Promise<string | null> {
    try {
        await assertStartDoctor(clinicId, serviceId, clinicianId);
        return null;
    } catch (e) {
        if (e instanceof ValidationError) return Object.values(e.errors)[0] ?? null;
        throw e;
    }
}

/**
 * What a row's treatment form starts with: each field's own default, the level's answers (decisions/0186) and the
 * row's teeth in a «دندان‌ها» field, written in Persian digits as a person would. Pure.
 */
export function startingAnswers(def: Pick<Definition, 'fields'>, answers: Record<string, string>, teeth: number[]): Record<string, unknown> {
    const defaults = Object.fromEntries(def.fields.filter((f) => f.default !== undefined && f.default !== null && f.default !== '').map((f) => [f.key, f.default]));
    const tooth = teeth.length && def.fields.some((f) => f.key === 'teeth') ? { teeth: teeth.map((t) => t.toLocaleString('fa-IR', { useGrouping: false })).join('، ') } : {};
    return { ...defaults, ...answers, ...tooth };
}

/**
 * One row's treatment, in the start's transaction: inserted into the plan with its teeth and doctor (an orthodontic
 * row into a periodic bundle of its own, decisions/0307), its quote frozen when it planned extras, its insurer's cover
 * of its own price frozen and claimed, and the row's money frozen on the row. Its process is launched later.
 */
async function startRow(tx: Tx, user: AuthUser, patientId: number, bundleId: number, r: Ready, awaiting: boolean) {
    const clinicId = user.clinic!.clinicId;
    const treatmentId = await insertTreatment(tx, starterOf(user), patientId, { service: r.service, versionId: r.versionId, def: r.service.def, data: r.data, teeth: r.row.teeth, quantity: r.quantity, clinicianId: r.row.clinician_id, bundleId: r.service.kind === 'periodic' ? null : bundleId });
    await freezeRowQuote(tx, { clinicId, treatmentId, def: r.service.def, level: r.level, quantity: r.quantity, extras: r.row.extras });
    const cover = await coverTreatment(tx, { clinicId, patientId, treatmentId, serviceId: r.service.id, actor: user.id }, { total: r.amount, level: r.level, quantity: r.quantity, insurance: r.row.insurance, insurerId: null }, awaiting);
    const patientShare = patientPart(r.amount, cover);
    // One contract per file (decisions/0306): the row joins the file's contract, or its annex once that is signed;
    // orthodontics has a contract of its own (decisions/0307), so its row takes no part.
    const contractPart = r.service.kind === 'periodic' ? null : await fileContractPart(tx, bundleId);
    await tx.updateTable('treatment_plan_rows').set({ contract_part: contractPart, treatment_id: treatmentId, state: 'started', state_by: user.id, state_at: new Date(), follow_up_on: null, level: r.level, quantity: r.quantity, amount: r.amount, insurance_share: cover?.split.insurer ?? 0, patient_share: patientShare, doctor_share: r.doctorShare, teeth: toJson(r.row.teeth) }).where('id', '=', r.row.id).execute();
    return { treatmentId, patientShare, cover, awaiting, difference: differenceOf(cover), def: r.service.def, level: r.level };
}

/** Each started orthodontic row's own instalment plan (periodicRows.ts), in the activation's transaction. */
async function startPeriodicPlans(tx: Tx, user: AuthUser, patientId: number, rows: Ready[], started: Array<Awaited<ReturnType<typeof startRow>>>, terms: Record<string, unknown> | null): Promise<void> {
    for (const [n, r] of rows.entries()) {
        if (r.service.kind !== 'periodic') continue;
        const s = started[n];
        await startPeriodicPlan(tx, user, { patientId, treatmentId: s.treatmentId, serviceName: r.service.name, def: r.service.def, level: r.level, patientShare: s.patientShare, cover: s.cover, awaiting: s.awaiting }, terms);
    }
}

/** The plan's one instalment plan, in the start's transaction. Errors: 422 on `plan.<field>`. Side effect: audit `plan.created`. */
async function planOf(tx: Tx, p: { clinicId: number; patientId: number; userId: number; bundleId: number; rowIds: number[]; cashDiscount: number }, input: Record<string, unknown>, awaiting: boolean): Promise<void> {
    try {
        const v = parsePlan(input);
        const plan = await insertPlan(tx, p, v, { awaitingContract: awaiting, bundle: { id: p.bundleId, rowIds: p.rowIds } });
        // The option's discount is kept apart so the package discount is not used up by it (plans.ts discountLeft).
        if (p.cashDiscount) await tx.updateTable('payment_plans').set({ cash_discount: p.cashDiscount }).where('id', '=', plan.id).execute();
        await audit('plan.created', { type: 'patient', id: p.patientId }, { plan: plan.id, total: v.total, installments: plan.installments, advance: plan.advance, treatment: v.treatment_id, bundle: p.bundleId, awaiting_contract: awaiting }, tx);
    } catch (e) {
        if (e instanceof ValidationError) throw new ValidationError(Object.fromEntries(Object.entries(e.errors).map(([k, m]) => [`plan.${k}`, m])));
        throw e;
    }
}
