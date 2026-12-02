/**
 * Start-up move for the treatment plan (decisions/0298): teeth now live on the treatment (`patient_treatments.teeth`),
 * so every treatment started before it gets the teeth its «دندان‌ها» answer names (FDI numbers in Persian or Latin
 * digits, patients.ts `teethOf`), and every plan row migration 0260 made from it gets the same teeth.
 *
 * Rules: idempotent (only rows whose teeth were never set are read, in batches), a treatment naming no tooth gets an
 * empty list; nothing else on the treatment or its money changes.
 * Never: rewrite teeth already set, or touch another column.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { teethOf } from '../patients/patients.js';

const BATCH = 500;

/** Fill the teeth of treatments started before decisions/0298, and their migrated plan rows. Result: how many treatments. */
export async function giveEveryTreatmentItsTeeth(): Promise<number> {
    let moved = 0;
    for (;;) {
        const rows = await db().selectFrom('patient_treatments').select(['id', 'form_data']).where('teeth', 'is', null).orderBy('id').limit(BATCH).execute();
        if (!rows.length) return moved;
        for (const r of rows) {
            const teeth = toJson(teethOf(readJson<Record<string, unknown>>(r.form_data, {}).teeth));
            await db().updateTable('patient_treatments').set({ teeth }).where('id', '=', r.id).execute();
            await db().updateTable('treatment_plan_rows').set({ teeth }).where('treatment_id', '=', r.id).where('origin', '=', 'migrated').execute();
        }
        moved += rows.length;
    }
}
