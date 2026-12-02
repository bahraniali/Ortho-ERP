/**
 * Seeing a patient without leaving the page (decisions/0204): the person's recent patients for the
 * search dialog (Ctrl+K), and a patient's glance for the calendar's appointment panel.
 *
 * Rules it guarantees:
 * - recent patients are the ones this person opened lately in this clinic (their own `patient.viewed`
 *   audit rows), newest first; nobody sees another person's history;
 * - the glance is a small read of the record (labels, last and next visit, balance, open bundles and
 *   their state, open work, upcoming visits) and is audited `patient.viewed` like the page;
 * - every read is scoped to the session's clinic.
 * Never: change a record, or show what the viewer's permissions hide (open work follows their scope).
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { patientAppointments } from '../scheduling/calendar.js';
import { patientBundles, type BundleView } from '../treatments/bundles.js';
import { BOOKED } from './followUp.js';
import { patientFacts, type PatientFacts } from './list.js';
import { openWork, type OpenWork } from './openWork.js';

/** How many recent patients the search shows. */
const RECENT = 6;

/** How many of the person's latest views are read to find RECENT different patients. */
const RECENT_SCAN = 60;

/** A recent patient as the search shows it. */
export interface RecentPatient { id: number; name: string; mobile: string | null; file_no: number | null }

/** The patients this person opened lately in their clinic, newest first, at most RECENT. No side effects. */
export async function recentPatients(user: AuthUser): Promise<RecentPatient[]> {
    const clinicId = user.clinic!.clinicId;
    const views = await db()
        .selectFrom('audit_logs')
        .select('subject_id')
        .where('user_id', '=', user.id)
        .where('action', '=', 'patient.viewed')
        .where('clinic_id', '=', clinicId)
        .where('subject_type', '=', 'patient')
        .orderBy('id', 'desc')
        .limit(RECENT_SCAN)
        .execute();
    const ids = [...new Set(views.map((v) => v.subject_id).filter((id): id is number => id != null))].slice(0, RECENT);
    if (!ids.length) return [];
    const rows = await db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'mobile', 'file_no']).where('clinic_id', '=', clinicId).where('id', 'in', ids).execute();
    return ids.flatMap((id) => {
        const p = rows.find((r) => r.id === id);
        return p ? [{ id: p.id, name: `${p.first_name} ${p.last_name}`.trim(), mobile: p.mobile, file_no: p.file_no }] : [];
    });
}

/** A patient at a glance, for the calendar's panel. */
export interface PatientGlance {
    patient: { id: number; name: string; file_no: number | null };
    facts: PatientFacts;
    bundles: Array<Pick<BundleView, 'id' | 'title' | 'opened_on' | 'state'> & { balance: number }>;
    upcoming: Array<{ id: number; day: string; start: string; type: string; clinician: string | null }>;
    open_work: OpenWork[];
}

/**
 * One patient's glance (`patients.view`). Throws 404 for another clinic's patient. Side effect:
 * audit `patient.viewed` with `for: glance`.
 */
export async function patientGlance(user: AuthUser, patientId: number): Promise<PatientGlance> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'file_no']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const today = localDate();
    const [facts, bundles, visits, work] = await Promise.all([
        patientFacts(clinicId, [patientId]),
        patientBundles(clinicId, patientId),
        patientAppointments(clinicId, patientId),
        openWork(clinicId, patientId, { tasks: user.can('tasks.view'), payments: user.can('payments.record'), offers: user.can('offers.manage') || user.can('payments.record') }),
    ]);
    await audit('patient.viewed', { type: 'patient', id: patientId }, { for: 'glance' });
    return {
        patient: { id: p.id, name: `${p.first_name} ${p.last_name}`.trim(), file_no: p.file_no },
        facts: facts.get(patientId)!,
        bundles: bundles.filter((b) => b.status === 'open').map((b) => ({ id: b.id, title: b.title, opened_on: b.opened_on, state: b.state, balance: b.money.balance })),
        upcoming: visits
            .filter((a) => (BOOKED as readonly string[]).includes(a.status) && String(a.day) >= today)
            .reverse()
            .slice(0, 3)
            .map((a) => ({ id: a.id, day: String(a.day), start: a.start, type: a.type, clinician: a.clinician })),
        open_work: work.slice(0, 5),
    };
}
