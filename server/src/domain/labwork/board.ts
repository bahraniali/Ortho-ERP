/**
 * «لابراتوار», the one lab board (decisions/0293; owner's decision 2026-11-09): every job of the clinic in one
 * list, the dental labs' jobs (decisions/0203) beside ORTHO Lab's orders (decisions/0021, 0034), with a lab filter
 * and a stage filter, and on top what needs someone: late jobs, orders waiting for the doctor's signature and what
 * the clinic owes the labs.
 *
 * Rules it guarantees:
 * - one stage vocabulary for both sources: «در انتظار دستور پزشک» ← «آماده ارسال» ← «ارسال‌شده» ← «رسیده و امتحان»
 *   ← «تحویل بیمار», with «دیرکرد» on a job out past its due day; a dental job's row carries its `LabJobView`, so the
 *   board keeps every step the old «کار لابراتوار» page offered;
 * - ORTHO Lab rows come from the clinic's own cache of its orders (`lab_orders`), never a live call, and only while
 *   the clinic has the lab module; they link to the desk's own screens, which stay where they were;
 * - what is owed to the labs is read from the labs' accounts (accounts.ts) and given only to `labwork.pay`.
 * Never: write anything, call ORTHO Lab, or read another clinic's jobs.
 */
import { db } from '../../db/index.js';
import { localDate, type IsoDate } from '../../lib/time.js';
import { moduleOn } from '../app/modules.js';
import type { AuthUser } from '../identity/users.js';
import { ORDER_STATUS } from '../lab/orders.js';
import { labAccounts } from './accounts.js';
import { overdueInvoices } from './invoices.js';
import { listJobs, type JobFilter, type LabJobView } from './jobs.js';
import { clinicLabs } from './labs.js';

/** The board's stages, in the order work moves through them. */
export const BOARD_STAGES = {
    waiting_doctor: 'در انتظار دستور پزشک',
    ready: 'آماده ارسال',
    sent: 'ارسال‌شده',
    back: 'رسیده و امتحان',
    delivered: 'تحویل بیمار',
    closed: 'بسته شد',
} as const;
export type BoardStage = keyof typeof BOARD_STAGES;

/** The board's stage filters; `open` is everything not yet delivered or closed. */
export const BOARD_FILTERS = { open: 'همهٔ کارهای باز', waiting_doctor: 'در انتظار دستور پزشک', ready: 'آماده ارسال', sent: 'در لابراتوار', late: 'دیرکرد', back: 'رسیده و امتحان', delivered: 'تحویل‌شده' } as const;
export type BoardFilter = keyof typeof BOARD_FILTERS;
export const isBoardFilter = (v: unknown): v is BoardFilter => typeof v === 'string' && v in BOARD_FILTERS;

/** The lab filter: every lab, ORTHO Lab alone, or one dental lab by id. */
export type BoardLab = 'all' | 'ortho' | number;

/** One row of the board, whichever lab it is at. */
export interface BoardRow {
    key: string;
    source: 'dental' | 'ortho_lab';
    patient: { id: number; name: string };
    treatment: string | null;
    work: string;
    lab: string;
    stage: BoardStage;
    stage_label: string;
    /** The lab's own word for an ORTHO Lab order («طرح درمان», «در تولید»), else null. */
    detail: string | null;
    late: boolean;
    due_on: string | null;
    /** What the job owes the lab; null where the clinic does not keep it (ORTHO Lab bills the doctor itself). */
    amount: number | null;
    invoice: string | null;
    /** The invoice is settled; null when there is no invoice. */
    settled: boolean | null;
    /** Where the row opens: the job's page, or the desk's case. */
    link: string;
    /** The dental job itself, for its step buttons and order slip. */
    job: LabJobView | null;
}

/** The counts on top of the board. `owed` is null for whoever may not see the labs' accounts. */
export interface BoardSummary {
    late: number;
    to_sign: number;
    back: number;
    owed: number | null;
    overdue_invoices: number | null;
}

/** Which dental jobs a board filter reads, through the jobs list's own filters. */
const JOB_FILTER: Record<BoardFilter, JobFilter> = { open: 'open', waiting_doctor: 'ready', ready: 'ready', sent: 'out', late: 'late', back: 'back', delivered: 'done' };

