/**
 * One readiness check for every treatment (decisions/0241, made the only one by decisions/0301): «آمادگی درمان‌ها»
 * on «درمان‌ها» and «کمبودها» on a treatment's page both read `treatmentReadiness`, so the page can never say «این
 * درمان کامل است» while the table shows a grey dot (the review of 2026-11-09).
 *
 * Rules it guarantees:
 * - every cell and gap is computed from the same records the treatment page reads (definition, own visits, the
 *   doctors' lists, the path, contract layers, coverage, fee rules, stock rules and default brands, lab works,
 *   conditions, advice), never from a stored flag;
 * - a cell is `ok`, `none`, `na` (the treatment has no such part, e.g. no lab work) or `warn` (the saved draft would
 *   change it on publish, either way);
 * - gaps are said in words with the page address that fixes them; a `required` gap keeps the treatment from being
 *   «آماده» (price of every level, sessions, a doctor, a published path, its lab works' lab and session, and being
 *   published); the rest (fee, insurance, materials, advice) are notes a clinic may leave (decided by the build
 *   thread under the owner's go 2026-11-09; to review);
 * - gaps read what the page edits: the draft when there is one, else the published version;
 * - the whole table is a handful of set-based reads, never one query per treatment.
 * Never: read another clinic's records, or change anything.
 */
import { db } from '../../db/index.js';
import { clinicCoverage, nearestCoverage } from '../payments/coverage.js';
import { feeRulesOf } from '../payments/treatmentFees.js';
import { categoryTree, chainFrom, type CategoryNode } from './categories.js';
import { START } from './conditions.js';
import { clinicLayers, pickLayer, type EffectiveLayer } from './contractLayers.js';
import type { Definition } from './definition.js';
import { visitSessions } from './sessionShape.js';
import { readDefinition } from './store.js';

/** A section of the treatment page the table has a column for. */
export type Section = 'price' | 'visits' | 'doctors' | 'fee' | 'process' | 'contract' | 'insurance' | 'materials' | 'lab' | 'conditions' | 'advice';
export const SECTIONS: Section[] = ['price', 'visits', 'doctors', 'fee', 'process', 'contract', 'insurance', 'materials', 'lab', 'conditions', 'advice'];
/** The sections a treatment must have before it is «آماده». */
export const REQUIRED: ReadonlySet<Section> = new Set<Section>(['price', 'visits', 'doctors', 'process', 'contract', 'lab', 'conditions']);

/** How a section stands: set up, changed by an unpublished draft, missing, or not part of this treatment. */
export type Cell = 'ok' | 'warn' | 'none' | 'na';

/** One thing a treatment lacks, in words, with the treatment page's address that fixes it (Edit.tsx `placeOf`). */
export interface Gap { section: Section | 'publish'; at: string; text: string; required: boolean }

/** One treatment's row: its name, its place in the tree from the top down, a cell per section and its gaps. */
export interface ReadinessRow { id: number; name: string; category_path: string[]; published: boolean; ready: boolean; cells: Record<Section, Cell>; gaps: Gap[] }

/** What the clinic holds, read once for every row. */
interface ClinicFacts {
    tree: CategoryNode[];
    ownTypes: Map<number, number[]>;
    typeCodes: Set<string>;
    doctorLists: Array<Set<number> | null>;
    publishedProcesses: Set<string>;
    layers: Awaited<ReturnType<typeof clinicLayers>>;
    coverage: Awaited<ReturnType<typeof clinicCoverage>>;
    activeInsurers: number[];
    materialTargets: Set<string>;
    feeTargets: Set<string>;
    kitTypes: Set<number>;
    ruleActions: Set<string>;
    advice: Map<number, number>;
}

/**
 * A price counts once every way to start is priced: each level has an amount, or, without levels, the base does.
 * A level at 0 would start a patient's treatment at 0 rials (decisions/0295). Pure.
 */
export const hasPrice = (d: Definition): boolean => (d.pricing.levels.length ? d.pricing.levels.every((l) => l.amount > 0) : d.pricing.base > 0);

