/**
 * The lab board's automatic tasks and the patient's «کار شما رسید» message (decisions/0293; owner's decision
 * 2026-11-09: the board stays apart from the task list, but what needs a person becomes their task by itself).
 *
 * Responsible for four findings, each a data check of the task list (tasks/fromData.ts, decisions/0152), so the
 * worker makes each task once and closes it when its reason ends, and a clinic can switch each off or give it to
 * another role in «کارهای تکراری ← کارهایی که از اطلاعات ساخته می‌شوند»:
 * - `lab_sign`: a job whose order waits for the doctor's signature → the job's doctor (else the check's role);
 *   closes when the order is signed or the job is cancelled;
 * - `lab_late`: a job out past its due day → reception «با لابراتوار تماس بگیرید»; one task per due day, so a
 *   job sent again and late again is a new task; closes when the work comes back or the due day moves; when the
 *   patient has a lab-bound visit booked, the title says when («نوبت بیمار پس‌فردا است»), and that visit gets no
 *   second «کار نرسیده» task (decisions/0300: one event, one signal);
 * - `lab_back`: a job back in the clinic with no visit booked → reception «برای ویزیت تحویل نوبت بدهید»; one
 *   task per return (try-in rounds come back more than once); closes when a visit is booked or the job moves on;
 * - `lab_invoice_overdue`: a lab invoice unsettled after its due day → finance; closes when it is settled.
 * And the SMS to the patient that the work is back (`queueReadyNotice`), through the visit notices' outbox and the
 * clinic's wallet at Core, only when the clinic's policy `labwork.ready_sms` is on (off by default).
 *
 * Never: move a job, book a visit, pay a lab, or put more than the patient's first name in a message.
 */
import { db, type Conn } from '../../db/index.js';
import { daysBetween, jalaliLabel, type IsoDate } from '../../lib/time.js';
import { policy } from '../policies/policies.js';
import type { Wanted } from '../tasks/fromData.js';
import { overdueInvoices } from './invoices.js';

const nameOf = (r: { first_name: string; last_name: string }) => `${r.first_name} ${r.last_name}`.trim();

/** A clinic's dental jobs with the patient's and lab's names. */
const jobs = (clinicId: number) =>
    db()
        .selectFrom('lab_jobs as j')
        .innerJoin('patients as p', 'p.id', 'j.patient_id')
        .innerJoin('dental_labs as l', 'l.id', 'j.lab_id')
        .select(['j.id', 'j.patient_id', 'j.clinician_id', 'j.title', 'j.due_on', 'j.rounds', 'p.first_name', 'p.last_name', 'l.name as lab', 'l.phone as lab_phone'])
        .where('j.clinic_id', '=', clinicId);

/** Jobs whose order the doctor has not signed yet (decisions/0291): the job's doctor signs it. */
export async function ordersToSign(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await jobs(clinicId)
        .where('j.status', '=', 'ready')
        .where((eb) => eb.exists(eb.selectFrom('lab_job_orders as o').select('o.id').whereRef('o.job_id', '=', 'j.id').where('o.status', '!=', 'signed')))
        .execute();
    return rows.map((r) => ({
        key: String(r.id),
        title: `امضای دستور لابراتوار ${nameOf(r)}`,
        body: `«${r.title}» برای ${r.lab} تا امضای دستور پزشک فرستاده نمی‌شود.`,
        category: 'lab',
        patientId: r.patient_id,
        staffId: r.clinician_id,
        link: `/lab-work/${r.id}`,
        dueOn: today,
    }));
}

/** Visit statuses that mean the patient has a visit coming (as lab/readiness.ts reads them). */
const BOOKED = ['held', 'pending_payment', 'confirmed'];

/** A day in the desk's words: «امروز», «فردا», «پس‌فردا», else the Jalali date. */
export function dayWords(day: IsoDate, today: IsoDate): string {
    const n = daysBetween(today, day);
    return n === 0 ? 'امروز' : n === 1 ? 'فردا' : n === 2 ? 'پس‌فردا' : jalaliLabel(day);
}

/** Each patient's next lab-bound visit still booked (from today), as their earliest day. */
async function nextLabVisits(clinicId: number, patientIds: number[], today: IsoDate): Promise<Map<number, IsoDate>> {
    if (!patientIds.length) return new Map();
    const rows = await db()
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select((eb) => ['a.patient_id', eb.fn.min('a.day').as('day')])
        .where('a.clinic_id', '=', clinicId)
        .where('a.patient_id', 'in', patientIds)
        .where('t.needs_lab', '=', 1)
        .where('a.status', 'in', BOOKED)
        .where('a.day', '>=', today)
        .groupBy('a.patient_id')
        .execute();
    return new Map(rows.map((r) => [r.patient_id, String(r.day).slice(0, 10)]));
}

