/**
 * «پروندهٔ درمان» (decisions/0298, 0305; owner's decision 2 of 2026-11-10: «طرح درمان نه یک درمان جدا، که باندلی از
 * درمان‌های قبلاً ایجاد شده باشه»): a patient's general bundle (decisions/0199) is their treatment file, rows of
 * tooth(s) + treatment + doctor, each a proposed treatment the patient accepts, puts off or declines (fileRows.ts)
 * before the accepted ones are activated (planStart.ts). The doctor may write it in the consultation and reception
 * prices it, or reception builds it directly; a ready-made template («بستهٔ آماده») only prefills rows.
 *
 * Rules it guarantees:
 * - the file has no price, insurance or rule logic of its own: each row is priced by its treatment's own level per
 *   unit (services/unitPrice.ts, decisions/0304), its insurer's share and the reason it has none from the patient's
 *   cover (payments/patientCover.ts), its doctor's share from the level; «هزینه تک‌تک باید گفته بشه، چون بیمه برای
 *   درمان تک تک پول پرداخت می‌کنه» (owner 2026-11-09);
 * - the file holds only the rows' order, their states, the total (rows declined, put off or stopped do not count)
 *   and one optional package discount on the patient's part;
 * - rows may have different doctors («بله، ممکنه درمان‌ها پزشک متفاوت داشته باشن»); the consultation is never a row;
 *   orthodontics is a `periodic` row (periodicRows.ts, decisions/0307): in the file's order, document and total, but
 *   started in its own bundle with its own contract and instalments, and outside the package discount;
 * - what offers had is the file's (decisions/0307, fileOptions.ts): a row's extras and the levels offered to the
 *   patient beside the chosen one; a package discount above the editor's cap waits for approval (fileDiscount.ts);
 * - rows are shown in the order the treatments' rules give (planOrder.ts), whatever order they were added in; a
 *   declined row is no one's predecessor;
 * - a started row is read-only: its money is frozen on its treatment; a save replaces only the proposed and accepted
 *   rows (rows put off or declined are kept as they are, never deleted), and an accepted row whose price may have
 *   moved goes back to proposed;
 * - the package discount stays within the editor's discount cap (`pricing.discount_caps`, as offers, decisions/0132).
 * Starting rows is planStart.ts; the order's gates on booking are planGates.ts. Every change is audited `plan.*`.
 * Never: change a started row's money, delete a declined row, add a row to a closed or orthodontic bundle, make a
 * `patient_treatments` record for a row before it is activated, or read another clinic's rows.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { FDI_TEETH } from '../clinical/catalogue.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { coverOutcome, policyApplies, unitsUsedThisYear, type TreatmentCover } from '../payments/patientCover.js';
import { coverageForService } from '../payments/coverage.js';
import { choiceRequired } from '../payments/insuranceChoice.js';
import { clinicReasons, reasonLabels } from '../crm/outcomeReasons.js';
import { consultationOf, lackingDocuments, neededDocuments } from '../crm/consultation.js';
import { kindLabels } from '../patients/documentKinds.js';
import { defaultLevel, levelTerms, type PriceUnit } from '../services/pricing.js';
import { MAX_QUANTITY, quantityLabel, unitOf } from '../services/unitPrice.js';
import { readDefinition } from '../services/store.js';
import type { Definition } from '../services/definition.js';
import { bundleKindFor } from './bundles.js';
import { capOf, discountApproval, mayApproveDiscount } from './fileDiscount.js';
import { filePriced, optionErrors, withHeldPrice, rowExtrasSchema, rowLevelsSchema, rowOptions, storedExtras, storedLevels, type FilePriced, type RowExtra, type RowOption } from './fileOptions.js';
import { periodicLines, type PeriodicLine, type RowKind } from './periodicRows.js';
import { countsInTotal, OPEN_STATES, rowsToActivate, type DecidedState, type RowState } from './fileRows.js';
import { orderRows, waitsFor, type OrderRule } from './planOrder.js';
import { storedTeeth } from './planRows.js';
import { frozenPrices, heldPrice, type ProposedRow } from './proposalPrices.js';

/** Most rows a plan holds: a full-mouth plan, not a list of every visit. */
export const MAX_PLAN_ROWS = 30;


/** A treatment a plan row can be: any but the consultation, active and published; orthodontics is `periodic`. */
export interface PlanService {
    id: number;
    code: string;
    name: string;
    /** `periodic`: orthodontics, started in its own bundle with its own money (decisions/0307). */
    kind: RowKind;
    /** «خدمات جانبی» a row may plan (decisions/0307). */
    extras: Array<{ key: string; label: string; amount: number }>;
    /** Each level's unit price and what it is per (decisions/0304). */
    levels: Array<{ key: string; label: string; amount: number; unit: PriceUnit }>;
    default_level: string | null;
    base: number;
    /** What the base price is per, without levels. */
    unit: PriceUnit;
    /** It asks for teeth (a «دندان‌ها» field): the row must name them. */
    needs_teeth: boolean;
    /** «ترتیب در طرح درمان»: the treatments it comes after (planOrder.ts). */
    order: OrderRule[];
}

/** The services rows can be made of, with what pricing and ordering need. No side effects. */
export async function planServices(conn: Conn, clinicId: number): Promise<Array<PlanService & { def: Definition }>> {
    const rows = await conn
        .selectFrom('services as s')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 's.code', 's.name', 's.category', 'v.definition'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_active', '=', 1)
        .where('s.code', '!=', CONSULTATION_SERVICE)
        .orderBy('s.sort')
        .orderBy('s.name')
        .execute();
    return rows.map((r) => {
        const def = readDefinition(r.definition);
        const p = def.pricing;
        return {
            id: r.id,
            code: r.code,
            name: r.name,
            kind: bundleKindFor(r),
            extras: p.extras.map((x) => ({ key: x.key, label: x.label, amount: x.amount })),
            levels: p.levels.map((l) => ({ key: l.key, label: l.label, amount: l.amount, unit: unitOf(p, l) })),
            default_level: defaultLevel(p)?.key ?? null,
            base: p.base,
            unit: unitOf(p),
            needs_teeth: def.fields.some((f) => f.key === 'teeth' && f.required),
            order: def.order ?? [],
            def,
        };
    });
}

