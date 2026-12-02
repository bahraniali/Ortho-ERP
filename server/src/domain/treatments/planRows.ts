/**
 * The rows of a treatment plan as other modules need them (decisions/0298): a treatment started alone joins the
 * open plan as a row, a treatment's sibling rows (the plan's other treatments), and a level's doctor's share.
 *
 * Rules it guarantees:
 * - a general bundle's treatment is a row; orthodontics («ارتودنسی یک درمان کاملا جداست», owner 2026-11-09) keeps
 *   its own periodic bundle, and is a row of the file only when it was proposed there (decisions/0307): its single
 *   start takes that row, and never adds one;
 * - a row is written once per treatment (unique `treatment_id`), so a repeated call adds nothing;
 * - a treatment started alone is a one-row activation of the file (decisions/0305): it takes the file's unstarted
 *   row of the same treatment and teeth (accepted first, then proposed, then put off; never a declined one, which
 *   stays as the patient's earlier answer) instead of adding a second one, so the total counts it once and the
 *   file's «شروع» never starts it again (decisions/0303);
 * - the row of a started treatment carries the money frozen on it then: price, insurer's, doctor's and patient's parts.
 * Never: change money (the ledger is payments/ledger.ts's), or read another clinic's rows.
 */
import type { Conn, Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import type { Level } from '../services/pricing.js';
import type { TreatmentCover } from '../payments/patientCover.js';
import { teethOf } from '../patients/patients.js';
import { readDefinition } from '../services/store.js';
import { closeTasks } from '../tasks/tasks.js';
import { fileContractPart, settleProposal } from './fileContract.js';

/** A level's default doctor's share of `amount`: its percent plus its fixed part per unit (quote.ts uses the same rule, decisions/0304). Pure. */
export function levelDoctorShare(level: Pick<Level, 'doctor_share'> | undefined, amount: number, quantity = 1): number {
    if (!level) return 0;
    return Math.round((amount * level.doctor_share.percent) / 100) + level.doctor_share.fixed * quantity;
}

/** The patient's own part of a price under a frozen cover (the insurer's part is a claim, decisions/0213). Pure. */
export const patientPart = (amount: number, cover: TreatmentCover | null): number => (cover ? cover.split.franchise + cover.split.remainder : amount);

/** The FDI teeth stored on a treatment or a row (`teeth` JSON), an empty list when none. Pure. */
export const storedTeeth = (json: unknown): number[] => readJson<number[]>(json, []).filter((n) => Number.isInteger(n));

/**
 * A treatment started alone («درمان جدید») in a general bundle becomes a row of that plan, in startTreatment's
 * transaction, after its price and cover are set: its doctor, teeth, level, price and the parts frozen with it.
 * The plan's unstarted row of the same treatment and teeth (`samePlannedRow`) is that row: it is taken, keeping its
 * place in the order, instead of a second row being added (owner's review 2026-11-10, decisions/0303: the plan
 * counted the implant twice and «شروع طرح» started it again). Either way the row is marked `single` and keeps its own
 * instalment plan (one per activation), but joins the file's contract (`contract_part`, decisions/0306: one contract
 * per file; alone in the file, that contract is its own), and a proposal it answers is settled.
 * A «درمان همراه» started free as part of another treatment (`contract: false`, decisions/0312) is a row of the file
 * but of no contract part: nothing is charged for it, so no annex is asked for (owner's go 2026-11-11).
 * No-op for orthodontics' periodic bundle and when the row is already there. No audit: the start audits itself.
 */
export async function recordSingleRow(tx: Tx, t: { clinicId: number; treatmentId: number; total: number; level: string | null; cover: TreatmentCover | null; userId: number | null; contract?: boolean }): Promise<void> {
    const row = await tx
        .selectFrom('patient_treatments as t')
        .innerJoin('treatment_bundles as b', 'b.id', 't.bundle_id')
        .select(['t.bundle_id', 't.service_id', 't.clinician_id', 't.teeth', 't.quantity', 't.form_data', 't.price', 'b.kind'])
        .where('t.id', '=', t.treatmentId)
        .executeTakeFirst();
    if (!row?.bundle_id) return;
    const teeth = row.teeth ? storedTeeth(row.teeth) : teethOf(readJson<Record<string, unknown>>(row.form_data, {}).teeth);
    const frozen = readJson<{ doctor_share?: number } | null>(row.price, null);
    const started = {
        clinician_id: row.clinician_id,
        teeth: toJson(teeth),
        level: t.level,
        quantity: row.quantity,
        amount: t.total,
        insurance_share: t.cover?.split.insurer ?? 0,
        doctor_share: frozen?.doctor_share ?? (await levelShareOf(tx, t.treatmentId, t.total, t.level, row.quantity)),
        patient_share: patientPart(t.total, t.cover),
        treatment_id: t.treatmentId,
        origin: 'single',
        contract_part: t.contract === false ? null : await fileContractPart(tx, row.bundle_id),
        state: 'started',
        follow_up_on: null,
        state_by: t.userId,
        state_at: new Date(),
    };
    // Orthodontics started alone takes the file's proposed orthodontic row, if any, and adds none (decisions/0307).
    const fileId = row.kind === 'general' ? row.bundle_id : await openFileOf(tx, t.treatmentId);
    if (!fileId) return;
    const planned = await samePlannedRow(tx, fileId, row.service_id, teeth);
    if (row.kind !== 'general' && !planned) return;
    if (planned) {
        await tx.updateTable('treatment_plan_rows').set(started).where('id', '=', planned).where('treatment_id', 'is', null).execute();
        await closeTasks(tx, { clinicId: t.clinicId, sourceRef: `plan_row:${planned}`, doneBy: t.userId });
        await settleProposal(tx, t.clinicId, row.bundle_id, t.userId);
        return;
    }
    const seq = await tx.selectFrom('treatment_plan_rows').select((eb) => eb.fn.max('seq').as('n')).where('bundle_id', '=', row.bundle_id).executeTakeFirst();
    await tx
        .insertInto('treatment_plan_rows')
        .ignore()
        .values({ ...started, clinic_id: t.clinicId, bundle_id: row.bundle_id, seq: Number(seq?.n ?? 0) + 1, service_id: row.service_id, insurance: null, created_by: t.userId })
        .execute();
}

/** The patient's open treatment file (general bundle) beside this treatment's own periodic bundle; null when none. */
async function openFileOf(tx: Tx, treatmentId: number): Promise<number | null> {
    const f = await tx
        .selectFrom('patient_treatments as t')
        .innerJoin('treatment_bundles as b', (j) => j.onRef('b.patient_id', '=', 't.patient_id').onRef('b.clinic_id', '=', 't.clinic_id'))
        .select('b.id')
        .where('t.id', '=', treatmentId)
        .where('b.kind', '=', 'general')
        .where('b.status', '=', 'open')
        .orderBy('b.id', 'desc')
        .executeTakeFirst();
    return f?.id ?? null;
}

/**
 * Two lists of teeth name the same work when they hold the same teeth, or when either names none (a row planned
 * without teeth, or a treatment whose form asks none). Pure.
 */
export function sameTeeth(a: number[], b: number[]): boolean {
    if (!a.length || !b.length) return true;
    const x = [...new Set(a)].sort((m, n) => m - n);
    const y = [...new Set(b)].sort((m, n) => m - n);
    return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** Which unstarted row a single start takes first: the one the patient accepted, then a proposal, then one put off. */
const TAKE_ORDER = ['accepted', 'proposed', 'later'];

/**
 * The file's unstarted row of this treatment on the same teeth that a single start takes (accepted before proposed
 * before put off, decisions/0305; then a row naming those exact teeth before one naming none), locked for the
 * caller's transaction; null when there is none. A declined row is never taken. No side effects.
 */
async function samePlannedRow(tx: Tx, bundleId: number, serviceId: number, teeth: number[]): Promise<number | null> {
    const rows = await tx.selectFrom('treatment_plan_rows').select(['id', 'teeth', 'state']).where('bundle_id', '=', bundleId).where('service_id', '=', serviceId).where('treatment_id', 'is', null).where('state', 'in', TAKE_ORDER).orderBy('seq').orderBy('id').forUpdate().execute();
    const fits = rows.map((r) => ({ id: r.id, state: r.state, teeth: storedTeeth(r.teeth) })).filter((r) => sameTeeth(r.teeth, teeth));
    const exact = (r: { teeth: number[] }) => (r.teeth.length > 0 && teeth.length > 0 ? 0 : 1);
    fits.sort((a, b) => TAKE_ORDER.indexOf(a.state) - TAKE_ORDER.indexOf(b.state) || exact(a) - exact(b));
    return fits[0]?.id ?? null;
}

/** The doctor's share a treatment's level gives on this amount, read from its pinned version. */
async function levelShareOf(conn: Conn, treatmentId: number, amount: number, levelKey: string | null, quantity: number): Promise<number> {
    const v = await conn.selectFrom('patient_treatments as t').innerJoin('service_versions as v', 'v.id', 't.service_version_id').select('v.definition').where('t.id', '=', treatmentId).executeTakeFirstOrThrow();
    return levelDoctorShare(readDefinition(v.definition).pricing.levels.find((l) => l.key === levelKey), amount, quantity);
}

/**
 * The other treatments of the same contract part of the file as this one (decisions/0306: one contract per file, a
 * later part its annex; decisions/0298 before it): a contract, a guardian's signature or the instalment plan made for
 * them serve every row. Empty for a treatment with its own contract (part NULL: started alone before 0306, migrated,
 * orthodontics) or alone in its part. No side effects.
 */
export async function planSiblings(conn: Conn, treatmentId: number): Promise<number[]> {
    const rows = await conn
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('treatment_plan_rows as o', 'o.bundle_id', 'r.bundle_id')
        .select('o.treatment_id')
        .where('r.treatment_id', '=', treatmentId)
        // Rows of one part share its contract; a row with no part has its own (as a single start had before 0306).
        .where('r.contract_part', 'is not', null)
        .whereRef('o.contract_part', '=', 'r.contract_part')
        .where('o.treatment_id', 'is not', null)
        .where('o.treatment_id', '!=', treatmentId)
        .execute();
    return rows.map((r) => r.treatment_id!);
}
