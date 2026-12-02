/**
 * Visits that wait for the lab (phase 9.6, decisions/0111): an appointment type marked «به سفارش
 * لابراتوار وابسته است» (aligner or retainer delivery) is for a patient whose lab order has reached the
 * clinic.
 *
 * Rules it guarantees:
 * - a patient is ready when no order of theirs is still on its way: every order is shipped,
 *   delivered, cancelled or a draft (a draft was never sent, so nothing is awaited);
 * - the patient cannot book such a visit online until ready; staff can, with a warning;
 * - the worker reads open orders from the lab every SYNC_MINUTES; an order that becomes «ارسال‌شده به
 *   مطب» tells reception and the patient (`lab.shipped`, once per order); a visit of such a type in
 *   the next WARN_DAYS whose patient is not ready tells reception and the doctor (`lab.not_ready`,
 *   once per visit). Since the lab board (decisions/0293) a patient is also not ready while a dental lab job
 *   of theirs is still to send or out (labwork/jobs.ts `awaitedJobs`, the rule booking already warns with), and
 *   that warning runs in every clinic, with or without ORTHO Lab.
 * Never: cancel or move a visit, or change an order in the lab.
 */
import { db, type Conn } from '../../db/index.js';
import { addDays, jalaliLabel, localDate, type IsoDate } from '../../lib/time.js';
import { clinicLabActor } from '../app/actor.js';
import { moduleOn } from '../app/modules.js';
import { notify } from '../notifications/notify.js';
import { awaitedJobs, awaitedJobsText } from '../labwork/jobs.js';
import { lab, LabError, LabUnavailable } from './client.js';
import { ORDER_STATUS, storeLabDetail, type CaseDetail } from './orders.js';

/** Half an hour: lab steps take days, and a shipped order is known the same morning. */
export const SYNC_MINUTES = 30;
/** Three days: time to call the lab or move the visit before the patient comes for nothing. */
export const WARN_DAYS = 3;

/** States in which nothing more is awaited from the lab. */
const NOT_AWAITED = ['shipped', 'delivered', 'cancelled', 'draft'];

/** The orders still on their way for a patient, oldest first; empty = ready. */
export async function awaitedOrders(conn: Conn, clinicId: number, patientId: number) {
    return conn.selectFrom('lab_orders').select(['id', 'service', 'status', 'lab_code']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('status', 'not in', NOT_AWAITED).orderBy('id').execute();
}

/** One line for a warning: «سفارش AL-12 (در تولید)». */
export const awaitedText = (orders: Array<{ lab_code: string | null; status: string }>) => orders.map((o) => `سفارش ${o.lab_code ?? ''} (${ORDER_STATUS[o.status] ?? o.status})`.replace('  ', ' ')).join('، ');

/** Read each open order of one clinic from the lab; tell of the ones that became shipped. Result: orders newly shipped. */
async function syncClinic(clinicId: number): Promise<number> {
    const open = await db().selectFrom('lab_orders as o').select(['o.id', 'o.lab_case_id', 'o.lab_code', 'o.status', 'o.step', 'o.missing']).where('o.clinic_id', '=', clinicId).where('o.status', 'not in', NOT_AWAITED).where('o.lab_case_id', 'is not', null).execute();
    if (!open.length) return 0;
    const actor = await clinicLabActor(clinicId);
    if (!actor) return 0;
    let shipped = 0;
    for (const o of open) {
        let d: CaseDetail;
        try {
            d = await lab(actor).get<CaseDetail>(`/cases/${o.lab_case_id}`);
        } catch (e) {
            if (e instanceof LabError || e instanceof LabUnavailable) continue;
            throw e;
        }
        // A new state is written to the step history and told there (`lab.shipped` once per order, decisions/0352).
        const next = await storeLabDetail(o, d);
        if (next.status === 'shipped' || next.status === 'delivered') shipped++;
    }
    return shipped;
}

/**
 * Visits of a lab-bound type in the next WARN_DAYS whose patient still waits for the lab: an ORTHO Lab order on its
 * way (only when `orthoLab`, the clinic's lab module) or a dental lab job not back yet. No side effects.
 */
export async function unreadyVisits(clinicId: number, today: IsoDate = localDate(), conn: Conn = db(), orthoLab = true) {
    const visits = await conn
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .select(['a.id', 'a.day', 'a.patient_id', 'a.clinician_id', 't.name as type', 'p.first_name', 'p.last_name'])
        .where('a.clinic_id', '=', clinicId)
        .where('t.needs_lab', '=', 1)
        .where('a.status', 'in', ['held', 'pending_payment', 'confirmed'])
        .where('a.day', '>=', today)
        .where('a.day', '<=', addDays(today, WARN_DAYS))
        .execute();
    const out = [];
    for (const v of visits) {
        const [waiting, jobs] = await Promise.all([orthoLab ? awaitedOrders(conn, clinicId, v.patient_id) : [], awaitedJobs(conn, clinicId, v.patient_id)]);
        if (waiting.length || jobs.length) out.push({ ...v, waiting, jobs });
    }
    return out;
}

/** What the patient still waits for, ORTHO Lab's orders and the dental labs' jobs in one line. */
const waitingText = (v: { waiting: Array<{ lab_code: string | null; status: string }>; jobs: Array<{ title: string; status: string; due_on: string | null }> }) =>
    [v.waiting.length ? awaitedText(v.waiting) : '', v.jobs.length ? awaitedJobsText(v.jobs) : ''].filter(Boolean).join('، ');

async function warnClinic(clinicId: number, today: IsoDate, orthoLab: boolean): Promise<number> {
    let made = 0;
    for (const v of await unreadyVisits(clinicId, today, db(), orthoLab)) {
        const words = { name: `${v.first_name} ${v.last_name}`.trim(), type: v.type, day: jalaliLabel(String(v.day).slice(0, 10) as IsoDate), orders: waitingText(v) };
        made += await notify({ clinicId, event: 'lab.not_ready', words, doctorStaffId: v.clinician_id, url: `/patients/${v.patient_id}`, key: `labwait:${v.id}` });
    }
    return made;
}

/**
 * The worker's step: every SYNC_MINUTES, each active clinic: ORTHO Lab's orders read where the lab module is on,
 * and the three-day warning everywhere (dental lab jobs need no module, decisions/0293). Result: notification rows
 * and shipped orders counted together. Side effects: lab_orders refreshed, notifications.
 */
export async function runLabReadiness(now = new Date(), opts: { force?: boolean } = {}): Promise<number> {
    if (!opts.force && now.getMinutes() % SYNC_MINUTES !== 0) return 0;
    const today = localDate(now);
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let n = 0;
    for (const { id } of clinics) {
        const orthoLab = await moduleOn(id, 'lab');
        if (orthoLab) n += await syncClinic(id);
        n += await warnClinic(id, today, orthoLab);
    }
    return n;
}