/** One row as the plan page shows it. */
export interface PlanRowView {
    id: number;
    seq: number;
    service_id: number;
    service: string;
    clinician_id: number | null;
    clinician: string | null;
    teeth: number[];
    level: string | null;
    level_label: string | null;
    /** `periodic`: orthodontics, its own bundle and money once started (decisions/0307). */
    kind: RowKind;
    /** The levels offered beside `level` (empty: only it) and each one priced like the row («گزینه‌ها», decisions/0307). */
    levels: string[];
    options: RowOption[];
    /** «خدمات جانبی» planned with the row, and their priced lines (beyond what the level includes). */
    extras: RowExtra[];
    extras_lines: FilePriced['extras_lines'];
    /** When the patient chose the level in the app; null when the desk did. */
    chosen_in_app_at: string | null;
    /** Units, what one unit is and its price (decisions/0304): amount = unit_price × quantity (+ extras). */
    quantity: number;
    unit: PriceUnit;
    unit_price: number;
    /** «۳ دندان × ۲۰٬۰۰۰٬۰۰۰ ریال»; empty for one «کل درمان». */
    quantity_label: string;
    amount: number;
    insurance_share: number;
    insurer: string | null;
    /** Why the insurer pays nothing, or what limits it («خارج از سقف امسال», approval), in words; null when nothing to say. */
    insurance_note: string | null;
    /** The insurer approves before treatment: starting it opens a «تأیید بیمه» task (decisions/0304). */
    needs_approval: boolean;
    /** The price is above the insurer's tariff: the patient chooses with or without insurance (decisions/0224). */
    insurance_choice: boolean;
    insurance: 'with' | 'without' | null;
    doctor_share: number;
    patient_share: number;
    treatment_id: number | null;
    /** «پیشنهادی / پذیرفته / بعداً / رد», or once started its treatment's status (fileRows.ts, decisions/0305). */
    state: RowState;
    /** «بعداً»: the follow-up day. */
    follow_up_on: string | null;
    /** «رد»: the reason's words (the clinic's lost list). */
    decline_reason: string | null;
    state_note: string | null;
    origin: string;
    /** What it waits for, in words («بعد از درمان ریشه (۱۴)، دست‌کم ۷ روز»); empty when nothing. */
    waits: string[];
}

/** The plan page: the plan, its rows in order, the money, its instalment plans and contract, and what may be done. */
export interface PlanPage {
    patient: { id: number; name: string; file_no: number | null };
    plan: { id: number; title: string | null; status: string; opened_on: string; discount: number; discount_reason: string | null; written_by: string | null; discount_awaiting: boolean } | null;
    rows: PlanRowView[];
    totals: { amount: number; insurance: number; patient: number; discount: number; payable: number; doctor: number };
    payment_plans: Array<{ id: number; title: string; total: number; status: string; installments: number }>;
    contracts: Array<{ id: number; title: string; taken_on: string | null }>;
    services: PlanService[];
    clinicians: Array<{ id: number; name: string }>;
    templates: Array<{ id: number; name: string; service_ids: number[] }>;
    /** `approve_discount`: a discount waits and this person's cap covers it (fileDiscount.ts). */
    can: { edit: boolean; discount: boolean; start: boolean; approve_discount: boolean };
    /** «ارتودنسی: X در N قسط، جدا» (decisions/0307): the file's periodic rows, each with its own terms. */
    periodic: PeriodicLine[];
    /**
     * What «شروع» would activate now (decisions/0305, fileRows.ts `rowsToActivate`): the accepted rows, else every
     * proposed one, with the patients' parts, the package discount still to give and what is payable. `patient` and
     * `payable` are the general rows' (one instalment plan); each periodic row starts with its own (`periodic`).
     */
    activation: { row_ids: number[]; patient: number; discount: number; payable: number; periodic: Array<{ row_id: number; service: string; patient: number; terms: ReturnType<typeof levelTerms> | null }> };
    /** The clinic's lost-list reasons a declined row picks from (crm/outcomeReasons.ts); empty when the page cannot edit. */
    reasons: Array<{ code: string; label: string }>;
    /** The other plans of this patient (closed ones), newest first, to open. */
    others: Array<{ id: number; title: string | null; opened_on: string; status: string }>;
    /**
     * Where the patient chooses with or without insurance (decisions/0224), before a row is saved (decisions/0299):
     * by service id, then level key ('' without levels), the insurer whose tariff is lower than the price.
     */
    insurance_choices: Record<number, Record<string, string>>;
    /** «نوار بیمه» (decisions/0304): the patient's policies with what is left of their yearly limits, and how to add one. */
    insurance: InsuranceBar;
    /**
     * The file header's consultation documents (decisions/0305, ux-reply.md «OPG دارد/ندارد»): the kinds the file's
     * treatments (and the patient's enquiry) ask for before their consultation (decisions/0308), each with whether a
     * valid one is on the record.
     */
    documents: Array<{ kind: string; label: string; has: boolean }>;
}

/** The plan's insurance bar: each policy, valid or not, with the plan's yearly-limited treatments; the insurers to add. */
export interface InsuranceBar {
    policies: Array<{ insurer_id: number; insurer: string; valid_until: string | null; valid: boolean; limits: Array<{ service: string; limit: number; used: number }> }>;
    /** The clinic's active insurers, for «افزودن بیمه» on the plan page. */
    insurers: Array<{ id: number; name: string }>;
    can_add: boolean;
}

/**
 * The patient's plan page: the given plan (a general bundle of theirs), else their open one, else none yet (the first
 * save makes it). Errors: 404 for another clinic's patient or a bundle that is not this patient's general one.
 * No side effects (opening a plan shows no medical record, so it is not audited).
 */
