/**
 * Lab jobs («کار لابراتوار», decisions/0203): a crown, bridge, denture or guard sent to a dental lab for
 * one patient, usually as part of a treatment, followed from «آماده ارسال» to «تحویل بیمار».
 *
 * Rules it guarantees (owner's decisions 2026-11-01, the rest decided by the development team under the
 * owner's go; to review):
 * - the cycle: ready → sent → received → (try_in → sent again for adjustment)* → delivered; a job still
 *   out after its due day is «دیرکرد»; a job that failed is remade: it ends as `remade` and a new job
 *   takes its place, at no cost when the lab is at fault; a job not yet sent may be cancelled;
 * - only the clinic records a step (no portal or link for the lab, owner 2026-11-01);
 * - sending warns when the patient still owes the clinic and goes only once the sender confirms it
 *   (owner 2026-11-01: a warning, not a block);
 * - the lab's cost is owed once, when the work first comes back (`lab_ledger`, kind `cost`);
 * - a job may carry its planned rounds (decisions/0290: the try-ins of the treatment's lab work, then
 *   delivery): sending takes the next round's days for the due day, and going on to a planned round needs
 *   no note; the plan can be changed per patient (`planJob`: an extra try-in, a later date);
 * - a job a signed session made carries the doctor's order (decisions/0291, jobOrders.ts): until the doctor
 *   signs it the job is «در انتظار دستور پزشک» and cannot be sent; a remake's order is signed again;
 * - every step is kept (`lab_job_events`) and audited `lab_job.<step>`.
 * Never: reach another clinic's jobs or labs, or delete a job.
 */
import { sql, type Selectable } from 'kysely';
import type { LabJobs } from '../../db/schema.js';
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, isIsoDate, jalaliLabel, localDate, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { jobBilling, type JobBilling } from './invoices.js';
import { copyOrderForRemake, orderBlocksSending } from './jobOrders.js';
import { queueReadyNotice } from './labTasks.js';

export const JOB_STATUSES = { ready: 'آماده ارسال', sent: 'ارسال‌شده', received: 'رسیده', try_in: 'امتحان', delivered: 'تحویل بیمار', remade: 'بازسازی شد', cancelled: 'لغو شد' } as const;
export type JobStatus = keyof typeof JOB_STATUSES;

/** The steps a job may take from each status. */
const NEXT: Record<JobStatus, Array<JobStatus | 'remake'>> = {
    ready: ['sent', 'cancelled'],
    sent: ['received', 'remake'],
    received: ['try_in', 'delivered', 'remake'],
    try_in: ['sent', 'delivered', 'remake'],
    delivered: [],
    remade: [],
    cancelled: [],
};

/** Statuses of a job still in the clinic's hands or the lab's. */
export const OPEN_STATUSES: JobStatus[] = ['ready', 'sent', 'received', 'try_in'];

/** A job's due day when nothing says otherwise: a week, the usual turnaround of a crown. */
const DEFAULT_TURNAROUND = 7;

/** A lab job as the pages show it. */
export interface LabJobView {
    id: number;
    patient: { id: number; name: string };
    treatment: { id: number; service: string } | null;
    lab: { id: number; name: string; phone: string | null };
    clinician: string | null;
    title: string;
    teeth: number[];
    shade: string | null;
    note: string | null;
    cost: number;
    status: JobStatus;
    status_label: string;
    /** Out at the lab after its due day. */
    late: boolean;
    due_on: string | null;
    sent_at: string | null;
    received_at: string | null;
    delivered_at: string | null;
    remake_of: number | null;
    remake_reason: string | null;
    /**
     * Its planned rounds (decisions/0290): the try-ins, then «تحویل» (its `days` null = the price line's
     * turnaround); `round` is the index of the round at the lab or next to go. Empty when none was planned.
     */
    plan: Array<{ name: string; days: number | null; optional: boolean }>;
    round: number;
    /** Made automatically by a signed session (decisions/0290). */
    ordered_by_session: boolean;
    /** What it owes the lab, its invoice and whether that is settled (decisions/0292). */
    billing: JobBilling;
    /** The doctor's order (decisions/0291): none (recorded by hand), waiting for the doctor, or signed. */
    order: 'draft' | 'signed' | null;
    /** The steps open now, for the buttons. */
    next: Array<JobStatus | 'remake'>;
    created_at: string;
}

