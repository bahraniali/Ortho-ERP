/**
 * «درمان همراه» (decisions/0312, owner's go 2026-11-11: «فتوگرافی یک نوبته اما جدا از کار ارتودنتیست. حساب جدای خودشو
 * داره. انجام دهنده جدا داره. حالا در روند ابتدا و انتهای ارتودنسی باید بیاد»; and the doctor who adds a scaling in the
 * middle of a treatment). A treatment's path may start another treatment for the patient: a «درمان همراه» stage of its
 * session list, or the doctor's «افزودن به مسیر این بیمار» (pathChange.ts). The companion is an ordinary treatment of
 * its own: own price, account, instalment plan, provider, process and row in the patient's file.
 *
 * Rules it guarantees:
 * - one companion per stage visit (`parent_stage_instance_id` is unique), so a stage entered twice starts it once;
 * - two levels (decisions/0319, owner's go 2026-11-12: «دو سطح، بدون حلقه»): a companion's own «درمان همراه» stages
 *   start theirs, whose own start nothing; and never a treatment already in the chain (a photography that links back
 *   to orthodontics would never end);
 * - «اگر پزشک گفت» (`maybe`): started only by the doctor's «شروع شود» on its stage (bpms/engine.ts), so nothing is
 *   charged for a companion the doctor passes by;
 * - priced at the default level of its current version, one unit, unless `included` («رایگان، جزو همین درمان»):
 *   then at nothing, with no instalment plan and in no contract part (owner's go 2026-11-11: an annex only when it
 *   has a price);
 * - the insurer's cover applies as at any start, except where the patient's choice above the tariff would be needed:
 *   nobody is at the desk to ask, so it starts without insurance (decided by the development team under the owner's go
 *   2026-11-11; to review); a priced companion is one cash instalment, waiting for the contract when the clinic's
 *   policy says so;
 * - its provider is the one doctor (or provider) allowed for its visits, else nobody yet: reception picks at booking;
 * - `wait` («منتظر بماند») makes every appointment stage of the parent wait for it (`linked:<id>`, overridable as a
 *   clinical rule, like the plan's order of decisions/0298): the graph is not changed, so a stage passed with a reason
 *   or a companion stopped frees the parent at once; when it ends, the parent's open visits get reception's booking task.
 * Never: start a companion from another clinic's treatment, change the parent's money, or book a visit by itself.
 */