export async function planPage(user: AuthUser, patientId: number, bundleId: number | null): Promise<PlanPage> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'file_no']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const bundles = await db().selectFrom('treatment_bundles').selectAll().where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('kind', '=', 'general').orderBy('id', 'desc').execute();
    const bundle = bundleId ? bundles.find((b) => b.id === bundleId) : bundles.find((b) => b.status === 'open');
    if (bundleId && !bundle) throw new HttpError(404);
    const [services, clinicians, templates] = await Promise.all([planServices(db(), clinicId), clinicianList(clinicId), templateList(clinicId)]);
    // A proposed file keeps the prices it was given until its proposal's day (decisions/0306).
    const rows = bundle ? await rowViews(clinicId, patientId, bundle.id, services, await frozenPrices(db(), clinicId, bundle.id)) : [];
    const discount = bundle?.discount ?? 0;
    const open = bundle?.status === 'open';
    const activating = open ? rowsToActivate(rows, null) : [];
    // Orthodontics starts with its own instalments and outside the package discount (decisions/0307).
    const parts = activating.filter((r) => r.kind === 'general').reduce((s, r) => s + r.patient_share, 0);
    const defOf = (id: number) => services.find((s) => s.id === id)?.def;
    const discountNow = bundle ? Math.min(parts, await discountLeft(db(), bundle.id, Number(discount))) : 0;
    const canEdit = (!bundle || open) && (user.can('offers.manage') || user.can('treatments.manage'));
    return {
        patient: { id: patient.id, name: `${patient.first_name} ${patient.last_name}`, file_no: patient.file_no },
        plan: bundle ? { id: bundle.id, title: bundle.title, status: bundle.status, opened_on: String(bundle.opened_on), discount, discount_reason: bundle.discount_reason, written_by: await staffName(bundle.written_by), discount_awaiting: !!bundle.discount_awaiting && Number(discount) > 0 } : null,
        rows,
        totals: totalsOf(rows, discount),
        payment_plans: bundle ? await paymentPlansOf(clinicId, bundle.id) : [],
        contracts: await contractsOf(clinicId, rows.map((r) => r.treatment_id).filter((id): id is number => id !== null)),
        services: services.map(({ def: _, ...s }) => s),
        clinicians,
        templates,
        can: { edit: canEdit, discount: (!bundle || open) && user.can('offers.manage'), start: open && activating.length > 0 && user.can('treatments.manage'), approve_discount: !!bundle && open && !!bundle.discount_awaiting && (await mayApproveDiscount(user, bundle.id, Number(discount))) },
        periodic: await periodicLines(db(), clinicId, rows, defOf),
        activation: {
            row_ids: activating.map((r) => r.id),
            patient: parts,
            discount: discountNow,
            payable: parts - discountNow,
            periodic: activating.filter((r) => r.kind === 'periodic').map((r) => {
                const def = defOf(r.service_id);
                return { row_id: r.id, service: r.service, patient: r.patient_share, terms: def ? levelTerms(def.pricing, def.installments, r.level) : null };
            }),
        },
        reasons: canEdit ? (await clinicReasons(clinicId, 'lost')).filter((r) => !r.hidden).map((r) => ({ code: r.code, label: r.label })) : [],
        others: bundles.filter((b) => b.id !== bundle?.id).map((b) => ({ id: b.id, title: b.title, opened_on: String(b.opened_on), status: b.status })),
        insurance_choices: await insuranceChoices(clinicId, patientId, services),
        insurance: await insuranceBar(clinicId, patientId, rows, user.can('patients.manage') && (!bundle || open)),
        documents: await consultDocuments(clinicId, patientId, rows),
    };
}

/**
 * The file's money: rows that count (not declined, put off or stopped, decisions/0305), the insurers' and the
 * patient's parts, less the package discount. Pure.
 */
export function totalsOf(rows: PlanRowView[], discount: number): PlanPage['totals'] {
    const sum = (k: 'amount' | 'insurance_share' | 'patient_share' | 'doctor_share') => rows.filter((r) => countsInTotal(r.state)).reduce((s, r) => s + r[k], 0);
    // The total shows orthodontics too (one sheet, one total, pm-reply.md); its own terms are `PlanPage.periodic`.
    return { amount: sum('amount'), insurance: sum('insurance_share'), patient: sum('patient_share'), discount, payable: Math.max(0, sum('patient_share') - discount), doctor: sum('doctor_share') };
}

/**
 * The plan page's insurance bar (decisions/0304, sales.md «بیمه: ندارد / انتخاب / افزودن»): every policy of the
 * patient, whether it applies today, and for each treatment of the plan its insurer limits per year, how many units
 * it already paid this insurance year. No side effects.
 */
async function insuranceBar(clinicId: number, patientId: number, rows: PlanRowView[], canAdd: boolean): Promise<InsuranceBar> {
    const today = localDate();
    const policies = await db()
        .selectFrom('patient_insurance as pi')
        .innerJoin('insurers as i', 'i.id', 'pi.insurer_id')
        .select(['i.id', 'i.name', 'i.is_active', 'i.contract_from', 'i.contract_until', 'pi.valid_until'])
        .where('pi.clinic_id', '=', clinicId)
        .where('pi.patient_id', '=', patientId)
        .orderBy('pi.id')
        .execute();
    const services = [...new Map(rows.map((r) => [r.service_id, r.service])).entries()];
    const out: InsuranceBar['policies'] = [];
    for (const p of policies) {
        const until = p.valid_until ? String(p.valid_until).slice(0, 10) : null;
        const valid = policyApplies(p, today);
        const limits: InsuranceBar['policies'][number]['limits'] = [];
        for (const [serviceId, service] of services) {
            const limit = (await coverageForService(clinicId, serviceId)).get(p.id)?.terms.yearly_limit ?? null;
            if (limit) limits.push({ service, limit, used: await unitsUsedThisYear(db(), { clinicId, patientId, serviceId }, p.id, today) });
        }
        out.push({ insurer_id: p.id, insurer: p.name, valid_until: until, valid, limits });
    }
    const insurers = canAdd ? await db().selectFrom('insurers').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute() : [];
    return { policies: out, insurers, can_add: canAdd && insurers.length > 0 };
}

/**
 * The consultation documents the file's treatments ask for (each treatment's «مشاوره» settings, decisions/0308) and
 * those of the patient's live enquiry, with whether the record holds a valid one today. No side effects.
 */
async function consultDocuments(clinicId: number, patientId: number, rows: PlanRowView[]): Promise<PlanPage['documents']> {
    const own = await Promise.all([...new Set(rows.filter((r) => r.state !== 'declined').map((r) => r.service_id))].map((id) => consultationOf(clinicId, id)));
    const asked = (await neededDocuments(db(), clinicId, [patientId], [])).get(patientId) ?? [];
    const kinds = [...new Set([...own.flatMap((c) => c?.documents ?? []), ...asked])];
    if (!kinds.length) return [];
    const [lacking, labels] = await Promise.all([lackingDocuments(db(), clinicId, new Map([[patientId, kinds]])), kindLabels(clinicId)]);
    const lacks = lacking.get(patientId) ?? [];
    return kinds.map((k) => ({ kind: k, label: labels[k] ?? k, has: !lacks.includes(k) }));
}

/**
 * For each plan service and level, the insurer the patient must choose about (price above its tariff), so a new row
 * offers «با بیمه / بدون بیمه» before the plan is saved (Phase 4's leftover, decisions/0299). Empty for a patient with
 * no insurance, without asking per service. No side effects.
 */