/** The price's gaps in words: each unpriced level, or the base. Pure. */
export function priceGaps(d: Definition): string[] {
    if (d.pricing.levels.length) return d.pricing.levels.filter((l) => l.amount <= 0).map((l) => `سطح «${l.label}» قیمت ندارد؛ با این سطح درمان با صفر ریال شروع می‌شود.`);
    return d.pricing.base > 0 ? [] : ['قیمت ندارد؛ درمان با صفر ریال شروع می‌شود.'];
}

/** Sessions count when the treatment has a session list, else (before decisions/0296) an own or listed visit. Pure. */
function hasSessions(d: Definition, own: number[], codes: Set<string>): boolean {
    if (d.sessions) return visitSessions(d.sessions).length > 0;
    return own.length > 0 || (d.appointment_types ?? []).some((c) => codes.has(c));
}

/**
 * Who does the treatment: a doctor with no list takes every type (decisions/0194); with own types, at least
 * one list must hold one of them. Without own types nothing restricts booking, so it is set up. Pure.
 */
function hasDoctor(own: number[], lists: Array<Set<number> | null>): boolean {
    if (!lists.length) return false;
    if (!own.length) return true;
    return lists.some((l) => l === null || own.some((t) => l.has(t)));
}

/** A lab work's gaps: no lab chosen, or ordered after no session. Pure. */
export function labGaps(d: Definition): string[] {
    if (!d.lab?.enabled) return [];
    if (!d.lab.works.length) return ['«این درمان کار لابراتواری دارد» روشن است ولی کاری تعریف نشده.'];
    return d.lab.works.flatMap((w) => [
        ...(w.lab_id ? [] : [`کار «${w.name}» لابراتوار ندارد؛ خودکار ساخته نمی‌شود.`]),
        ...(w.order_after.length ? [] : [`کار «${w.name}» بعد از هیچ جلسه‌ای سفارش داده نمی‌شود.`]),
    ]);
}

/** Own conditions that wait for a session the list no longer has. Pure. */
export function conditionGaps(d: Definition): string[] {
    const visits = new Set(visitSessions(d.sessions ?? []).map((s) => s.visit));
    return (d.conditions?.add ?? []).filter((c) => c.before !== START && !visits.has(c.before)).map(() => 'شرطی پیش از جلسه‌ای است که دیگر در فهرست نیست.');
}

/** Whether a price item gives the doctor a default share. Pure. */
const hasShare = (d: Definition) => [...d.pricing.levels, ...d.pricing.extras].some((i) => i.doctor_share.percent > 0 || i.doctor_share.fixed > 0);

/** Whether any price item takes stock of its own. Pure. */
const hasLevelMaterials = (d: Definition) => [...d.pricing.levels, ...d.pricing.extras].some((i) => i.materials.length > 0);

/** The published definition's cell, or `warn` when the saved draft would publish a different one. Pure. */
function withDraft(published: Definition | null, draft: Definition | null, cell: (d: Definition | null) => Cell): Cell {
    const now = cell(published);
    if (!draft) return now;
    return cell(draft) === now ? now : 'warn';
}

/** A treatment as the table reads it. */
interface ServiceFacts { id: number; name: string; category_id: number | null; published: Definition | null; draft: Definition | null }