/** A dental job's stage on the board. Pure. */
export function jobStage(j: Pick<LabJobView, 'status' | 'order'>): BoardStage {
    if (j.status === 'ready') return j.order === 'draft' ? 'waiting_doctor' : 'ready';
    if (j.status === 'sent') return 'sent';
    if (j.status === 'received' || j.status === 'try_in') return 'back';
    if (j.status === 'delivered') return 'delivered';
    return 'closed';
}

/**
 * An ORTHO Lab order's stage on the board. Pure. A draft has not left the clinic; everything the lab does before
 * shipping (review, planning, production) is «ارسال‌شده», since the work is at the lab; shipped is «رسیده».
 */
export function orthoStage(status: string): BoardStage {
    if (status === 'draft') return 'ready';
    if (status === 'shipped') return 'back';
    if (status === 'delivered') return 'delivered';
    if (status === 'cancelled') return 'closed';
    return 'sent';
}

function dentalRow(j: LabJobView): BoardRow {
    const stage = jobStage(j);
    return {
        key: `job:${j.id}`,
        source: 'dental',
        patient: j.patient,
        treatment: j.treatment?.service ?? null,
        work: j.title,
        lab: j.lab.name,
        stage,
        stage_label: j.late ? 'دیرکرد' : BOARD_STAGES[stage],
        detail: null,
        late: j.late,
        due_on: j.due_on,
        amount: j.billing.amount,
        invoice: j.billing.invoice?.number ?? null,
        settled: j.billing.invoice ? j.billing.invoice.status === 'paid' : null,
        link: `/lab-work/${j.id}`,
        job: j,
    };
}

/** The ORTHO Lab service's name for the row; the aligner is the one most clinics order. */
const serviceName = (code: string) => (code === 'aligner' ? 'الاینر' : code);

/** ORTHO Lab's orders of the clinic in the board's stages, newest first, 200 at most. No side effects. */
async function orthoRows(clinicId: number, filter: BoardFilter): Promise<BoardRow[]> {
    // ORTHO Lab keeps no due day here, so none of its orders is «دیرکرد» or waits for this clinic's signature.
    if (filter === 'late' || filter === 'waiting_doctor') return [];
    const rows = await db()
        .selectFrom('lab_orders as o')
        .innerJoin('patients as p', 'p.id', 'o.patient_id')
        .select(['o.id', 'o.patient_id', 'o.lab_case_id', 'o.lab_code', 'o.service', 'o.status', 'p.first_name', 'p.last_name'])
        .where('o.clinic_id', '=', clinicId)
        .orderBy('o.id', 'desc')
        .limit(200)
        .execute();
    const wanted = (s: BoardStage) => (filter === 'open' ? s === 'ready' || s === 'sent' || s === 'back' : filter === 'delivered' ? s === 'delivered' : s === filter);
    return rows
        .map((o): BoardRow => {
            const stage = orthoStage(o.status);
            return {
                key: `ortho:${o.id}`,
                source: 'ortho_lab',
                patient: { id: o.patient_id, name: `${o.first_name} ${o.last_name}`.trim() },
                treatment: null,
                work: `${serviceName(o.service)}${o.lab_code ? ` · ${o.lab_code}` : ''}`,
                lab: 'لابراتوار ارتو',
                stage,
                stage_label: BOARD_STAGES[stage],
                detail: ORDER_STATUS[o.status] ?? o.status,
                late: false,
                due_on: null,
                amount: null,
                invoice: null,
                settled: null,
                // The desk's case page when the lab has the case; a draft not yet there is on the patient's page.
                link: o.lab_case_id ? `/lab/cases/${o.lab_case_id}` : `/patients/${o.patient_id}`,
                job: null,
            };
        })
        .filter((r) => wanted(r.stage));
}

/**
 * The board's rows for a stage filter and a lab filter: the dental jobs (all labs, or one), then ORTHO Lab's orders
 * when the clinic has the lab module and the filter allows them. No side effects.
 */
export async function boardRows(clinicId: number, filter: BoardFilter = 'open', lab: BoardLab = 'all', orthoLab = false): Promise<BoardRow[]> {
    const dental =
        lab === 'ortho'
            ? []
            : (await listJobs(clinicId, JOB_FILTER[filter], typeof lab === 'number' ? lab : undefined))
                  .filter((j) => filter !== 'waiting_doctor' || jobStage(j) === 'waiting_doctor')
                  .filter((j) => filter !== 'ready' || jobStage(j) === 'ready')
                  .map(dentalRow);
    const ortho = orthoLab && (lab === 'all' || lab === 'ortho') ? await orthoRows(clinicId, filter) : [];
    return [...dental, ...ortho];
}