async function insuranceChoices(clinicId: number, patientId: number, services: Array<PlanService & { def: Definition }>): Promise<Record<number, Record<string, string>>> {
    const insured = await db().selectFrom('patient_insurance').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).executeTakeFirst();
    if (!insured) return {};
    const out: Record<number, Record<string, string>> = {};
    for (const s of services) {
        const levels = s.levels.length ? s.levels.map((l) => ({ key: l.key, amount: l.amount })) : [{ key: '', amount: s.base }];
        for (const l of levels) {
            const { cover } = await coverOutcome(db(), clinicId, patientId, s.id, l.amount, l.key || null);
            if (cover && choiceRequired(cover)) (out[s.id] ??= {})[l.key] = cover.insurer;
        }
    }
    return out;
}

/** A row as the page prices it: from the table, or (the live preview) a row being written with a negative id. */
interface RowSource {
    id: number;
    seq: number;
    service_id: number;
    service: string;
    code: string;
    clinician_id: number | null;
    clinician: string | null;
    teeth: number[];
    level: string | null;
    quantity: number;
    insurance: 'with' | 'without' | null;
    origin: string;
    kind: RowKind;
    levels: string[];
    extras: RowExtra[];
    chosen_in_app_at: string | null;
    /** The desk's decision on a row not started (fileRows.ts); `started` once it is. */
    state: string;
    follow_up_on: string | null;
    decline_reason: string | null;
    state_note: string | null;
    /** Started rows only: the money frozen on the row and its treatment. */
    started: { treatment_id: number; status: string; amount: number; insurance_share: number; doctor_share: number; patient_share: number; cover: TreatmentCover | null; def: Definition | null } | null;
}

/**
 * The plan's rows in their order, each with its state, money and what it waits for. `frozen`: the prices the file's
 * proposal holds (proposalPrices.ts); empty prices every open row from the catalogue today (a new proposal does).
 */
export async function rowViews(clinicId: number, patientId: number, bundleId: number, services: Array<PlanService & { def: Definition }>, frozen: Map<number, ProposedRow> = new Map()): Promise<PlanRowView[]> {
    const views = await viewsOf(clinicId, patientId, await rowSources(clinicId, bundleId), services, frozen);
    if (!views.some((v) => v.decline_reason)) return views;
    const labels = await reasonLabels(clinicId);
    return views.map((v) => (v.decline_reason ? { ...v, decline_reason: labels[v.decline_reason] ?? v.decline_reason } : v));
}

