/**
 * Treatment bundles («دور درمان», decisions/0199): the unit of the patient file. A bundle is one episode
 * of care, like an invoice with one or many items: each item is a treatment (patient_treatments), from
 * any doctor, between the bundle's start and close, with the bundle's own money and status.
 *
 * Rules it guarantees (owner's decisions 2026-11-01):
 * - an orthodontic (periodic) treatment is always a bundle of its own, closed when it ends;
 * - every other treatment joins the patient's one open general bundle, or opens a new one;
 * - reception closes a general bundle once every item is done or stopped with a reason; money still
 *   owed never blocks closing (decided by the development team under the owner's go 2026-11-01; to review);
 * - only a manager (`settings.manage`) reopens a closed bundle; a treatment added after closing opens a
 *   new bundle;
 * - the title is the clinic's own words, or by default the patient's name and the first day (a service
 *   name would mislead when a bundle mixes services, owner 2026-11-01).
 * A general bundle is the patient's treatment plan («طرح درمان», decisions/0298): its rows are treatments-to-be until
 * «شروع طرح» (treatments/plans.ts, planStart.ts); a bundle with rows not started yet cannot be closed.
 * Every change is audited `bundle.*`. It never touches another clinic's records and never deletes a bundle.
 */
import { db, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';
import { labWaits } from '../labwork/jobs.js';
import { UPCOMING } from '../scheduling/types.js';
import { versionGraph } from '../bpms/engine.js';
import { stageByKey } from '../bpms/graph.js';
import { planBlocked } from './planGates.js';

export type BundleKind = 'periodic' | 'general';

/** Orthodontics (but its consultation) runs as a periodic bundle of its own; everything else is general. */
export function bundleKindFor(service: { category: string; code: string }): BundleKind {
    return service.category === 'ortho' && service.code !== CONSULTATION_SERVICE ? 'periodic' : 'general';
}

/**
 * Put a just-started treatment in its bundle, inside startTreatment's transaction. Periodic: a new
 * bundle. General: the patient's open general bundle, or a new one. The patient row is locked so two
 * desks never open two general bundles at once. Result: the bundle id. Side effect: audit `bundle.opened`
 * when a bundle is created.
 */
export async function placeInBundle(tx: Tx, t: { clinicId: number; patientId: number; treatmentId: number; kind: BundleKind }): Promise<number> {
    await tx.selectFrom('patients').select('id').where('id', '=', t.patientId).forUpdate().executeTakeFirst();
    const open =
        t.kind === 'general'
            ? await tx.selectFrom('treatment_bundles').select('id').where('clinic_id', '=', t.clinicId).where('patient_id', '=', t.patientId).where('kind', '=', 'general').where('status', '=', 'open').orderBy('id', 'desc').executeTakeFirst()
            : undefined;
    let bundleId = open?.id;
    if (!bundleId) {
        const r = await tx
            .insertInto('treatment_bundles')
            .values({ clinic_id: t.clinicId, patient_id: t.patientId, kind: t.kind, opened_on: localDate(), source_treatment_id: t.kind === 'periodic' ? t.treatmentId : null })
            .executeTakeFirstOrThrow();
        bundleId = Number(r.insertId);
        await audit('bundle.opened', { type: 'patient', id: t.patientId }, { bundle: bundleId, kind: t.kind }, tx);
    }
    await tx.updateTable('patient_treatments').set({ bundle_id: bundleId }).where('id', '=', t.treatmentId).execute();
    return bundleId;
}

/** Close a periodic bundle when its one treatment ends (completed or stopped), in that transaction. */
export async function closeEndedPeriodic(tx: Tx, treatmentId: number): Promise<void> {
    const b = await tx.selectFrom('treatment_bundles').select(['id', 'patient_id']).where('source_treatment_id', '=', treatmentId).where('kind', '=', 'periodic').where('status', '=', 'open').executeTakeFirst();
    if (!b) return;
    await tx.updateTable('treatment_bundles').set({ status: 'closed', closed_at: new Date() }).where('id', '=', b.id).execute();
    await audit('bundle.closed', { type: 'patient', id: b.patient_id }, { bundle: b.id, automatic: true }, tx);
}

async function ownBundle(clinicId: number, bundleId: number) {
    const b = await db().selectFrom('treatment_bundles').selectAll().where('id', '=', bundleId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!b) throw new HttpError(404);
    return b;
}

const closeSchema = z.object({ note: z.string().trim().max(300).nullable().optional() });

/**
 * Close a general bundle. Errors: 404 for another clinic's bundle; a validation error on `bundle`
 * while an item is still active, or for a periodic bundle (it closes with its treatment). Side effect:
 * audit `bundle.closed`.
 */
export async function closeBundle(user: AuthUser, bundleId: number, input: unknown): Promise<void> {
    const b = await ownBundle(user.clinic!.clinicId, bundleId);
    const { note } = parse(closeSchema, input);
    if (b.kind === 'periodic') throw ValidationError.of('bundle', 'دورهٔ ارتودنسی با پایان یا توقف خود درمان بسته می‌شود.');
    if (b.status !== 'open') throw ValidationError.of('bundle', 'این دوره بسته است.');
    const active = await db().selectFrom('patient_treatments').select('id').where('bundle_id', '=', bundleId).where('status', '=', 'active').execute();
    if (active.length) throw ValidationError.of('bundle', 'هنوز درمانی در این دوره باز است؛ آن را به پایان برسانید یا با ذکر دلیل متوقف کنید.');
    // A row the patient put off or declined does not hold the file open (decisions/0305); a proposed or accepted one does.
    const planned = await db().selectFrom('treatment_plan_rows').select('id').where('bundle_id', '=', bundleId).where('treatment_id', 'is', null).where('state', 'in', ['proposed', 'accepted']).executeTakeFirst();
    if (planned) throw ValidationError.of('bundle', 'پروندهٔ درمان ردیف پیشنهادی یا پذیرفته دارد؛ آن را شروع کنید، «بعداً» یا «رد» بزنید.');
    await db().updateTable('treatment_bundles').set({ status: 'closed', closed_at: new Date(), closed_by: user.id, close_note: note || null }).where('id', '=', bundleId).execute();
    await audit('bundle.closed', { type: 'patient', id: b.patient_id }, { bundle: bundleId });
}

/**
 * Reopen a closed bundle (a manager's correction). Errors: 403 without `settings.manage`; a validation
 * error when the patient already has another open general bundle. Side effect: audit `bundle.reopened`.
 */
export async function reopenBundle(user: AuthUser, bundleId: number): Promise<void> {
    if (!user.can('settings.manage')) throw new HttpError(403);
    const b = await ownBundle(user.clinic!.clinicId, bundleId);
    if (b.status === 'open') return;
    if (b.kind === 'general') {
        const other = await db().selectFrom('treatment_bundles').select('id').where('clinic_id', '=', b.clinic_id).where('patient_id', '=', b.patient_id).where('kind', '=', 'general').where('status', '=', 'open').executeTakeFirst();
        if (other) throw ValidationError.of('bundle', 'بیمار دورهٔ باز دیگری دارد؛ هر بار یک دورهٔ عمومی باز است.');
    }
    await db().updateTable('treatment_bundles').set({ status: 'open', closed_at: null, closed_by: null }).where('id', '=', bundleId).execute();
    await audit('bundle.reopened', { type: 'patient', id: b.patient_id }, { bundle: bundleId });
}

const titleSchema = z.object({ title: z.string().trim().max(160).nullable().optional() });

/** Give a bundle the clinic's own title, or back to the default with an empty one. Side effect: audit `bundle.renamed`. */
export async function renameBundle(user: AuthUser, bundleId: number, input: unknown): Promise<void> {
    const b = await ownBundle(user.clinic!.clinicId, bundleId);
    const { title } = parse(titleSchema, input);
    await db().updateTable('treatment_bundles').set({ title: title || null }).where('id', '=', bundleId).execute();
    await audit('bundle.renamed', { type: 'patient', id: b.patient_id }, { bundle: bundleId });
}

/**
 * What a bundle card says about the next step. `no_visit` is a visit that can be booked now and is not (its open
 * stage, for the card's «نوبت بدهید»); `next_step` is the open step before any visit can be booked, e.g. the
 * contract (decisions/0295: the card used to warn «نوبت بعدی تعیین نشده» while no booking was possible yet).
 */
export type BundleState =
    | { code: 'closed'; day: string }
    | { code: 'next_visit'; day: string }
    | { code: 'lab'; due: string | null; late: boolean }
    | { code: 'no_visit'; stage_instance_id: number }
    | { code: 'next_step'; label: string | null }
    | { code: 'plan_draft'; rows: number }
    | { code: 'idle' };

/** One bundle as the patient page shows it. */
export interface BundleView {
    id: number;
    kind: BundleKind;
    /** The clinic's own title; null = the default (patient's name and `opened_on`). */
    title: string | null;
    status: 'open' | 'closed';
    opened_on: string;
    closed_on: string | null;
    treatment_ids: number[];
    /**
     * Money of this bundle's items, in rials: what was charged, what was paid, what is left, and what was agreed in
     * its instalment plans (`agreed`), which a plan waiting for the contract has not charged yet (decisions/0299).
     */
    money: { charged: number; paid: number; balance: number; agreed: number };
    state: BundleState;
    /** The treatment plan's rows (decisions/0298): how many, how many not started yet, and the plan's total; null for orthodontics. */
    plan: { rows: number; planned: number; total: number } | null;
}

/**
 * Every bundle of a patient, open ones first, then newest. Each with its items, money (ledger rows of
 * its treatments) and state: the next visit booked for one of its items, none booked while one waits,
 * work out at a dental lab, or closed. No side effects.
 */
export async function patientBundles(clinicId: number, patientId: number): Promise<BundleView[]> {
    const bundles = await db().selectFrom('treatment_bundles').selectAll().where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).orderBy('id', 'desc').execute();
    if (!bundles.length) return [];
    const ids = bundles.map((b) => b.id);
    const [items, money, visits] = await Promise.all([
        db().selectFrom('patient_treatments').select(['id', 'bundle_id', 'status']).where('bundle_id', 'in', ids).orderBy('id').execute(),
        db()
            .selectFrom('patient_ledger as l')
            .innerJoin('patient_treatments as t', 't.id', 'l.treatment_id')
            .select(['t.bundle_id', 'l.kind', 'l.amount', 'l.effect'])
            .where('l.clinic_id', '=', clinicId)
            .where('t.bundle_id', 'in', ids)
            .execute(),
        db()
            .selectFrom('appointments as a')
            .innerJoin('stage_instances as s', 's.id', 'a.stage_instance_id')
            .innerJoin('process_instances as i', 'i.id', 's.instance_id')
            .innerJoin('patient_treatments as t', 't.id', 'i.treatment_id')
            .select(['t.bundle_id', 'a.day'])
            .where('a.clinic_id', '=', clinicId)
            .where('a.patient_id', '=', patientId)
            .where('a.status', 'in', UPCOMING)
            .where('a.day', '>=', localDate())
            .orderBy('a.day')
            .execute(),
    ]);
    // «در انتظار لابراتوار» (decisions/0203): an item's work out at a dental lab.
    const waits = await labWaits(db(), clinicId, items.map((i) => i.id));
    const steps = await openSteps(clinicId, items.filter((i) => i.status === 'active').map((i) => i.id));
    const rows = await db().selectFrom('treatment_plan_rows').select(['bundle_id', 'treatment_id', 'amount', 'state']).where('bundle_id', 'in', ids).execute();
    const agreed = await agreedMoney(clinicId, ids, items);
    const views = bundles.map((b): BundleView => {
        const mine = items.filter((i) => i.bundle_id === b.id);
        const ledger = money.filter((m) => m.bundle_id === b.id);
        const charged = ledger.filter((r) => Number(r.effect) > 0).reduce((s, r) => s + Number(r.effect), 0);
        const paid = ledger.filter((r) => r.kind === 'payment').reduce((s, r) => s + Number(r.amount), 0);
        const next = visits.find((v) => v.bundle_id === b.id);
        const atLab = mine.find((i) => waits.has(i.id));
        const planRows = rows.filter((r) => r.bundle_id === b.id);
        const planned = planRows.filter((r) => r.treatment_id === null && (r.state === 'proposed' || r.state === 'accepted')).length;
        const due = atLab ? (waits.get(atLab.id) ?? null) : null;
        const state: BundleState =
            b.status === 'closed'
                ? { code: 'closed', day: localDate(b.closed_at ?? b.created_at) }
                : next
                  ? { code: 'next_visit', day: String(next.day) }
                  : atLab
                    ? { code: 'lab', due, late: !!due && due < localDate() }
                    : mine.some((i) => i.status === 'active')
                      ? waitingStep(steps.filter((x) => mine.some((i) => i.id === x.treatmentId)))
                      : planned
                        ? { code: 'plan_draft', rows: planned }
                        : { code: 'idle' };
        return {
            id: b.id,
            kind: b.kind as BundleKind,
            title: b.title,
            status: b.status as 'open' | 'closed',
            opened_on: String(b.opened_on),
            closed_on: b.closed_at ? localDate(b.closed_at) : null,
            treatment_ids: mine.map((i) => i.id),
            money: { charged, paid, balance: money.filter((m) => m.bundle_id === b.id).reduce((s, r) => s + Number(r.effect), 0), agreed: agreed.get(b.id) ?? 0 },
            state,
            plan: b.kind === 'general' ? { rows: planRows.length, planned, total: planRows.filter((r) => r.state !== 'declined' && r.state !== 'later').reduce((s, r) => s + Number(r.amount), 0) - Number(b.discount ?? 0) } : null,
        };
    });
    return views.sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === 'open' ? -1 : 1));
}