const isLate = (status: string, dueOn: string | null) => status === 'sent' && !!dueOn && dueOn < localDate();

/** Job rows of a clinic with their names, newest first; `where` narrows them. */
async function jobRows(conn: Conn, clinicId: number, narrow: (q: ReturnType<typeof baseQuery>) => ReturnType<typeof baseQuery>) {
    return narrow(baseQuery(conn, clinicId)).orderBy('j.id', 'desc').execute();
}

function baseQuery(conn: Conn, clinicId: number) {
    return conn
        .selectFrom('lab_jobs as j')
        .innerJoin('patients as p', 'p.id', 'j.patient_id')
        .innerJoin('dental_labs as l', 'l.id', 'j.lab_id')
        .leftJoin('patient_treatments as t', 't.id', 'j.treatment_id')
        .leftJoin('services as s', 's.id', 't.service_id')
        .leftJoin('staff as st', 'st.id', 'j.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .leftJoin('lab_invoice_jobs as ij', 'ij.job_id', 'j.id')
        .leftJoin('lab_invoices as iv', 'iv.id', 'ij.invoice_id')
        .leftJoin('lab_job_orders as o', 'o.job_id', 'j.id')
        .selectAll('j')
        .select(['p.first_name', 'p.last_name', 'l.name as lab_name', 'l.phone as lab_phone', 's.name as service', 'u.name as clinician_name', 'o.status as order_status'])
        .select(['ij.amount as invoiced', 'iv.id as invoice_id', 'iv.number as invoice_number', 'iv.amount as invoice_amount', sql<number | string | null>`(SELECT SUM(pl.amount) FROM lab_ledger pl WHERE pl.invoice_id = iv.id AND pl.kind = 'payment')`.as('invoice_paid')])
        .where('j.clinic_id', '=', clinicId);
}

type JobRow = Awaited<ReturnType<typeof jobRows>>[number];

interface JobStep { name: string; days: number; optional?: boolean }

/** A job's try-in rounds as stored; none for a job recorded by hand. */
const stepsOf = (raw: unknown): JobStep[] => readJson<JobStep[]>(raw as string | null, []) ?? [];

/** The planned rounds: the try-ins, then delivery; empty when the job has none planned. Pure. */
function planOf(steps: JobStep[], finalDays: number | null): LabJobView['plan'] {
    if (!steps.length) return [];
    return [...steps.map((x) => ({ name: x.name, days: x.days, optional: !!x.optional })), { name: 'تحویل', days: finalDays, optional: false }];
}

function viewOf(r: JobRow): LabJobView {
    const status = r.status as JobStatus;
    const plan = planOf(stepsOf(r.steps), r.final_days);
    const due = r.due_on ? String(r.due_on).slice(0, 10) : null;
    const order = r.order_status ? (r.order_status === 'signed' ? 'signed' : 'draft') : null;
    // A job ready to go but whose order the doctor has not signed waits for the doctor, not the clinic (decisions/0291).
    const waits = status === 'ready' && order === 'draft';
    return {
        id: r.id,
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() },
        treatment: r.treatment_id && r.service ? { id: r.treatment_id, service: r.service } : null,
        lab: { id: r.lab_id, name: r.lab_name, phone: r.lab_phone },
        clinician: r.clinician_name,
        title: r.title,
        teeth: readJson<number[]>(r.teeth, []),
        shade: r.shade,
        note: r.note,
        cost: Number(r.cost),
        status,
        status_label: waits ? 'در انتظار دستور پزشک' : (JOB_STATUSES[status] ?? r.status),
        late: isLate(status, due),
        due_on: due,
        sent_at: r.sent_at?.toISOString() ?? null,
        received_at: r.received_at?.toISOString() ?? null,
        delivered_at: r.delivered_at?.toISOString() ?? null,
        remake_of: r.remake_of,
        remake_reason: r.remake_reason,
        plan,
        round: Math.min(status === 'ready' ? 0 : Math.max(r.rounds - 1, 0), Math.max(plan.length - 1, 0)),
        ordered_by_session: r.session_id !== null,
        billing: jobBilling(r),
        order,
        next: (NEXT[status] ?? []).filter((x) => !(waits && x === 'sent')),
        created_at: r.created_at.toISOString(),
    };
}