/** The plan's stored rows, started ones with their frozen money and pinned version. */
async function rowSources(clinicId: number, bundleId: number): Promise<RowSource[]> {
    const rows = await db()
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('services as s', 's.id', 'r.service_id')
        .leftJoin('staff as st', 'st.id', 'r.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .leftJoin('patient_treatments as t', 't.id', 'r.treatment_id')
        .leftJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select(['r.id', 'r.seq', 'r.service_id', 's.name as service', 's.code', 'r.clinician_id', 'u.name as clinician', 'r.teeth', 'r.level', 'r.levels', 'r.extras', 'r.chosen_in_app_at', 'r.kind', 'r.quantity', 'r.insurance', 'r.amount', 'r.insurance_share', 'r.doctor_share', 'r.patient_share', 'r.treatment_id', 'r.origin', 'r.state', 'r.follow_up_on', 'r.decline_reason', 'r.state_note', 't.status', 't.insurance as cover', 'v.definition'])
        .where('r.clinic_id', '=', clinicId)
        .where('r.bundle_id', '=', bundleId)
        .execute();
    return rows.map((r) => ({
        id: r.id, seq: r.seq, service_id: r.service_id, service: r.service, code: r.code, clinician_id: r.clinician_id, clinician: r.clinician, teeth: storedTeeth(r.teeth), level: r.level, quantity: r.quantity, insurance: (r.insurance as 'with' | 'without' | null) ?? null, origin: r.origin,
        kind: r.kind as RowKind, levels: storedLevels(r.levels), extras: storedExtras(r.extras), chosen_in_app_at: r.chosen_in_app_at ? new Date(r.chosen_in_app_at).toISOString() : null,
        state: r.state, follow_up_on: r.follow_up_on ? String(r.follow_up_on).slice(0, 10) : null, decline_reason: r.decline_reason, state_note: r.state_note,
        started: r.treatment_id ? { treatment_id: r.treatment_id, status: r.status ?? 'active', amount: Number(r.amount), insurance_share: Number(r.insurance_share), doctor_share: Number(r.doctor_share), patient_share: Number(r.patient_share), cover: readJson<TreatmentCover | null>(r.cover, null), def: r.definition ? readDefinition(r.definition) : null } : null,
    }));
}

/**
 * Rows priced and ordered: a started row shows the money frozen at its start; a planned one is priced now from its
 * treatment as published (unit price × units, decisions/0304) with the insurer's share or the reason it has none,
 * the rows taking each insurer's yearly limit in the plan's order, so the units beyond it read «خارج از سقف امسال».
 */
async function viewsOf(clinicId: number, patientId: number, rows: RowSource[], services: Array<PlanService & { def: Definition }>, frozen: Map<number, ProposedRow>): Promise<PlanRowView[]> {
    const rules = (r: RowSource) => (r.started?.def ?? services.find((s) => s.id === r.service_id)?.def)?.order ?? [];
    const ordered = orderRows(rows.map((r) => ({ ...r, rules: rules(r) })));
    // Units of a treatment the earlier rows take from each insurer's yearly limit: service id → insurer id → units.
    const taken = new Map<number, Map<number, number>>();
    const views: Array<PlanRowView & { code: string; rules: OrderRule[] }> = [];
    for (const r of ordered) {
        const def = r.started?.def ?? services.find((s) => s.id === r.service_id)?.def;
        const base = { id: r.id, seq: r.seq, service_id: r.service_id, service: r.service, clinician_id: r.clinician_id, clinician: r.clinician, teeth: r.teeth, level: r.level, level_label: def?.pricing.levels.find((l) => l.key === r.level)?.label ?? null, origin: r.origin, kind: r.kind, levels: r.levels, extras: r.extras, chosen_in_app_at: r.chosen_in_app_at,
            options: def && !r.started ? rowOptions(def, r.level ?? defaultLevel(def.pricing)?.key ?? null, r.levels, r.teeth, r.quantity, r.extras) : [], insurance: r.insurance, follow_up_on: r.follow_up_on, decline_reason: r.decline_reason, state_note: r.state_note, waits: [], code: r.code, rules: r.rules };
        views.push(r.started ? startedView(base, r.quantity, r.started, def) : await plannedView(clinicId, patientId, base, r, def, taken, frozen));
    }
    // A declined row will not be done, so nothing waits for it (decisions/0305).
    const waits = waitsFor(views.filter((v) => v.state !== 'declined'));
    return views.map(({ code: _c, rules: _r, ...v }) => ({ ...v, waits: (waits.get(v.id) ?? []).map((p) => waitLabel(views.find((x) => x.id === p.rowId)!, p.minDays)) }));
}

type ViewBase = Omit<PlanRowView, 'extras_lines' | 'quantity' | 'unit' | 'unit_price' | 'quantity_label' | 'amount' | 'insurance_share' | 'insurer' | 'insurance_note' | 'needs_approval' | 'insurance_choice' | 'doctor_share' | 'patient_share' | 'treatment_id' | 'state'> & { code: string; rules: OrderRule[] };

/** A started row: what was frozen at its start. A migrated row kept no patient part (decisions/0298): what was left after the insurer. */
function startedView(base: ViewBase, quantity: number, s: NonNullable<RowSource['started']>, def: Definition | undefined): PlanRowView & { code: string; rules: OrderRule[] } {
    const unit = def ? unitOf(def.pricing, def.pricing.levels.find((l) => l.key === base.level)) : 'treatment';
    const unitPrice = quantity > 0 ? Math.round(s.amount / quantity) : s.amount;
    const own = base.origin === 'migrated' ? Math.max(0, s.amount - s.insurance_share) : s.patient_share;
    return { ...base, extras_lines: [], quantity, unit, unit_price: unitPrice, quantity_label: quantityLabel(unit, quantity, unitPrice), amount: s.amount, insurance_share: s.insurance_share, insurer: s.cover?.insurer ?? null, insurance_note: null, needs_approval: !!s.cover?.needs_approval, insurance_choice: false, doctor_share: s.doctor_share, patient_share: own, treatment_id: s.treatment_id, state: s.status as RowState };
}

/** A planned row priced now, its cover counted only when the patient's choice allows it, its units added to `taken`. */
async function plannedView(clinicId: number, patientId: number, base: ViewBase, r: RowSource, def: Definition | undefined, taken: Map<number, Map<number, number>>, frozen: Map<number, ProposedRow>): Promise<PlanRowView & { code: string; rules: OrderRule[] }> {
    const today: FilePriced = def ? filePriced(def, r.level, r.teeth, r.quantity, r.extras) : { level: undefined, unit: 'treatment' as const, unit_price: 0, quantity: 1, amount: 0, base_amount: 0, extras_amount: 0, doctor_share: 0, extras_lines: [] };
    // The price the patient was given holds until the proposal's day (decisions/0306), extras and options included (0307).
    const held = heldPrice(frozen, r.id, { service_id: r.service_id, teeth: r.teeth, level: today.level?.key ?? r.level, quantity: today.quantity, insurance: r.insurance, levels: r.levels, extras: r.extras });
    const priced = held ? withHeldPrice(today, held) : today;
    const earlier = taken.get(r.service_id) ?? new Map<number, number>();
    const outcome = r.insurance === 'without' ? { cover: null, reason: 'بدون بیمه، به انتخاب بیمار.' } : await coverOutcome(db(), clinicId, patientId, r.service_id, priced.amount, priced.level?.key ?? r.level, null, { quantity: priced.quantity, earlier });
    const cover = outcome.cover;
    const waitsChoice = !!cover && choiceRequired(cover) && r.insurance !== 'with';
    const counted = cover && !waitsChoice ? cover : null;
    // A row put off or declined takes nothing from this year's insurer limit (decisions/0305).
    if (counted && countsInTotal(r.state as RowState)) taken.set(r.service_id, earlier.set(counted.insurer_id, (earlier.get(counted.insurer_id) ?? 0) + (counted.units?.covered ?? priced.quantity)));
    const note = waitsChoice ? `قیمت از تعرفهٔ ${cover!.insurer} بیشتر است؛ بیمار انتخاب کند: با بیمه یا بدون بیمه.` : outcome.reason;
    return {
        ...base, level: priced.level?.key ?? r.level, level_label: priced.level?.label ?? base.level_label,
        quantity: priced.quantity, unit: priced.unit, unit_price: priced.unit_price, quantity_label: quantityLabel(priced.unit, priced.quantity, priced.unit_price), amount: priced.amount, extras_lines: priced.extras_lines,
        insurance_share: counted?.split.insurer ?? 0, insurer: cover?.insurer ?? null, insurance_note: note, needs_approval: !!counted?.needs_approval, insurance_choice: !!cover && choiceRequired(cover),
        doctor_share: priced.doctor_share, patient_share: counted ? counted.split.franchise + counted.split.remainder : priced.amount, treatment_id: null, state: r.state as DecidedState,
    };
}

/** What the live preview answers: the rows (each with the index of the row it was sent as; -1 for a started row) and the money. */
export interface PlanPreview { rows: Array<PlanRowView & { index: number }>; totals: PlanPage['totals'] }

/**
 * «پیش‌نمایش زنده» (decisions/0304): the plan as it would be saved, priced and ordered with the insurer's share or the
 * reason beside each row, without writing anything, so the coordinator sees the effect of a tooth, a level or a policy
 * while the patient is at the desk. Rows that do not check yet (no treatment chosen, a bad tooth) are left out.
 * Errors: 404 another clinic's patient or plan. No side effects.
 */
export async function previewPlan(user: AuthUser, patientId: number, input: unknown): Promise<PlanPreview> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const i = parse(saveSchema.extend({ rows: z.array(rowSchema.extend({ service_id: z.coerce.number().int().positive().nullish() })).max(MAX_PLAN_ROWS) }), input);
    const services = await planServices(db(), clinicId);
    const clinicians = await clinicianList(clinicId);
    const bundle = await db().selectFrom('treatment_bundles').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('kind', '=', 'general').where('status', '=', 'open').orderBy('id', 'desc').executeTakeFirst();
    // Started rows and rows put off or declined stay as they are; the save replaces only the open ones.
    const started = bundle ? (await rowSources(clinicId, bundle.id)).filter((r) => r.started || !OPEN_STATES.includes(r.state)) : [];
    const lastSeq = started.reduce((m, r) => Math.max(m, r.seq), 0);
    const drafts: RowSource[] = [];
    i.rows.forEach((r, n) => {
        const s = services.find((x) => x.id === r.service_id);
        if (!s) return;
        const teeth = [...new Set(r.teeth)].filter((t) => FDI_TEETH.includes(t)).sort((a, b) => a - b);
        drafts.push({ id: -(n + 1), seq: lastSeq + n + 1, service_id: s.id, service: s.name, code: s.code, clinician_id: r.clinician_id ?? null, clinician: clinicians.find((c) => c.id === r.clinician_id)?.name ?? null, teeth, level: r.level ?? null, quantity: r.quantity ?? 1, insurance: r.insurance ?? null, origin: 'plan', kind: s.kind, levels: r.levels, extras: r.extras.filter((x) => s.extras.some((e) => e.key === x.key)), chosen_in_app_at: null, state: 'proposed', follow_up_on: null, decline_reason: null, state_note: null, started: null });
    });
    // An open row still as it was proposed keeps its held price while it is edited around (decisions/0306).
    const held = bundle ? await frozenPrices(db(), clinicId, bundle.id) : new Map<number, ProposedRow>();
    const frozen = new Map(i.rows.flatMap((r, n): Array<[number, ProposedRow]> => (r.id && held.has(r.id) ? [[-(n + 1), held.get(r.id)!]] : [])));
    const views = await viewsOf(clinicId, patientId, [...started, ...drafts], services, frozen);
    return { rows: views.map((v) => ({ ...v, index: v.id < 0 ? -v.id - 1 : -1 })), totals: totalsOf(views, i.discount) };
}

