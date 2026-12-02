/**
 * The orthodontic visit chart of one treatment (phase 3.4, decisions/0067): what is in the mouth now
 * and every session of the treatment with its actions as sentences, newest first. It is the
 * orthodontic section of the treatment's tab on the patient page.
 *
 * Rules: it reads the same actions as the session page (decisions/0057–0060), each in the catalogue
 * version it was written with; removed actions are left out; a draft is shown as a draft.
 * Never: change a session, or read another clinic's or patient's sessions.
 */
import { db } from '../../db/index.js';
import type { ActionDef } from './catalogue.js';
import { clinicActions } from '../services/ownActions.js';
import { mouthState, type MouthState } from './defaults.js';
import { sessionActions, SESSION_STATUSES, type SessionStatus } from './sessions.js';

/** One session of the chart. */
export interface ChartSession {
    id: number;
    day: string;
    status: SessionStatus;
    status_label: string;
    signer: string | null;
    actions: string[];
}

/** The chart: the mouth now, the catalogue's wire and elastic words to read it, and the sessions. */
export interface TreatmentChart {
    mouth: MouthState;
    words: { wire?: ActionDef; elastic?: ActionDef };
    sessions: ChartSession[];
}

/** The chart of one treatment of this clinic's patient. No side effects (the patient page audits the view). */
export async function treatmentChart(clinicId: number, patientId: number, treatmentId: number): Promise<TreatmentChart> {
    const [mouth, catalogue, rows] = await Promise.all([
        mouthState(clinicId, patientId, treatmentId),
        clinicActions(db(), clinicId),
        db()
            .selectFrom('clinical_sessions as s')
            .innerJoin('visits as v', 'v.id', 's.visit_id')
            .leftJoin('users as u', 'u.id', 's.signed_by')
            .select(['s.id', 's.status', 'v.day', 'u.name as signer'])
            .where('s.clinic_id', '=', clinicId)
            .where('s.patient_id', '=', patientId)
            .where('s.treatment_id', '=', treatmentId)
            .orderBy('v.day', 'desc')
            .orderBy('s.id', 'desc')
            .execute(),
    ]);
    const sessions = await Promise.all(
        rows.map(async (s) => ({
            id: s.id,
            day: s.day,
            status: s.status as SessionStatus,
            status_label: SESSION_STATUSES[s.status as SessionStatus] ?? s.status,
            signer: s.signer,
            actions: (await sessionActions(clinicId, s.id)).map((a) => a.text),
        })),
    );
    const def = (code: string) => catalogue.find((a) => a.code === code);
    return { mouth, words: { wire: def('wire'), elastic: def('elastic') }, sessions };
}