/** The filters of «کار لابراتوار»: still open, out at a lab, late, back in the clinic, or finished. */
export const JOB_FILTERS = { open: 'همهٔ کارهای باز', ready: 'آماده ارسال', out: 'در لابراتوار', late: 'دیرکرد', back: 'رسیده و امتحان', done: 'تحویل‌شده' } as const;
export type JobFilter = keyof typeof JOB_FILTERS;

/**
 * The clinic's jobs for a filter, optionally of one lab or of one doctor (`clinicianId`, the
 * dashboard's «لابراتوار من», decisions/0239), 200 at most. No side effects.
 */
export async function listJobs(clinicId: number, filter: JobFilter = 'open', labId?: number, clinicianId?: number): Promise<LabJobView[]> {
    const rows = await jobRows(db(), clinicId, (q) => {
        let out = labId ? q.where('j.lab_id', '=', labId) : q;
        if (clinicianId) out = out.where('j.clinician_id', '=', clinicianId);
        if (filter === 'open') out = out.where('j.status', 'in', OPEN_STATUSES);
        if (filter === 'ready') out = out.where('j.status', '=', 'ready');
        if (filter === 'out' || filter === 'late') out = out.where('j.status', '=', 'sent');
        if (filter === 'late') out = out.where('j.due_on', '<', localDate());
        if (filter === 'back') out = out.where('j.status', 'in', ['received', 'try_in']);
        if (filter === 'done') out = out.where('j.status', '=', 'delivered');
        return out.limit(200);
    });
    return rows.map(viewOf);
}

/** A patient's jobs, open ones first. No side effects. */
export async function patientJobs(clinicId: number, patientId: number): Promise<LabJobView[]> {
    const views = (await jobRows(db(), clinicId, (q) => q.where('j.patient_id', '=', patientId))).map(viewOf);
    return views.sort((a, b) => Number(OPEN_STATUSES.includes(b.status)) - Number(OPEN_STATUSES.includes(a.status)));
}

/** One job of the clinic with its steps. Throws 404. No side effects. */
export async function jobDetail(clinicId: number, id: number) {
    const [row] = await jobRows(db(), clinicId, (q) => q.where('j.id', '=', id));
    if (!row) throw new HttpError(404);
    const events = await db()
        .selectFrom('lab_job_events as e')
        .leftJoin('users as u', 'u.id', 'e.created_by')
        .select(['e.id', 'e.status', 'e.note', 'e.created_at', 'u.name as by'])
        .where('e.job_id', '=', id)
        .orderBy('e.id')
        .execute();
    return { job: viewOf(row), events: events.map((e) => ({ id: e.id, status: e.status, label: JOB_STATUSES[e.status as JobStatus] ?? e.status, note: e.note, at: e.created_at.toISOString(), by: e.by })) };
}

const createSchema = z.object({
    lab_id: z.coerce.number().int().positive(),
    price_id: z.coerce.number().int().positive().nullable().optional(),
    treatment_id: z.coerce.number().int().positive().nullable().optional(),
    title: z.string().trim().max(160).optional(),
    teeth: z.array(z.coerce.number().int().min(11).max(85)).max(32).default([]),
    shade: z.string().trim().max(40).optional(),
    note: z.string().trim().max(1000).optional(),
    cost: z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS, 'مبلغ بیش از حد است.').nullable().optional(),
});

/**
 * Record a job for a patient, ready to send: the lab and its price line (the line names it and prices
 * it unless a title or cost is given), the treatment it belongs to, the teeth, shade and note. The
 * doctor is the treatment's, or the writer when they are a doctor. Result: the job id. Throws 404 for
 * another clinic's patient; ValidationError `lab_id`, `price_id`, `treatment_id`, `title`. Side effect:
 * audit `lab_job.created`.
 */