/**
 * The package discount still to give: the file's discount less what its earlier instalment plans took (each plan's
 * rows' parts less its total, less the discount its payment option gave, decisions/0306). No side effects.
 */
export async function discountLeft(tx: Conn, bundleId: number, discount: number): Promise<number> {
    if (!discount) return 0;
    const plans = await tx
        .selectFrom('payment_plans as p')
        .innerJoin('treatment_plan_rows as r', 'r.payment_plan_id', 'p.id')
        .select(['p.id', 'p.total', 'p.cash_discount', (eb) => eb.fn.sum<number>('r.patient_share').as('parts')])
        .where('p.bundle_id', '=', bundleId)
        .where('p.status', '!=', 'cancelled')
        .groupBy(['p.id', 'p.total', 'p.cash_discount'])
        .execute();
    const given = plans.reduce((s, p) => s + Math.max(0, Number(p.parts) - Number(p.total) - Number(p.cash_discount)), 0);
    return Math.max(0, discount - given);
}

/** «بعد از درمان ریشه (۱۴)، دست‌کم ۷ روز». Pure. */
export function waitLabel(before: { service: string; teeth: number[] }, minDays: number): string {
    const teeth = before.teeth.length ? ` (${before.teeth.map((t) => t.toLocaleString('fa-IR', { useGrouping: false })).join('، ')})` : '';
    return `بعد از ${before.service}${teeth}${minDays ? `، دست‌کم ${minDays.toLocaleString('fa-IR')} روز` : ''}`;
}

async function staffName(staffId: number | null): Promise<string | null> {
    if (!staffId) return null;
    const r = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('u.name').where('s.id', '=', staffId).executeTakeFirst();
    return r?.name ?? null;
}

async function clinicianList(clinicId: number) {
    return db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute();
}

async function templateList(clinicId: number) {
    const rows = await db().selectFrom('plan_templates').select(['id', 'name', 'services']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute();
    return rows.map((r) => ({ id: r.id, name: r.name, service_ids: readJson<number[]>(r.services, []) }));
}

async function paymentPlansOf(clinicId: number, bundleId: number) {
    const rows = await db()
        .selectFrom('payment_plans as p')
        .select((eb) => ['p.id', 'p.title', 'p.total', 'p.status', eb.selectFrom('plan_installments as i').select((e) => e.fn.countAll<number>().as('n')).whereRef('i.plan_id', '=', 'p.id').as('installments')])
        .where('p.clinic_id', '=', clinicId)
        .where('p.bundle_id', '=', bundleId)
        .where('p.status', '!=', 'cancelled')
        .orderBy('p.id')
        .execute();
    return rows.map((r) => ({ id: r.id, title: r.title, total: Number(r.total), status: r.status, installments: Number(r.installments ?? 0) }));
}

/** The signed contracts issued for the plan's treatments (a contract is only ever issued signed, decisions/0076). */
async function contractsOf(clinicId: number, treatmentIds: number[]) {
    if (!treatmentIds.length) return [];
    const rows = await db().selectFrom('documents').select(['id', 'title', 'taken_on']).where('clinic_id', '=', clinicId).where('treatment_id', 'in', treatmentIds).where('template', 'like', 'treatment_contract@%').orderBy('id', 'desc').execute();
    return rows.map((r) => ({ id: r.id, title: r.title ?? 'قرارداد', taken_on: r.taken_on ? String(r.taken_on) : null }));
}

const rowSchema = z.object({
    /** An existing row's id; none for a new one. A started row's id keeps it as it is. */
    id: z.coerce.number().int().positive().nullish(),
    service_id: z.coerce.number().int().positive(),
    clinician_id: z.coerce.number().int().positive().nullish(),
    teeth: z.array(z.coerce.number().int()).max(32).default([]),
    level: z.string().trim().max(64).nullish(),
    insurance: z.enum(['with', 'without']).nullish(),
    /** Units of a per-tooth or per-arch price where the teeth do not give them (decisions/0304). */
    quantity: z.coerce.number().int().min(1).max(MAX_QUANTITY).nullish(),
    /** «گزینه‌ها»: other levels of the treatment offered to the patient (decisions/0307). */
    levels: rowLevelsSchema.default([]),
    /** «خدمات جانبی» planned with the row (decisions/0307). */
    extras: rowExtrasSchema.default([]),
});

const saveSchema = z.object({
    rows: z.array(rowSchema).max(MAX_PLAN_ROWS, `یک طرح درمان حداکثر ${MAX_PLAN_ROWS} ردیف دارد.`),
    discount: z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS).default(0),
    discount_reason: z.string().trim().max(200).nullish(),
});