import type { Conn, Tx } from '../../db/index.js';
import { localDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import { stageByKey, type Stage } from '../bpms/graph.js';
import { versionGraph } from '../bpms/engine.js';
import { choiceRequired } from '../payments/insuranceChoice.js';
import { patientCover } from '../payments/patientCover.js';
import { chargeAfterContract } from '../payments/contractCharge.js';
import { cleanFormData } from '../services/definition.js';
import { defaultLevel } from '../services/pricing.js';
import { coverTreatment, insertTreatment, launchTreatment, planTitle, readDefinition, startPlan } from '../services/store.js';
import { treatmentDoctors } from '../services/treatmentDoctors.js';
import { pricedAt } from '../services/unitPrice.js';
import { createTask } from '../tasks/tasks.js';
import { bookingTaskRef } from '../bpms/advance.js';
import { recordSingleRow } from './planRows.js';

type Prerequisite = Stage['prerequisites'][number];

/** What starts a companion: the treatment's code, whether the parent waits for it, and whether it is free. */
export interface LinkSpec { service: string; wait: boolean; included: boolean }

/** The fact a parent's visit reads while it waits for a companion: true once the companion is no longer running. */
export const linkedFact = (treatmentId: number): string => `linked:${treatmentId}`;

/** Where a companion comes from: the parent treatment and, for a «درمان همراه» stage, its stage visit. */
export interface LinkOrigin { clinicId: number; patientId: number; parentTreatmentId: number; stageInstanceId: number | null; actor: number | null }

/**
 * Start the companion treatment in the caller's transaction (see the module's rules). Result: the companion's id, the
 * existing one when this stage visit already started it, or null when nothing was started (the parent is itself a
 * companion; or the treatment is not active or has no running path, when reception gets a task saying so).
 * Errors: none of its own; the start's own (a team pick) would roll the caller back. Side effects: the treatment, its
 * cover, claim, instalment plan and charge (or pre-invoice), its row in the file, its process's first stage; audit
 * `treatment.started` and `treatment.linked`.
 */
export async function startLinkedTreatment(tx: Tx, from: LinkOrigin, link: LinkSpec): Promise<number | null> {
    if (from.stageInstanceId) {
        const done = await tx.selectFrom('patient_treatments').select('id').where('parent_stage_instance_id', '=', from.stageInstanceId).executeTakeFirst();
        if (done) return done.id;
    }
    const parent = await tx.selectFrom('patient_treatments').select(['id', 'parent_treatment_id', 'created_by']).where('id', '=', from.parentTreatmentId).where('clinic_id', '=', from.clinicId).executeTakeFirst();
    if (!parent) return null;
    const chain = await ancestry(tx, parent.id);
    if (chain.length > MAX_LEVELS) return null;
    const service = await tx.selectFrom('services').select(['id', 'code', 'name', 'category', 'current_version_id']).where('clinic_id', '=', from.clinicId).where('code', '=', link.service).where('is_active', '=', 1).executeTakeFirst();
    if (service && chain.some((t) => t.service_id === service.id)) return null;
    const version = service?.current_version_id ? await tx.selectFrom('service_versions').select('definition').where('id', '=', service.current_version_id).executeTakeFirst() : undefined;
    const def = version ? readDefinition(version.definition) : null;
    const proc = def ? await tx.selectFrom('process_definitions').select('current_version_id').where('clinic_id', '=', from.clinicId).where('code', '=', def.process).executeTakeFirst() : undefined;
    if (!service || !def || !proc?.current_version_id) {
        await cannotStart(tx, from, link.service);
        return null;
    }
    const actor = from.actor ?? parent.created_by ?? (await ownerOf(tx, from.clinicId));
    const starter = { clinicId: from.clinicId, userId: actor };
    const level = defaultLevel(def.pricing);
    const priced = pricedAt(def.pricing, level, 1);
    // Its own questions are answered at its own visit: nothing was asked at the stage that started it.
    const { data } = cleanFormData(def, {});
    const treatmentId = await insertTreatment(tx, starter, from.patientId, { service, versionId: service.current_version_id!, def, data, teeth: [], quantity: priced.quantity, clinicianId: await soleProvider(from.clinicId, service.id), bundleId: null });
    await tx.updateTable('patient_treatments').set({ parent_treatment_id: parent.id, parent_stage_instance_id: from.stageInstanceId, holds_parent: link.wait ? 1 : 0 }).where('id', '=', treatmentId).execute();
    const total = link.included ? 0 : priced.amount;
    const cover = total > 0 ? await chargeCompanion(tx, { ...from, treatmentId, serviceId: service.id, actor }, { total, level: level?.key ?? null, title: planTitle(service.name, def, level?.key ?? null) }) : null;
    await recordSingleRow(tx, { clinicId: from.clinicId, treatmentId, total, level: level?.key ?? null, cover, userId: actor, contract: total > 0 });
    await launchTreatment(tx, starter, from.patientId, { treatmentId, service, processVersionId: proc.current_version_id });
    await audit('treatment.linked', { type: 'treatment', id: treatmentId }, { parent: parent.id, stage: from.stageInstanceId, service: service.id, wait: link.wait, included: link.included }, tx);
    return treatmentId;
}

/** Companions under companions: a treatment, its companion and that one's companion, never deeper (decisions/0319). */
const MAX_LEVELS = 2;

/** A treatment and the treatments above it, nearest first (the parent, its parent…). No side effects. */
async function ancestry(conn: Conn, treatmentId: number): Promise<Array<{ id: number; service_id: number }>> {
    const out: Array<{ id: number; service_id: number }> = [];
    let id: number | null = treatmentId;
    while (id && out.length <= MAX_LEVELS + 1) {
        const t: { id: number; service_id: number; parent_treatment_id: number | null } | undefined = await conn.selectFrom('patient_treatments').select(['id', 'service_id', 'parent_treatment_id']).where('id', '=', id).executeTakeFirst();
        if (!t) break;
        out.push({ id: t.id, service_id: t.service_id });
        id = t.parent_treatment_id;
    }
    return out;
}

/**
 * A priced companion's money, as a single start of it would write: the insurer's cover (without insurance where the
 * patient's choice would be needed), then one cash instalment for the patient's part. Result: the cover frozen, or null.
 */
async function chargeCompanion(tx: Tx, t: LinkOrigin & { treatmentId: number; serviceId: number; actor: number | null }, p: { total: number; level: string | null; title: string }) {
    const awaitingContract = await chargeAfterContract(t.clinicId, t.serviceId);
    const available = await patientCover(tx, t.clinicId, t.patientId, t.serviceId, p.total, p.level, null, { quantity: 1 });
    if (!t.actor) return null;
    const cover = await coverTreatment(tx, { clinicId: t.clinicId, patientId: t.patientId, treatmentId: t.treatmentId, serviceId: t.serviceId, actor: t.actor }, { total: p.total, level: p.level, quantity: 1, insurance: choiceRequired(available) ? 'without' : null, insurerId: null }, awaitingContract);
    const patientTotal = cover ? cover.split.franchise + cover.split.remainder : p.total;
    if (patientTotal > 0) {
        await startPlan(tx, { clinicId: t.clinicId, patientId: t.patientId, userId: t.actor, treatmentId: t.treatmentId }, { title: p.title, total: patientTotal, split: 'count', count: 1, down_payment: 0, first_due_on: localDate() }, awaitingContract);
    }
    return cover;
}

/**
 * Whose name the money is written in when the worker moved the path on (a wait stage ended) and the parent has no
 * starter on record (an imported treatment): the clinic's first active manager. Null only for a clinic with none.
 */
async function ownerOf(tx: Tx, clinicId: number): Promise<number | null> {
    return (await tx.selectFrom('staff').select('user_id').where('clinic_id', '=', clinicId).where('role', '=', 'owner').where('is_active', '=', 1).orderBy('id').executeTakeFirst())?.user_id ?? null;
}

/** The provider a companion starts with: the one active provider allowed for its visits, else none (picked at booking). */
async function soleProvider(clinicId: number, serviceId: number): Promise<number | null> {
    const { doctors } = await treatmentDoctors(clinicId, serviceId);
    const named = doctors.filter((d) => d.allowed === 'yes' || d.allowed === 'partial');
    const pool = named.length ? named : doctors.filter((d) => d.allowed === 'all');
    return pool.length === 1 ? pool[0].id : null;
}

/** Reception's task when a companion cannot start: its treatment is switched off or has no running path. */
async function cannotStart(tx: Tx, from: LinkOrigin, code: string): Promise<void> {
    await createTask({ clinicId: from.clinicId, patientId: from.patientId, role: 'reception', source: 'process', sourceRef: `linked:${from.parentTreatmentId}:${code}`, title: 'درمان همراه شروع نشد', body: `درمان همراه «${code}» در مطب فعال نیست یا مسیرش منتشر نشده است. آن را فعال کنید و برای بیمار از «درمان جدید» شروع کنید.`, link: `/patients/${from.patientId}?tab=t${from.parentTreatmentId}` }, tx);
}

/** The running companions a treatment's visits wait for, oldest first. No side effects. */
export async function heldBy(conn: Conn, treatmentId: number): Promise<Array<{ id: number; name: string }>> {
    return conn
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['t.id', 's.name'])
        .where('t.parent_treatment_id', '=', treatmentId)
        .where('t.holds_parent', '=', 1)
        .where('t.status', '=', 'active')
        .orderBy('t.id')
        .execute();
}