/**
 * What each bundle's instalment plans agreed, in rials, by bundle id: a plan made with «شروع درمان» or «شروع طرح»
 * that waits for the contract charges nothing yet, so the card used to say «هزینه ۰» beside a 45,000,000 invoice
 * (e2e baseline, decisions/0299). Cancelled plans do not count. No side effects.
 */
async function agreedMoney(clinicId: number, bundleIds: number[], items: Array<{ id: number; bundle_id: number | null }>): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    const treatmentIds = items.map((i) => i.id);
    const plans = await db()
        .selectFrom('payment_plans')
        .select(['bundle_id', 'treatment_id', 'total'])
        .where('clinic_id', '=', clinicId)
        .where('status', '!=', 'cancelled')
        .where((eb) => eb.or([eb('bundle_id', 'in', bundleIds), ...(treatmentIds.length ? [eb('treatment_id', 'in', treatmentIds)] : [])]))
        .execute();
    for (const p of plans) {
        const bundle = p.bundle_id ?? items.find((i) => i.id === p.treatment_id)?.bundle_id ?? null;
        if (bundle) out.set(bundle, (out.get(bundle) ?? 0) + Number(p.total));
    }
    return out;
}

/** An open stage of a treatment, oldest first: whether it is a visit to book and has none open yet. */
interface OpenStep { treatmentId: number; stageInstanceId: number; label: string; bookable: boolean }