/**
 * Save the patient's open plan (make it when there is none): the rows not started yet are replaced by `rows` in that
 * order (started rows stay as they are, whatever is sent for them), each priced from its treatment's level per unit
 * (unit price × its teeth or arches, decisions/0304), and the
 * package discount. A doctor saving it first is recorded as its writer. Result: the plan's (bundle's) id.
 * Errors: 404 another clinic's patient; 422 on `rows.<n>.<field>` (not a plan treatment, a bad doctor, level,
 * offered level or extra, tooth, teeth missing where the treatment asks for them, a second open orthodontic row), on
 * `discount` (above the general rows' patient part, or without `offers.manage`). A discount above the editor's cap is
 * saved waiting for approval (fileDiscount.ts, decisions/0307). Side effects: the bundle when new (audit
 * `bundle.opened`); audit `plan.saved`.
 */
export async function savePlan(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    // Another clinic's patient answers 404 before the body is read, so its form says nothing about the record.
    if (!patient) throw new HttpError(404);
    const i = parse(saveSchema, input);
    const services = await planServices(db(), clinicId);
    const clinicians = new Set((await clinicianList(clinicId)).map((c) => c.id));
    const errors: Record<string, string> = {};
    const planned = i.rows.map((r, n) => checkRow(r, n, services, clinicians, errors));
    oneOrthodontics(planned, errors);
    if (Object.keys(errors).length) throw new ValidationError(errors);
    if (i.discount && !user.can('offers.manage')) throw ValidationError.of('discount', 'ثبت تخفیف طرح درمان با کسی است که قیمت را با بیمار می‌گوید.');
    return transaction(async (tx) => {
        const bundleId = await openPlanOf(tx, user, patientId);
        const kept = await tx.selectFrom('treatment_plan_rows').select(['id', 'seq', 'patient_share', 'service_id', 'treatment_id', 'state', 'kind']).where('bundle_id', '=', bundleId).execute();
        // Started rows, and rows the patient put off or declined, are kept whatever is sent (a declined row is never
        // deleted, decisions/0305); a proposed or accepted row left out of `rows` was written by mistake and goes.
        const fixed = kept.filter((r) => r.treatment_id !== null || !OPEN_STATES.includes(r.state));
        const editable = await tx.selectFrom('treatment_plan_rows').select(['id', 'service_id', 'teeth', 'level', 'quantity', 'insurance', 'extras', 'state']).where('bundle_id', '=', bundleId).where('treatment_id', 'is', null).where('state', 'in', [...OPEN_STATES]).execute();
        const keep = new Set(i.rows.map((r) => r.id).filter((id): id is number => !!id && editable.some((e) => e.id === id)));
        await tx.deleteFrom('treatment_plan_rows').where('bundle_id', '=', bundleId).where('treatment_id', 'is', null).where('state', 'in', [...OPEN_STATES]).$if(keep.size > 0, (q) => q.where('id', 'not in', [...keep])).execute();
        let seq = fixed.reduce((m, r) => Math.max(m, r.seq), 0);
        // The package discount is the general rows': orthodontics keeps its own money (decisions/0307).
        const started = fixed.filter((r) => r.treatment_id !== null && r.kind === 'general');
        let patientTotal = started.reduce((s, r) => s + Number(r.patient_share), 0);
        for (const [n, r] of i.rows.entries()) {
            const p = planned[n];
            const id = r.id && keep.has(r.id) ? r.id : null;
            if (!p || (r.id && !id && fixed.some((f) => f.id === r.id))) continue;
            const values = { service_id: r.service_id, kind: p.kind, clinician_id: r.clinician_id ?? null, teeth: toJson(p.teeth), level: p.level, levels: p.levels.length ? toJson(p.levels) : null, extras: p.extras.length ? toJson(p.extras) : null, quantity: p.quantity, insurance: r.insurance ?? null, amount: p.amount, doctor_share: p.doctorShare, patient_share: p.amount, seq: ++seq };
            if (p.kind === 'general') patientTotal += p.amount;
            const before = editable.find((e) => e.id === id);
            if (before) await tx.updateTable('treatment_plan_rows').set({ ...values, ...(priceChanged(before, values) ? { state: 'proposed' } : {}) }).where('id', '=', before.id).execute();
            else await tx.insertInto('treatment_plan_rows').values({ ...values, clinic_id: clinicId, bundle_id: bundleId, origin: 'plan', state: 'proposed', created_by: user.id }).execute();
        }
        const overCap = i.discount ? await checkDiscount(user, i.discount, patientTotal, [...started.map((r) => r.service_id), ...planned.flatMap((p) => (p && p.kind === 'general' ? [p.serviceId] : []))]) : false;
        await tx.updateTable('treatment_bundles').set({ discount: i.discount, discount_reason: i.discount ? i.discount_reason || null : null, ...(await discountApproval(tx, bundleId, i.discount, overCap)) }).where('id', '=', bundleId).execute();
        await audit('plan.saved', { type: 'patient', id: patientId }, { bundle: bundleId, rows: i.rows.length, discount: i.discount }, tx);
        return bundleId;
    });
}

/**
 * One row added to the patient's open file from a session (decisions/0313, «ادامه با درمان دیگر»): the treatment, its
 * doctor and teeth, priced as a saved row is (the treatment's default level per unit), proposed, after every row the file
 * has (the order rules still place it, planOrder.ts). Inputs: the caller's transaction, the person, the patient, the row
 * and its state (`accepted` when the patient agreed in the chair). Result: the file's (bundle's) id and the row's id.
 * Throws ValidationError on `service_id`, `clinician_id`, `teeth` (as `savePlan`, without the `rows.<n>.` prefix), or
 * `service_id` for a second open orthodontic row. Side effects: the bundle when new (audit `bundle.opened`); audit
 * `plan.row_added`.
 */
