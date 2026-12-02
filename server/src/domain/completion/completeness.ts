/**
 * Completeness per doctor (phase 5.4, decisions/0085): over the last days, of each doctor's done
 * visits, how many have actions written, how many are signed and how many were written late
 * («ثبت با تأخیر»). The completeness percentage is the signed share: a visit is part of the record
 * only once its doctor signed it (decisions/0061).
 *
 * Rules (owner's design 2026-10-27, «درصد تکمیل هر پزشک»): the manager (`staff.manage`) sees every
 * doctor; a doctor sees their own line only; anyone else sees nothing. Read from the records, never stored.
 * Never: rank or show one doctor's line to another doctor.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, type IsoDate } from '../../lib/time.js';
import type { AuthUser } from '../identity/users.js';

/** How far back the report looks (decided by the development team under the owner's go 2026-10-31; to review). */
export const COMPLETENESS_DAYS = 30;

/** One doctor's line. */
export interface DoctorCompleteness {
    staff_id: number;
    name: string;
    visits: number;
    recorded: number;
    signed: number;
    late: number;
    /** signed ÷ visits, rounded, 0–100. */
    percent: number;
}

/** Done visits with a doctor since a day, with when their first action was written and whether one is signed. */
async function visitRows(clinicId: number, since: IsoDate, staffId?: number) {
    let q = db()
        .selectFrom('visits as v')
        .leftJoin('appointments as a', 'a.id', 'v.appointment_id')
        .select((eb) => [
            'v.day',
            eb.fn.coalesce('v.clinician_id', 'a.clinician_id').as('staff_id'),
            eb.selectFrom('clinical_sessions as s').innerJoin('clinical_actions as ca', 'ca.session_id', 's.id').select((e) => e.fn.min('ca.created_at').as('m')).whereRef('s.visit_id', '=', 'v.id').where('ca.removed_at', 'is', null).as('first_at'),
            eb.exists(eb.selectFrom('clinical_sessions as s').select('s.id').whereRef('s.visit_id', '=', 'v.id').where('s.signed_at', 'is not', null)).as('signed'),
        ])
        .where('v.clinic_id', '=', clinicId)
        .where('v.status', '=', 'done')
        .where('v.day', '>=', since)
        .where((eb) => eb.or([eb('v.clinician_id', 'is not', null), eb('a.clinician_id', 'is not', null)]));
    if (staffId) q = q.where((eb) => eb(eb.fn.coalesce('v.clinician_id', 'a.clinician_id'), '=', staffId));
    return q.execute();
}

/**
 * The completeness lines this person may see, best covered last so the weakest is read first.
 * Inputs: the person and the days to look back. No side effects.
 */
export async function doctorCompleteness(user: AuthUser, days = COMPLETENESS_DAYS): Promise<DoctorCompleteness[]> {
    const m = user.clinic!;
    const all = user.can('staff.manage');
    if (!all && !m.isClinician) return [];
    const rows = await visitRows(m.clinicId, addDays(localDate(), -days), all ? undefined : m.staffId);
    const lines = new Map<number, Omit<DoctorCompleteness, 'name' | 'percent'>>();
    for (const r of rows) {
        const id = Number(r.staff_id);
        const l = lines.get(id) ?? lines.set(id, { staff_id: id, visits: 0, recorded: 0, signed: 0, late: 0 }).get(id)!;
        l.visits++;
        if (r.first_at) l.recorded++;
        if (Number(r.signed)) l.signed++;
        if (r.first_at && localDate(new Date(r.first_at as Date | string)) > r.day) l.late++;
    }
    if (!lines.size) return [];
    const names = new Map((await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.id', 'in', [...lines.keys()]).execute()).map((r) => [r.id, r.name]));
    return [...lines.values()].map((l) => ({ ...l, name: names.get(l.staff_id) ?? 'پزشک', percent: Math.round((l.signed * 100) / l.visits) })).sort((a, b) => a.percent - b.percent);
}
