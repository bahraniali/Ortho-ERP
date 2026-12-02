/**
 * The treatment file in the patient app (decisions/0307, offers merged into the file; offers' app view was
 * decisions/0188): the rows the clinic proposed, in the patient's words, and the patient's choice among a row's
 * offered levels («گزینهٔ الف / ب»).
 *
 * Rules it guarantees:
 * - only the patient's open file and its rows not started, not put off and not declined are shown; a periodic row
 *   (orthodontics) is shown like the others, marked as paid on its own terms;
 * - the patient sees each level's patient wording (`patient_label`, `patient_note`) and its price with the row's
 *   teeth, units and extras, never the clinic's share, materials or profit;
 * - the patient may choose a level only among those the row offers, while the row is open; the choice changes the
 *   row's level as the desk would, and the desk still activates it;
 * - the payment terms are the file's (one instalment plan, decisions/0306), not chosen per row in the app.
 * Never: start a treatment, write money, or show another patient's or clinic's file.
 * Side effects: audit `plan.chosen_in_app`, notification `offer.chosen_in_app` to the desk.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { notify } from '../notifications/notify.js';
import { readDefinition } from '../services/store.js';
import { filePriced, rowOptions, storedExtras, storedLevels } from './fileOptions.js';
import { OPEN_STATES } from './fileRows.js';
import { storedTeeth } from './planRows.js';

/** One proposed treatment of the file as the app shows it. */
export interface AppFileRow {
    id: number;
    service: string;
    teeth: number[];
    /** پیشنهادی | پذیرفته */
    state: 'proposed' | 'accepted';
    /** Orthodontics: its own instalments, apart from the rest of the file (decisions/0307). */
    periodic: boolean;
    /** The level chosen now, and when the patient chose it in the app (null when the desk did). */
    level: string | null;
    chosen_in_app_at: string | null;
    /** The row's price at its chosen level, before the insurer's part. */
    total: number;
    /** The levels to choose from; empty when the row offers one. */
    options: Array<{ level: string; label: string; description: string; total: number; chosen: boolean }>;
}

/** The patient's open file for the app: its proposed and accepted rows and their sum; null without an open file. */
export interface AppFile { id: number; rows: AppFileRow[]; total: number }

/** The patient's open treatment file, priced for the patient. No side effects. */
export async function appFile(clinicId: number, patientId: number): Promise<AppFile | null> {
    const file = await db().selectFrom('treatment_bundles').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('kind', '=', 'general').where('status', '=', 'open').orderBy('id', 'desc').executeTakeFirst();
    if (!file) return null;
    const rows = await db()
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('services as s', 's.id', 'r.service_id')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['r.id', 'r.kind', 'r.state', 'r.teeth', 'r.level', 'r.levels', 'r.extras', 'r.quantity', 'r.chosen_in_app_at', 's.name', 'v.definition'])
        .where('r.bundle_id', '=', file.id)
        .where('r.clinic_id', '=', clinicId)
        .where('r.treatment_id', 'is', null)
        .where('r.state', 'in', [...OPEN_STATES])
        .orderBy('r.seq')
        .execute();
    const out: AppFileRow[] = rows.map((r) => {
        const def = readDefinition(r.definition);
        const teeth = storedTeeth(r.teeth);
        const extras = storedExtras(r.extras).filter((x) => def.pricing.extras.some((e) => e.key === x.key));
        const priced = filePriced(def, r.level, teeth, r.quantity, extras);
        const options = rowOptions(def, priced.level?.key ?? null, storedLevels(r.levels), teeth, r.quantity, extras);
        return {
            id: r.id,
            service: r.name,
            teeth,
            state: r.state as AppFileRow['state'],
            periodic: r.kind === 'periodic',
            level: priced.level?.key ?? null,
            chosen_in_app_at: r.chosen_in_app_at ? new Date(r.chosen_in_app_at).toISOString() : null,
            total: priced.amount,
            options: options.map((o) => ({ level: o.level, label: o.patient_label, description: o.description, total: o.amount, chosen: o.chosen })),
        };
    });
    return { id: file.id, rows: out, total: out.reduce((s, r) => s + r.total, 0) };
}

const chooseSchema = z.object({ level: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'گزینه را انتخاب کنید.') });

/**
 * Record the patient's choice of a row's level. Inputs: the clinic, the patient the app acts for, the row, `{ level }`.
 * Errors: 404 for a row not in this patient's open file; 422 on `row` when it is no longer open, on `level` for a
 * level the row does not offer. Side effects: the row's level; audit `plan.chosen_in_app`; notification to the desk.
 */
export async function chooseFileRow(clinicId: number, patientId: number, rowId: number, input: unknown): Promise<void> {
    const r = await db()
        .selectFrom('treatment_plan_rows as r')
        .innerJoin('treatment_bundles as b', 'b.id', 'r.bundle_id')
        .innerJoin('services as s', 's.id', 'r.service_id')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['r.id', 'r.level', 'r.levels', 'r.treatment_id', 'r.state', 'b.id as bundle_id', 'b.patient_id', 'b.status', 'b.kind', 's.name', 'v.definition'])
        .where('r.id', '=', rowId)
        .where('r.clinic_id', '=', clinicId)
        .executeTakeFirst();
    // Another patient's row answers 404 before its body is read.
    if (!r || r.patient_id !== patientId || r.kind !== 'general') throw new HttpError(404);
    const { level } = parse(chooseSchema, input);
    if (r.status !== 'open' || r.treatment_id || !OPEN_STATES.includes(r.state)) throw ValidationError.of('row', 'این پیشنهاد دیگر باز نیست؛ با مطب تماس بگیرید.');
    if (!storedLevels(r.levels).includes(level)) throw ValidationError.of('level', 'این گزینه در پیشنهاد نیست.');
    const chosen = readDefinition(r.definition).pricing.levels.find((l) => l.key === level);
    await db().transaction().execute(async (tx) => {
        await tx.updateTable('treatment_plan_rows').set({ level, chosen_in_app_at: new Date() }).where('id', '=', rowId).where('treatment_id', 'is', null).execute();
        await audit('plan.chosen_in_app', { type: 'patient', id: patientId }, { bundle: r.bundle_id, row: rowId, from: r.level, to: level }, tx);
        const p = await tx.selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', patientId).executeTakeFirstOrThrow();
        await notify({ clinicId, event: 'offer.chosen_in_app', patientId, words: { name: `${p.first_name} ${p.last_name}`.trim(), level: `${r.name}: ${chosen?.patient_label || chosen?.label || level}`, plan: 'پروندهٔ درمان' }, url: `/patients/${patientId}/plan`, key: `plan_row:${rowId}:chosen:${level}` }, tx);
    });
}