export async function createJob(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const v = parse(createSchema, input);
    const lab = await db().selectFrom('dental_labs').select(['id', 'is_active']).where('id', '=', v.lab_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!lab?.is_active) throw ValidationError.of('lab_id', 'لابراتوار را انتخاب کنید.');
    const price = v.price_id ? await db().selectFrom('dental_lab_prices').select(['name', 'price']).where('id', '=', v.price_id).where('lab_id', '=', lab.id).executeTakeFirst() : undefined;
    if (v.price_id && !price) throw ValidationError.of('price_id', 'این کار در فهرست این لابراتوار نیست.');
    const treatment = v.treatment_id ? await db().selectFrom('patient_treatments').select(['id', 'clinician_id']).where('id', '=', v.treatment_id).where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst() : undefined;
    if (v.treatment_id && !treatment) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار نیست.');
    const title = v.title || price?.name;
    if (!title) throw ValidationError.of('title', 'کار لابراتوار را بنویسید یا از فهرست قیمت انتخاب کنید.');
    return transaction(async (tx) => {
        const r = await tx
            .insertInto('lab_jobs')
            .values({
                clinic_id: clinicId,
                patient_id: patientId,
                treatment_id: treatment?.id ?? null,
                lab_id: lab.id,
                price_id: v.price_id ?? null,
                clinician_id: treatment?.clinician_id ?? (user.clinic!.isClinician ? user.clinic!.staffId : null),
                title,
                teeth: v.teeth.length ? toJson([...new Set(v.teeth)].sort((a, b) => a - b)) : null,
                shade: v.shade || null,
                note: v.note || null,
                cost: v.cost ?? Number(price?.price ?? 0),
                created_by: user.id,
            })
            .executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await event(tx, clinicId, id, 'ready', null, user.id);
        await audit('lab_job.created', { type: 'patient', id: patientId }, { job: id, lab: lab.id }, tx);
        return id;
    });
}

const moveSchema = z.object({
    to: z.enum(['remake', ...Object.keys(JOB_STATUSES)] as [string, ...string[]]),
    note: z.string().trim().max(300).optional(),
    due_on: z.string().refine(isIsoDate, 'تاریخ درست نیست.').nullable().optional(),
    /** The sender saw the patient's debt and sends anyway. */
    confirm_unpaid: z.boolean().default(false),
    /** A remake the lab owes: the new job costs nothing. */
    lab_pays: z.boolean().default(true),
});

/** What moving a job did: the job now in hand (the new one after a remake). */
export interface MoveResult { id: number }

/**
 * Take one step of a job's cycle. Inputs: `to` (a status or `remake`), a note (required to send back
 * for adjustment and to remake), the due day when sending (default: the price line's turnaround, else
 * a week), `confirm_unpaid` when the patient owes money, `lab_pays` for a remake. Throws 404; ValidationError
 * `to` (a step the job cannot take), `note`, `confirm_unpaid` (the patient's debt, to confirm). Side
 * effects: the step kept and audited `lab_job.<to>`; on the first return the lab's cost owed
 * (`lab_ledger`); on each return the patient's «کار شما رسید» queued when the clinic's policy is on
 * (labTasks.ts); on a remake a new job ready to send.
 */