/** A count of the clinic's dental jobs matching `narrow`. */
async function countJobs(clinicId: number, narrow: (q: ReturnType<typeof jobsOf>) => ReturnType<typeof jobsOf>): Promise<number> {
    const r = await narrow(jobsOf(clinicId)).select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst();
    return Number(r?.n ?? 0);
}

const jobsOf = (clinicId: number) => db().selectFrom('lab_jobs as j').where('j.clinic_id', '=', clinicId);

/** Jobs waiting for the doctor's signature on their order (decisions/0291). */
const unsigned = (q: ReturnType<typeof jobsOf>) => q.where('j.status', '=', 'ready').where((eb) => eb.exists(eb.selectFrom('lab_job_orders as o').select('o.id').whereRef('o.job_id', '=', 'j.id').where('o.status', '!=', 'signed')));

/**
 * The counts on top of the board for this person: late jobs, orders waiting for the doctor's signature, work back in
 * the clinic, and, for `labwork.pay` alone, what the clinic owes the labs (each lab's positive balance) and how many
 * of their invoices are overdue. `clinicianId` narrows the jobs to one doctor's (a doctor's own dashboard card).
 * No side effects.
 */
export async function boardSummary(user: AuthUser, clinicianId?: number): Promise<BoardSummary> {
    const clinicId = user.clinic!.clinicId;
    const mine = (q: ReturnType<typeof jobsOf>) => (clinicianId ? q.where('j.clinician_id', '=', clinicianId) : q);
    const pays = user.can('labwork.pay');
    const [late, toSign, back, accounts, overdue] = await Promise.all([
        countJobs(clinicId, (q) => mine(q).where('j.status', '=', 'sent').where('j.due_on', '<', localDate())),
        countJobs(clinicId, (q) => unsigned(mine(q))),
        countJobs(clinicId, (q) => mine(q).where('j.status', 'in', ['received', 'try_in'])),
        pays ? labAccounts(clinicId) : null,
        pays ? overdueInvoices(clinicId) : null,
    ]);
    return {
        late,
        to_sign: toSign,
        back,
        owed: accounts ? accounts.reduce((sum, a) => sum + Math.max(a.balance, 0), 0) : null,
        overdue_invoices: overdue ? overdue.length : null,
    };
}

/**
 * The jobs at a lab due back today or earlier (`count`) and how many of them are already late (`late`), optionally one
 * doctor's: the morning huddle's lab line on «خانه» (owner's ask 2026-11-15). «late» is the board's own rule (sent,
 * due before today). One query; no side effects.
 */
export async function dueJobCounts(clinicId: number, today: IsoDate, clinicianId?: number): Promise<{ count: number; late: number }> {
    let q = jobsOf(clinicId).where('j.status', '=', 'sent').where('j.due_on', '<=', today);
    if (clinicianId) q = q.where('j.clinician_id', '=', clinicianId);
    const r = await q.select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.sum<number>(eb.case().when('j.due_on', '<', today).then(1).else(0).end()).as('late')]).executeTakeFirst();
    return { count: Number(r?.n ?? 0), late: Number(r?.late ?? 0) };
}

/** The lab filter's choices: every lab, ORTHO Lab when the clinic has it, then each dental lab. */
export async function boardLabs(clinicId: number, orthoLab: boolean): Promise<Array<{ value: string; label: string }>> {
    const labs = await clinicLabs(clinicId);
    return [{ value: 'all', label: 'همهٔ لابراتوارها' }, ...(orthoLab ? [{ value: 'ortho', label: 'لابراتوار ارتو' }] : []), ...labs.map((l) => ({ value: String(l.id), label: l.name }))];
}

/** Whether ORTHO Lab's orders belong on this clinic's board: the clinic has the lab module. */
export const boardHasOrthoLab = (clinicId: number): Promise<boolean> => moduleOn(clinicId, 'lab');

/** Read the lab filter from a query value: `ortho`, a lab id, else every lab. Pure. */
export function parseBoardLab(raw: string | undefined): BoardLab {
    if (raw === 'ortho') return 'ortho';
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : 'all';
}