/** One treatment's cells and gaps from the clinic's facts. Pure. */
function rowOf(s: ServiceFacts, facts: ClinicFacts): ReadinessRow {
    const own = facts.ownTypes.get(s.id) ?? [];
    const chain = chainFrom(facts.tree, s.category_id);
    const edited = s.draft ?? s.published;
    const fee = (d: Definition | null): Cell => (d && hasShare(d)) || [`service:${s.id}`, ...chain.map((c) => `category:${c}`)].some((k) => facts.feeTargets.has(k)) ? 'ok' : 'none';
    const materials = (d: Definition | null): Cell =>
        (d && hasLevelMaterials(d)) || own.some((t) => facts.kitTypes.has(t)) || (d?.own_actions ?? []).some((a) => facts.ruleActions.has(a.code)) || [`service:${s.id}`, ...chain.map((c) => `category:${c}`)].some((k) => facts.materialTargets.has(k)) ? 'ok' : 'none';
    const cells: Record<Section, Cell> = {
        price: withDraft(s.published, s.draft, (d) => (d && hasPrice(d) ? 'ok' : 'none')),
        visits: withDraft(s.published, s.draft, (d) => (d && hasSessions(d, own, facts.typeCodes) ? 'ok' : 'none')),
        doctors: hasDoctor(own, facts.doctorLists) ? 'ok' : 'none',
        fee: withDraft(s.published, s.draft, fee),
        process: withDraft(s.published, s.draft, (d) => (d && facts.publishedProcesses.has(d.process) ? 'ok' : 'none')),
        contract: contractCell(pickLayer(facts.layers, 'contract', s, facts.tree)),
        insurance: insuranceCell(s.id, chain, facts),
        materials: withDraft(s.published, s.draft, materials),
        lab: withDraft(s.published, s.draft, (d) => (!d?.lab?.enabled ? 'na' : labGaps(d).length ? 'none' : 'ok')),
        conditions: withDraft(s.published, s.draft, (d) => (d && conditionGaps(d).length ? 'none' : 'ok')),
        advice: (facts.advice.get(s.id) ?? 0) > 0 ? 'ok' : 'none',
    };
    const gaps: Gap[] = [];
    const add = (section: Gap['section'], at: string, text: string, required = REQUIRED.has(section as Section)) => gaps.push({ section, at, text, required });
    if (!s.published) add('publish', 'publish', 'هنوز منتشر نشده؛ تا «انتشار»، برای بیمار شروع نمی‌شود.', true);
    if (edited) {
        for (const t of priceGaps(edited)) add('price', 'about', t);
        if (!hasSessions(edited, own, facts.typeCodes)) add('visits', 'sessions', 'جلسه‌ای ندارد؛ برایش نوبت گرفته نمی‌شود.');
        for (const t of labGaps(edited)) add('lab', 'lab', t);
        for (const t of conditionGaps(edited)) add('conditions', 'conditions', t);
    }
    if (cells.doctors === 'none') add('doctors', 'team', 'هیچ پزشکی این درمان را انجام نمی‌دهد.');
    if (!edited || !facts.publishedProcesses.has(edited.process)) add('process', 'path', 'مسیر درمان منتشرشده ندارد.');
    if (cells.fee === 'none') add('fee', 'fees', 'دستمزد پزشک برای این درمان تعیین نشده؛ قانون پایهٔ کارکرد هر پزشک به کار می‌رود.');
    if (cells.insurance === 'none') add('insurance', 'insurance', 'بیمه‌ای این درمان را پوشش نمی‌دهد.');
    if (cells.materials === 'none' && own.length) add('materials', 'materials', 'کم شدن خودکار از انبار موادی برای این درمان تعریف نشده.');
    if (cells.advice === 'none') add('advice', 'advice', 'توصیه‌ای برای بیمار ندارد.');
    return {
        id: s.id,
        name: s.name,
        category_path: facts.tree.find((c) => c.id === s.category_id)?.path ?? [],
        published: !!s.published,
        ready: !gaps.some((g) => g.required),
        cells,
        gaps,
    };
}

/**
 * Every active treatment's row, in the tree's order (its category's path, then the treatment's sort and name);
 * inactive treatments are left out (not offered, so their gaps are nobody's task). With `serviceId`, only that
 * treatment's row, active or not (its page). Throws nothing of its own. No side effects.
 */
export async function treatmentReadiness(clinicId: number, opts: { serviceId?: number } = {}): Promise<ReadinessRow[]> {
    const [services, facts] = await Promise.all([readServices(clinicId, opts.serviceId), readFacts(clinicId)]);
    return services.map((s) => rowOf(s, facts));
}

/**
 * A contract always prints: the nearest switched-on layer, else the clinic's general wording (decisions/0230),
 * so the cell is `ok` either way (the brief of 2026-11-07).
 */
const contractCell = (layer: EffectiveLayer): Cell => (layer.clauses || layer.source.scope === 'clinic' ? 'ok' : 'none');