export async function addFileRow(tx: Tx, user: AuthUser, patientId: number, row: { service_id: number; clinician_id: number | null; teeth: number[] }, state: 'proposed' | 'accepted'): Promise<{ bundleId: number; rowId: number }> {
    const clinicId = user.clinic!.clinicId;
    const errors: Record<string, string> = {};
    const p = checkRow({ service_id: row.service_id, clinician_id: row.clinician_id, teeth: row.teeth, levels: [], extras: [] }, 0, await planServices(tx, clinicId), new Set((await clinicianList(clinicId)).map((c) => c.id)), errors);
    if (!p || Object.keys(errors).length) throw new ValidationError(Object.fromEntries(Object.entries(errors).map(([k, m]) => [k.replace(/^rows\.0\./, ''), m])));
    const bundleId = await openPlanOf(tx, user, patientId);
    const rows = await tx.selectFrom('treatment_plan_rows').select(['seq', 'kind', 'treatment_id', 'state']).where('bundle_id', '=', bundleId).execute();
    if (p.kind === 'periodic' && rows.some((r) => r.kind === 'periodic' && r.treatment_id === null && OPEN_STATES.includes(r.state))) throw ValidationError.of('service_id', 'یک پرونده یک ردیف ارتودنسی دارد.');
    const seq = rows.reduce((m, r) => Math.max(m, r.seq), 0) + 1;
    const r = await tx.insertInto('treatment_plan_rows').values({ clinic_id: clinicId, bundle_id: bundleId, service_id: p.serviceId, kind: p.kind, clinician_id: row.clinician_id, teeth: toJson(p.teeth), level: p.level, quantity: p.quantity, insurance: null, amount: p.amount, doctor_share: p.doctorShare, patient_share: p.amount, seq, origin: 'session', state, created_by: user.id }).executeTakeFirstOrThrow();
    const rowId = Number(r.insertId);
    await audit('plan.row_added', { type: 'patient', id: patientId }, { bundle: bundleId, row: rowId, service: p.serviceId, state }, tx);
    return { bundleId, rowId };
}

/**
 * Whether a saved row's treatment, teeth, level, units or insurance choice changed: an accepted row whose price may
 * have moved goes back to «پیشنهادی», since the patient accepted another price (decisions/0305). Pure.
 */
function priceChanged(before: { service_id: number; teeth: unknown; level: string | null; quantity: number; insurance: string | null; extras: unknown }, after: { service_id: number; teeth: string; level: string | null; quantity: number; insurance: string | null; extras: string | null }): boolean {
    const extras = (json: unknown) => JSON.stringify(storedExtras(json));
    return before.service_id !== after.service_id || JSON.stringify(storedTeeth(before.teeth)) !== after.teeth || before.level !== after.level || before.quantity !== after.quantity || (before.insurance ?? null) !== after.insurance || extras(before.extras) !== extras(after.extras);
}

/**
 * At most one orthodontic row of a file is written at a time: one patient runs one orthodontic treatment, and its
 * own bundle, contract and instalments follow it (decisions/0307). Adds the error under `rows.<n>.service_id`.
 */
function oneOrthodontics(planned: Array<{ kind: RowKind } | null>, errors: Record<string, string>): void {
    const periodic = planned.flatMap((p, n) => (p?.kind === 'periodic' ? [n] : []));
    for (const n of periodic.slice(1)) errors[`rows.${n}.service_id`] = 'یک پرونده یک ردیف ارتودنسی دارد.';
}

/** A planned row checked against the plan's treatments: its price and share from the level, or errors under `rows.<n>`. */
function checkRow(r: z.infer<typeof rowSchema>, n: number, services: Array<PlanService & { def: Definition }>, clinicians: Set<number>, errors: Record<string, string>) {
    const s = services.find((x) => x.id === r.service_id);
    if (!s) {
        errors[`rows.${n}.service_id`] = 'این درمان در پروندهٔ درمان نمی‌آید (مشاوره جداست) یا فعال نیست.';
        return null;
    }
    if (r.clinician_id && !clinicians.has(r.clinician_id)) errors[`rows.${n}.clinician_id`] = 'پزشک انتخاب‌شده معتبر نیست.';
    const teeth = [...new Set(r.teeth)].sort((a, b) => a - b);
    if (teeth.some((t) => !FDI_TEETH.includes(t))) errors[`rows.${n}.teeth`] = 'شمارهٔ دندان معتبر نیست.';
    else if (s.needs_teeth && !teeth.length) errors[`rows.${n}.teeth`] = `دندان‌های «${s.name}» را بنویسید.`;
    if (r.level && !s.levels.some((l) => l.key === r.level)) errors[`rows.${n}.level`] = 'این سطح در این درمان نیست.';
    const options = optionErrors(s.def, r.levels, r.extras);
    for (const [k, m] of Object.entries(options)) errors[`rows.${n}.${k}`] = m;
    if (Object.keys(options).length) return null;
    const { level, amount, quantity, doctor_share } = filePriced(s.def, r.level ?? null, teeth, r.quantity, r.extras);
    // The chosen level is always one of those offered, so the patient's «گزینه‌ها» include it.
    const levels = r.levels.length ? [...new Set([...(level ? [level.key] : []), ...r.levels])] : [];
    return { serviceId: s.id, kind: s.kind, teeth, level: level?.key ?? null, levels, extras: r.extras, quantity, amount, doctorShare: doctor_share };
}

/**
 * Whether the package discount is above the editor's cap, as a percent of the general rows' patient part: the lowest
 * `pricing.discount_caps` among the plan's treatments (the owner has none), since the discount is spread over every
 * row and must not pass any treatment's own cap (it was the first row's alone; owner's review 2026-11-10,
 * decisions/0303). Above it, the discount waits for someone whose cap covers it, as an offer's did (decisions/0132;
 * merged into the file, decisions/0307: before, the plan refused it). Throws ValidationError on `discount` above the
 * patient's part.
 */
async function checkDiscount(user: AuthUser, discount: number, patientTotal: number, serviceIds: number[]): Promise<boolean> {
    if (discount > patientTotal) throw ValidationError.of('discount', 'تخفیف از سهم بیمار بیشتر است.');
    return patientTotal > 0 && (discount * 100) / patientTotal > (await capOf(user, serviceIds));
}


/**
 * The patient's open general bundle, made when there is none, with the patient row locked so two desks never open two
 * (as placeInBundle does). A doctor who writes it first is kept as its writer. Result: its id.
 */
async function openPlanOf(tx: Tx, user: AuthUser, patientId: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await tx.selectFrom('patients').select('id').where('id', '=', patientId).forUpdate().executeTakeFirst();
    const open = await tx.selectFrom('treatment_bundles').select(['id', 'written_by']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('kind', '=', 'general').where('status', '=', 'open').orderBy('id', 'desc').executeTakeFirst();
    const writer = user.clinic!.isClinician ? user.clinic!.staffId : null;
    if (open) {
        if (!open.written_by && writer) await tx.updateTable('treatment_bundles').set({ written_by: writer }).where('id', '=', open.id).execute();
        return open.id;
    }
    const r = await tx.insertInto('treatment_bundles').values({ clinic_id: clinicId, patient_id: patientId, kind: 'general', opened_on: localDate(), written_by: writer }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('bundle.opened', { type: 'patient', id: patientId }, { bundle: id, kind: 'general', plan: true }, tx);
    return id;
}