/** Jobs at the lab past their due day: reception calls the lab; the title names the patient's coming visit. One finding per due day. */
export async function lateJobs(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await jobs(clinicId).where('j.status', '=', 'sent').where('j.due_on', '<', today).execute();
    const visits = await nextLabVisits(clinicId, [...new Set(rows.map((r) => r.patient_id))], today);
    return rows.map((r) => {
        const due = String(r.due_on).slice(0, 10);
        const visit = visits.get(r.patient_id);
        return {
            key: `${r.id}:${due}`,
            title: `با لابراتوار تماس بگیرید: ${r.title} ${nameOf(r)}${visit ? `؛ نوبت بیمار ${dayWords(visit, today)} است` : ''}`,
            body: `قرار بود ${r.lab} کار را ${jalaliLabel(due)} برگرداند.${r.lab_phone ? ` تلفن لابراتوار: ${r.lab_phone}` : ''}`,
            category: 'lab',
            patientId: r.patient_id,
            link: `/lab-work/${r.id}`,
            dueOn: today,
        };
    });
}

/** Jobs back in the clinic whose patient has no visit booked from today: reception books the delivery or try-in. */
export async function jobsBack(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    const rows = await jobs(clinicId)
        .where('j.status', 'in', ['received', 'try_in'])
        .where((eb) => eb.not(eb.exists(eb.selectFrom('appointments as a').select('a.id').whereRef('a.patient_id', '=', 'j.patient_id').where('a.clinic_id', '=', clinicId).where('a.status', 'in', BOOKED).where('a.day', '>=', today))))
        .execute();
    return rows.map((r) => ({
        // A try-in goes back to the lab and returns again: each return is its own task.
        key: `${r.id}:${r.rounds}`,
        title: `برای ویزیت تحویل نوبت بدهید: ${nameOf(r)}`,
        body: `«${r.title}» از ${r.lab} به مطب رسیده است.`,
        category: 'booking',
        patientId: r.patient_id,
        link: `/patients/${r.patient_id}`,
        dueOn: today,
    }));
}

/** Lab invoices unsettled after their due day (decisions/0292): finance pays them. */
export async function overdueLabInvoices(clinicId: number, today: IsoDate): Promise<Wanted[]> {
    return (await overdueInvoices(clinicId)).map((i) => ({
        key: String(i.id),
        title: `صورت‌حساب ${i.number} ${i.lab.name} سررسید گذشته است`,
        body: `مانده: ${i.remaining.toLocaleString('fa-IR')} ریال؛ سررسید ${jalaliLabel(i.due_on!)}.`,
        category: 'finance',
        subject: null,
        link: `/lab-work/accounts?lab=${i.lab.id}`,
        dueOn: today,
    }));
}

/** The message: the clinic's name, the patient's first name, and how to book. Short: it is paid per SMS part. */
export function readyText(clinic: string, firstName: string, phone: string | null): string {
    return `${clinic}: ${firstName} عزیز، کار لابراتوار شما به مطب رسید. برای نوبت ${phone ? `با ${phone} تماس بگیرید.` : 'با مطب تماس بگیرید.'}`;
}

/**
 * Queue «کار شما رسید» for a job that just came back, inside the caller's transaction, when the clinic's policy
 * `labwork.ready_sms` is on and it has a connected wallet. Once per return (`lab_ready-<job>-<round>`). Side
 * effect: a `patient_notices` row the worker sends through Core (messaging/notices.ts). Result: whether it queued.
 */
export async function queueReadyNotice(conn: Conn, job: { id: number; clinic_id: number; patient_id: number; rounds: number }): Promise<boolean> {
    const mode = await policy(job.clinic_id, 'labwork.ready_sms', {}, conn);
    if (mode === 'off') return false;
    const p = await conn.selectFrom('patients as p').innerJoin('clinics as c', 'c.id', 'p.clinic_id').select(['p.first_name', 'c.name', 'c.phone', 'c.core_account_id']).where('p.id', '=', job.patient_id).executeTakeFirstOrThrow();
    // The wallet pays for the message; without one nothing can be sent (as for the visit notices).
    if (!p.core_account_id) return false;
    await conn
        .insertInto('patient_notices')
        .ignore()
        .values({ clinic_id: job.clinic_id, patient_id: job.patient_id, appointment_id: null, kind: 'lab_ready', notice_key: `lab_ready-${job.id}-${job.rounds}`, channel: mode, text: readyText(p.name, p.first_name, p.phone) })
        .execute();
    return true;
}