/** The gates a running companion puts on this treatment's appointment stages: «منتظر <درمان>», one each. No side effects. */
export async function linkedPrerequisites(conn: Conn, treatmentId: number | null, stage: Stage): Promise<Prerequisite[]> {
    if (!treatmentId || stage.kind !== 'appointment') return [];
    return (await heldBy(conn, treatmentId)).map((c) => ({ label: `منتظر ${c.name}`, when: { fact: linkedFact(c.id), op: 'eq' as const, value: true }, mode: 'block' as const, override: 'clinical' as const }));
}

/** `linked:<id>` of each companion that holds this treatment: true once it is no longer running. No side effects. */
export async function linkedFacts(conn: Conn, treatmentId: number): Promise<Record<string, boolean>> {
    const rows = await conn.selectFrom('patient_treatments').select(['id', 'status']).where('parent_treatment_id', '=', treatmentId).where('holds_parent', '=', 1).execute();
    return Object.fromEntries(rows.map((r) => [linkedFact(r.id), r.status !== 'active']));
}

/**
 * A companion just ended (completed or stopped): when the parent no longer waits for any companion, each of its open
 * appointment stages with no visit booked gets reception's booking task (`stage:<sid>:book`, as after the advance).
 * Safe to repeat. Side effect: the tasks.
 */
export async function freeParent(tx: Tx, companionId: number): Promise<void> {
    const c = await tx.selectFrom('patient_treatments').select(['parent_treatment_id', 'holds_parent', 'clinic_id', 'patient_id']).where('id', '=', companionId).executeTakeFirst();
    if (!c?.parent_treatment_id || !c.holds_parent || (await heldBy(tx, c.parent_treatment_id)).length) return;
    const open = await tx
        .selectFrom('stage_instances as si')
        .innerJoin('process_instances as pi', 'pi.id', 'si.instance_id')
        .select(['si.id', 'si.stage_key', 'pi.process_version_id'])
        .where('pi.treatment_id', '=', c.parent_treatment_id)
        .where('pi.status', '=', 'active')
        .where('si.status', '=', 'active')
        .where(({ not, exists, selectFrom }) => not(exists(selectFrom('appointments as a').select('a.id').whereRef('a.stage_instance_id', '=', 'si.id').where('a.status', 'in', ['confirmed', 'pending_payment', 'checked_in']))))
        .execute();
    const parentName = (await tx.selectFrom('patient_treatments as t').innerJoin('services as s', 's.id', 't.service_id').select('s.name').where('t.id', '=', c.parent_treatment_id).executeTakeFirst())?.name ?? 'درمان';
    for (const s of open) {
        if (stageByKey(await versionGraph(s.process_version_id, tx), s.stage_key)?.kind !== 'appointment') continue;
        await createTask({ clinicId: c.clinic_id, patientId: c.patient_id, stageInstanceId: s.id, source: 'process', sourceRef: bookingTaskRef(s.id), title: `نوبت ادامهٔ ${parentName}`, body: 'درمان همراه تمام شد؛ نوبت بعدی این درمان را بگذارید.', role: 'reception', link: `/patients/${c.patient_id}` }, tx);
    }
}