/** The open stages of these treatments' running processes, with their kind read from each version's graph. */
async function openSteps(clinicId: number, treatmentIds: number[]): Promise<OpenStep[]> {
    if (!treatmentIds.length) return [];
    const rows = await db()
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as p', 'p.id', 's.instance_id')
        .select(['s.id', 's.stage_key', 'p.treatment_id', 'p.process_version_id'])
        .select((eb) => eb.exists(eb.selectFrom('appointments as a').select('a.id').whereRef('a.stage_instance_id', '=', 's.id').where('a.status', 'in', [...UPCOMING, 'checked_in'])).as('has_visit'))
        .where('s.clinic_id', '=', clinicId)
        .where('s.status', '=', 'active')
        .where('p.status', '=', 'active')
        .where('p.treatment_id', 'in', treatmentIds)
        .orderBy('s.id')
        .execute();
    const steps: OpenStep[] = [];
    for (const r of rows) {
        const stage = stageByKey(await versionGraph(r.process_version_id), r.stage_key);
        // A plan's row waiting for its predecessor is not a visit to book yet (decisions/0298).
        const bookable = stage?.kind === 'appointment' && !r.has_visit && !(await planBlocked(db(), r.treatment_id, stage));
        steps.push({ treatmentId: r.treatment_id!, stageInstanceId: r.id, label: stage?.label ?? r.stage_key, bookable });
    }
    return steps;
}

/** A bookable visit is the warning with its stage; else the first open step, said neutrally. Pure. */
function waitingStep(steps: OpenStep[]): BundleState {
    const book = steps.find((x) => x.bookable);
    return book ? { code: 'no_visit', stage_instance_id: book.stageInstanceId } : { code: 'next_step', label: steps[0]?.label ?? null };
}