/** Covered when at least one active insurer's nearest row covers it; `none` with no active insurer. Pure over the facts. */
function insuranceCell(serviceId: number, chain: number[], facts: ClinicFacts): Cell {
    if (!facts.activeInsurers.length) return 'none';
    return facts.activeInsurers.some((i) => nearestCoverage(facts.coverage, i, serviceId, chain)?.covered) ? 'ok' : 'none';
}

/** The active treatments (or the one asked for) with their published and draft definitions, in the tree's order. */
async function readServices(clinicId: number, serviceId?: number): Promise<ServiceFacts[]> {
    let q = db()
        .selectFrom('services as s')
        .leftJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 's.name', 's.category_id', 'v.definition'])
        .where('s.clinic_id', '=', clinicId)
        .orderBy('s.sort')
        .orderBy('s.name');
    q = serviceId === undefined ? q.where('s.is_active', '=', 1) : q.where('s.id', '=', serviceId);
    let drafts = db().selectFrom('service_versions').select(['service_id', 'definition']).where('clinic_id', '=', clinicId).where('status', '=', 'draft');
    if (serviceId !== undefined) drafts = drafts.where('service_id', '=', serviceId);
    const [rows, draftRows] = await Promise.all([q.execute(), drafts.execute()]);
    const draftOf = new Map(draftRows.map((d) => [d.service_id, readDefinition(d.definition)]));
    return rows.map((r) => ({ id: r.id, name: r.name, category_id: r.category_id, published: r.definition ? readDefinition(r.definition) : null, draft: draftOf.get(r.id) ?? null }));
}

/** Everything the cells compare against, in one round of reads. */
async function readFacts(clinicId: number): Promise<ClinicFacts> {
    const [tree, types, doctors, lists, processes, layers, coverage, insurers, materials, fees, rules, advice] = await Promise.all([
        categoryTree(clinicId),
        db().selectFrom('appointment_types').select(['id', 'code', 'service_id']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).execute(),
        db().selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('is_active', '=', 1).execute(),
        db().selectFrom('clinician_types').select(['staff_id', 'appointment_type_id']).where('clinic_id', '=', clinicId).execute(),
        db().selectFrom('process_definitions').select('code').where('clinic_id', '=', clinicId).where('current_version_id', 'is not', null).execute(),
        clinicLayers(clinicId),
        clinicCoverage(clinicId),
        db().selectFrom('insurers').select('id').where('clinic_id', '=', clinicId).where('is_active', '=', 1).execute(),
        db().selectFrom('material_defaults').select(['target', 'target_id']).where('clinic_id', '=', clinicId).where('target', '!=', 'all').execute(),
        feeRulesOf(clinicId),
        db().selectFrom('usage_rules').select(['source', 'action_code', 'appointment_type_id']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).execute(),
        db().selectFrom('treatment_advice').select(['service_id', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).groupBy('service_id').execute(),
    ]);
    const ownTypes = new Map<number, number[]>();
    for (const t of types) if (t.service_id !== null) ownTypes.set(t.service_id, [...(ownTypes.get(t.service_id) ?? []), t.id]);
    const byDoctor = new Map<number, Set<number>>();
    for (const l of lists) byDoctor.set(l.staff_id, (byDoctor.get(l.staff_id) ?? new Set()).add(l.appointment_type_id));
    return {
        tree,
        ownTypes,
        typeCodes: new Set(types.map((t) => t.code)),
        doctorLists: doctors.map((d) => byDoctor.get(d.id) ?? null),
        publishedProcesses: new Set(processes.map((p) => p.code)),
        layers,
        coverage,
        activeInsurers: insurers.map((i) => i.id),
        materialTargets: new Set(materials.map((m) => `${m.target}:${m.target_id}`)),
        feeTargets: new Set(fees.map((f) => `${f.target}:${f.target_id}`)),
        kitTypes: new Set(rules.filter((r) => r.source === 'kit' && r.appointment_type_id !== null).map((r) => r.appointment_type_id!)),
        ruleActions: new Set(rules.filter((r) => r.source === 'action' && r.action_code).map((r) => r.action_code!)),
        advice: new Map(advice.map((a) => [a.service_id, Number(a.n)])),
    };
}