export async function moveJob(user: AuthUser, id: number, input: unknown): Promise<MoveResult> {
    const clinicId = user.clinic!.clinicId;
    // Another clinic's job is not found before its form is read.
    if (!(await db().selectFrom('lab_jobs').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
    const v = parse(moveSchema, input);
    return transaction(async (tx) => {
        const job = await tx.selectFrom('lab_jobs').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!job) throw new HttpError(404);
        const status = job.status as JobStatus;
        const to = v.to as JobStatus | 'remake';
        if (!NEXT[status]?.includes(to)) throw ValidationError.of('to', `کار «${JOB_STATUSES[status]}» به این مرحله نمی‌رود.`);
        // Going on to a planned round (e.g. from «رکورد بایت» to «امتحان مومی») needs no words; an unplanned return does.
        const backForAdjustment = to === 'sent' && status === 'try_in' && !hasPlannedRound(job);
        if ((to === 'remake' || backForAdjustment) && !v.note) throw ValidationError.of('note', to === 'remake' ? 'دلیل بازسازی را بنویسید.' : 'بنویسید چه چیزی باید اصلاح شود.');
        if (to === 'remake') return { id: await remake(tx, user, job, v.note!, v.lab_pays) };
        if (to === 'sent' && (await orderBlocksSending(tx, id))) throw ValidationError.of('to', 'دستور پزشک هنوز امضا نشده است؛ کار پیش از امضای پزشک فرستاده نمی‌شود.');
        if (to === 'sent') await checkDebt(tx, job, v.confirm_unpaid);
        const now = new Date();
        const set: Record<string, unknown> = { status: to };
        if (to === 'sent') {
            set.sent_at = now;
            set.due_on = v.due_on ?? addDays(localDate(), await roundDays(tx, job));
            set.rounds = job.rounds + 1;
        }
        if (to === 'received' && !job.received_at) set.received_at = now;
        if (to === 'delivered') set.delivered_at = now;
        await tx.updateTable('lab_jobs').set(set).where('id', '=', id).execute();
        // The lab is owed its price once, when the work first comes back (decisions/0203).
        if (to === 'received' && Number(job.cost) > 0) {
            await tx.insertInto('lab_ledger').values({ clinic_id: clinicId, lab_id: job.lab_id, job_id: id, kind: 'cost', amount: Number(job.cost), effect: Number(job.cost), note: job.title, created_by: user.id }).onDuplicateKeyUpdate({ id: sql`id` }).execute();
        }
        // The patient may be told their work is back, when the clinic's policy says so (decisions/0293).
        if (to === 'received') await queueReadyNotice(tx, job);
        await event(tx, clinicId, id, to, v.note || null, user.id);
        await audit(`lab_job.${to}`, { type: 'patient', id: job.patient_id }, { job: id }, tx);
        return { id };
    });
}

/** Refuse to send while the patient owes money, unless the sender confirmed (owner 2026-11-01: warn, not block). */
async function checkDebt(tx: Tx, job: { clinic_id: number; patient_id: number; treatment_id: number | null }, confirmed: boolean): Promise<void> {
    if (confirmed) return;
    let q = tx.selectFrom('patient_ledger').select((eb) => eb.fn.sum<number>('effect').as('s')).where('clinic_id', '=', job.clinic_id).where('patient_id', '=', job.patient_id);
    if (job.treatment_id) q = q.where('treatment_id', '=', job.treatment_id);
    const owed = Number((await q.executeTakeFirst())?.s ?? 0);
    if (owed > 0) throw ValidationError.of('confirm_unpaid', `بیمار ${owed.toLocaleString('fa-IR')} ریال ${job.treatment_id ? 'برای این درمان ' : ''}بدهکار است. اگر با این حال ارسال می‌کنید، تأیید کنید.`);
}

/** Whether the job's plan still has a round after the ones already sent. */
const hasPlannedRound = (job: { steps: unknown; rounds: number }) => stepsOf(job.steps).length > 0 && job.rounds <= stepsOf(job.steps).length;

/**
 * Days of the job's next round: its planned try-in's, else its delivery round's (decisions/0290), else the
 * price line's turnaround, else a week. No side effects.
 */
export async function roundDays(conn: Conn, job: { steps: unknown; rounds: number; final_days: number | null; price_id: number | null }): Promise<number> {
    const steps = stepsOf(job.steps);
    if (job.rounds < steps.length) return steps[job.rounds].days;
    return job.final_days ?? (await turnaround(conn, job.price_id));
}

/** Working days a price line usually takes, else a week. */
async function turnaround(conn: Conn, priceId: number | null): Promise<number> {
    if (!priceId) return DEFAULT_TURNAROUND;
    const p = await conn.selectFrom('dental_lab_prices').select('turnaround_days').where('id', '=', priceId).executeTakeFirst();
    return p?.turnaround_days ?? DEFAULT_TURNAROUND;
}

/** End a job as remade and open its replacement, ready to send; free when the lab is at fault. */
async function remake(tx: Tx, user: AuthUser, job: Selectable<LabJobs>, reason: string, labPays: boolean): Promise<number> {
    await tx.updateTable('lab_jobs').set({ status: 'remade' }).where('id', '=', job.id).execute();
    await event(tx, job.clinic_id, job.id, 'remade', reason, user.id);
    const r = await tx
        .insertInto('lab_jobs')
        .values({
            clinic_id: job.clinic_id,
            patient_id: job.patient_id,
            treatment_id: job.treatment_id,
            lab_id: job.lab_id,
            price_id: job.price_id,
            work_key: job.work_key,
            clinician_id: job.clinician_id,
            title: job.title,
            teeth: job.teeth,
            shade: job.shade,
            note: job.note,
            steps: job.steps,
            final_days: job.final_days,
            cost: labPays ? 0 : Number(job.cost),
            remake_of: job.id,
            remake_reason: reason,
            created_by: user.id,
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await copyOrderForRemake(tx, job.id, id);
    await event(tx, job.clinic_id, id, 'ready', reason, user.id);
    await audit('lab_job.remake', { type: 'patient', id: job.patient_id }, { job: job.id, remake: id, lab_pays: labPays }, tx);
    return id;
}

async function event(tx: Tx, clinicId: number, jobId: number, status: string, note: string | null, by: number): Promise<void> {
    await tx.insertInto('lab_job_events').values({ clinic_id: clinicId, job_id: jobId, status, note, created_by: by }).execute();
}

/**
 * The treatments among `treatmentIds` with work out at a lab, and the earliest due day of it, for the
 * bundle card's «در انتظار لابراتوار» (decisions/0203). No side effects.
 */
export async function labWaits(conn: Conn, clinicId: number, treatmentIds: number[]): Promise<Map<number, string | null>> {
    const out = new Map<number, string | null>();
    if (!treatmentIds.length) return out;
    const rows = await conn.selectFrom('lab_jobs').select(['treatment_id', 'due_on']).where('clinic_id', '=', clinicId).where('treatment_id', 'in', treatmentIds).where('status', '=', 'sent').orderBy('due_on').execute();
    for (const r of rows) if (r.treatment_id && !out.has(r.treatment_id)) out.set(r.treatment_id, r.due_on ? String(r.due_on).slice(0, 10) : null);
    return out;
}

/**
 * A patient's jobs not yet back from the lab (still to send, or out), oldest first, for a visit that waits for
 * the lab (decisions/0111, 0290): booking it warns while any is out. No side effects.
 */
export async function awaitedJobs(conn: Conn, clinicId: number, patientId: number): Promise<Array<{ id: number; title: string; status: string; due_on: string | null }>> {
    const rows = await conn.selectFrom('lab_jobs').select(['id', 'title', 'status', 'due_on']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('status', 'in', ['ready', 'sent']).orderBy('id').execute();
    return rows.map((r) => ({ ...r, due_on: r.due_on ? String(r.due_on).slice(0, 10) : null }));
}

/** One line for a warning: «پلاک هاولی (ارسال‌شده، تحویل 25 آبان 1405)». */
export const awaitedJobsText = (jobs: Array<{ title: string; status: string; due_on: string | null }>) =>
    jobs.map((j) => `${j.title} (${JOB_STATUSES[j.status as JobStatus] ?? j.status}${j.due_on && j.status === 'sent' ? `، تحویل ${jalaliLabel(j.due_on as IsoDate)}` : ''})`).join('، ');

const planSchema = z.object({
    steps: z.array(z.object({ name: z.string().trim().min(1, 'نام مرحله را بنویسید.').max(60), days: z.coerce.number().int().min(1).max(180), optional: z.boolean().default(false) })).max(10),
    final_days: z.coerce.number().int().min(1).max(180).nullable().default(null),
    due_on: z.string().refine(isIsoDate, 'تاریخ درست نیست.').nullable().optional(),
});

/**
 * Change one patient's job plan (decisions/0290, owner 2026-11-09: an extra try-in, a later date): its try-in
 * rounds, the delivery round's days, and its due day. Throws 404; ValidationError `job` when the job is closed,
 * `steps.*`, `due_on`. Side effect: audit `lab_job.planned`.
 */
export async function planJob(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const job = await db().selectFrom('lab_jobs').select(['id', 'patient_id', 'status']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!job) throw new HttpError(404);
    const v = parse(planSchema, input);
    if (!OPEN_STATUSES.includes(job.status as JobStatus)) throw ValidationError.of('job', 'این کار بسته شده است.');
    const set: Record<string, unknown> = { steps: v.steps.length ? toJson(v.steps) : null, final_days: v.final_days };
    if (v.due_on !== undefined) set.due_on = v.due_on;
    await transaction(async (tx) => {
        await tx.updateTable('lab_jobs').set(set).where('id', '=', id).execute();
        await audit('lab_job.planned', { type: 'patient', id: job.patient_id }, { job: id, steps: v.steps.length, due_on: v.due_on ?? null }, tx);
    });
}
