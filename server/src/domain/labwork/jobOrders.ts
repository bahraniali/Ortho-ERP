/**
 * The doctor's lab order (decisions/0291, owner's decisions 2026-11-09): the order a job made by a signed
 * session carries. It is generated, not typed from scratch: each lab work of a treatment has its own order
 * form (`order_fields`, services/labWorks.ts), prefilled when the job is made; the doctor reviews and signs it.
 *
 * Rules it guarantees:
 * - prefill: a field linked to a start question or a session action's field (`from`, picked on the treatment page,
 *   decisions/0301) takes that value; otherwise, as before (fields made before the link), the value of the same key
 *   from that visit's session form, else from the treatment's start answers; else the field's own default; a value
 *   the field does not accept is left out;
 * - a job whose order is not signed waits «در انتظار دستور پزشک» and cannot be sent (jobs.ts asks
 *   `orderBlocksSending`); a job recorded by hand has no order and is sent as before;
 * - only a doctor (`clinical.sign`) signs, with every required field filled; the signed order never changes;
 * - signing fixes the printed page as a document of the patient («مدارک», kind `lab_order`), in the
 *   letterhead and with the doctor's stamp of that moment: a later letterhead or price never changes it;
 * - signing gives the lab a link (/o/<token>) that opens that fixed page without an account; the token is
 *   random, kept sealed and as a keyed hash, works LINK_DAYS days and not for a cancelled job; the first
 *   opening marks the order «دیده شد»;
 * - the values are clinical, so they are sealed.
 * Never: change a signed order, show an order to a link that is expired or of a cancelled job, or reach
 * another clinic's job.
 */
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { blindIndex, open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { localDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import { cleanDetails, JAWS, surfaceWords, type ActionDef, type ActionField, type DetailValue } from '../clinical/catalogue.js';
import { readDetails } from '../clinical/sessions.js';
import { isTemplateCode } from '../clinical/templateShape.js';
import { printFrame } from '../clinic/appearance.js';
import { toothChart } from '../clinical/toothChart.js';
import { readStored, storeGenerated } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { CoreApiError, sendClinicMessage } from '../messaging/core.js';
import { jobDetail } from './jobs.js';
import { renderSlip, type PrintedOrder } from './slip.js';

/** The document kind and template of a signed order's fixed copy. */
export const ORDER_KIND = 'lab_order';
export const ORDER_TEMPLATE = 'lab_order@1';
/**
 * How long the lab's link works after signing: a work with try-ins goes back and forth for weeks (decided by
 * the development team under the owner's go 2026-11-09; to review).
 */
export const LINK_DAYS = 90;

const tokenHash = (token: string) => blindIndex(`lab-order:${token}`)!;

/** The public address of an order's link. */
export const orderLinkUrl = (token: string) => `${config.appUrl}/o/${token}`;

/** The order form as an action, so the catalogue's checks and wording serve it. */
const formOf = (fields: ActionField[]): ActionDef => ({ code: 'lab_order', label: 'دستور لابراتوار', enabled: true, fields });

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** What a linked order field reads: the start answers and each recorded action's values, by the action's code. */
export interface OrderLinks { start: Record<string, unknown>; actions: Record<string, Record<string, unknown>> }

/** The value a field's link (`from`) points at, or undefined without a link or a value. Pure. */
function linkedValue(f: ActionField, links: OrderLinks | undefined): unknown {
    if (!f.from || !links) return undefined;
    const v = f.from.source === 'start' ? links.start[f.from.key] : links.actions[f.from.action ?? '']?.[f.from.key];
    return isEmpty(v) ? undefined : v;
}

/**
 * The order's first values: each field from its link when it has one and that holds a value, else from the first
 * source that has its key (the session form, then the start answers: the fallback for fields made before links),
 * else its default; values the field does not accept are dropped. Pure.
 */
export function prefillOrder(fields: ActionField[], sources: Array<Record<string, unknown>>, links?: OrderLinks): Record<string, DetailValue> {
    const raw: Record<string, unknown> = {};
    for (const f of fields) {
        const linked = linkedValue(f, links);
        const from = sources.find((s) => !isEmpty(s[f.key]));
        raw[f.key] = linked !== undefined ? linked : from ? from[f.key] : f.default;
    }
    return cleanDetails(formOf(fields), raw, { partial: true }).data;
}

/** The order's values in words, [label, value], empty fields left out. Pure. */
export function orderLines(fields: ActionField[], values: Record<string, unknown>): Array<[string, string]> {
    return fields.flatMap((f): Array<[string, string]> => (isEmpty(values[f.key]) ? [] : [[f.label, valueWords(f, values[f.key])]]));
}

function valueWords(f: ActionField, v: unknown): string {
    const option = (x: unknown) => f.options.find((o) => o.value === x)?.label ?? String(x);
    switch (f.type) {
        case 'choice':
            return option(v);
        case 'multi':
            return (v as unknown[]).map(option).join('، ');
        case 'jaw':
            return JAWS[v as keyof typeof JAWS] ?? String(v);
        case 'teeth':
            return (v as number[]).map((t) => t.toLocaleString('fa-IR')).join('، ');
        case 'surfaces':
            return surfaceWords(v);
        case 'number':
            return `${Number(v).toLocaleString('fa-IR')}${f.unit ? ` ${f.unit}` : ''}`;
        default:
            return String(v);
    }
}

/** Teeth the order's teeth fields name. Pure. */
const orderTeeth = (fields: ActionField[], values: Record<string, unknown>) => fields.filter((f) => f.type === 'teeth').flatMap((f) => (values[f.key] as number[] | undefined) ?? []);

/** Every action the session recorded with its values, by code (later rows of a code over earlier), for linked fields. No side effects. */
export async function sessionActionValues(conn: Conn, sessionId: number): Promise<Record<string, Record<string, unknown>>> {
    const rows = await conn.selectFrom('clinical_actions').select(['code', 'details']).where('session_id', '=', sessionId).where('removed_at', 'is', null).orderBy('sort').execute();
    const out: Record<string, Record<string, unknown>> = {};
    for (const r of rows) out[r.code] = { ...(out[r.code] ?? {}), ...readDetails(r.details) };
    return out;
}

/** The values of the session's own forms (`tpl_*` actions), later ones over earlier, for the prefill. No side effects. */
export async function sessionFormValues(conn: Conn, sessionId: number): Promise<Record<string, unknown>> {
    const rows = await conn.selectFrom('clinical_actions').select(['code', 'details']).where('session_id', '=', sessionId).where('removed_at', 'is', null).orderBy('sort').execute();
    return Object.assign({}, ...rows.filter((r) => isTemplateCode(r.code)).map((r) => readDetails(r.details)));
}

/**
 * Give a just-made job its order, waiting for the doctor (inside the job's transaction). Inputs: the job, the
 * work's order form and its prefilled values. No audit of its own: the job's `lab_job.created` covers it.
 */
export async function createJobOrder(tx: Tx, clinicId: number, jobId: number, fields: ActionField[], values: Record<string, DetailValue>): Promise<void> {
    await tx.insertInto('lab_job_orders').values({ clinic_id: clinicId, job_id: jobId, fields: toJson(fields), answers: seal(JSON.stringify(values)) }).execute();
}

/**
 * A remade job's order: the failed job's form and values again, to sign anew, since the remake's reason may
 * change what the lab is asked. Nothing when the failed job had no order.
 */
export async function copyOrderForRemake(tx: Tx, fromJobId: number, toJobId: number): Promise<void> {
    const o = await tx.selectFrom('lab_job_orders').select(['clinic_id', 'fields', 'answers']).where('job_id', '=', fromJobId).executeTakeFirst();
    if (o) await tx.insertInto('lab_job_orders').values({ clinic_id: o.clinic_id, job_id: toJobId, fields: o.fields as string, answers: o.answers }).execute();
}

/** Whether the job's order still waits for the doctor, so the job cannot be sent. No side effects. */
export async function orderBlocksSending(conn: Conn, jobId: number): Promise<boolean> {
    const o = await conn.selectFrom('lab_job_orders').select('status').where('job_id', '=', jobId).executeTakeFirst();
    return !!o && o.status !== 'signed';
}

/** The order's state for the job lists: none, waiting for the doctor or signed, by job id. No side effects. */
export async function orderStates(conn: Conn, jobIds: number[]): Promise<Map<number, 'draft' | 'signed'>> {
    if (!jobIds.length) return new Map();
    const rows = await conn.selectFrom('lab_job_orders').select(['job_id', 'status']).where('job_id', 'in', jobIds).execute();
    return new Map(rows.map((r) => [r.job_id, r.status === 'signed' ? 'signed' : 'draft']));
}

/** A job's order as its page shows it. */
export interface JobOrderView {
    status: 'draft' | 'signed';
    fields: ActionField[];
    values: Record<string, unknown>;
    lines: Array<[string, string]>;
    signed: { doctor: string; at: string } | null;
    document_id: number | null;
    link: string | null;
    /** When the lab first opened the link; with the job's sent and received days, the order's state. */
    seen_at: string | null;
}

async function orderRow(conn: Conn, clinicId: number, jobId: number) {
    return conn
        .selectFrom('lab_job_orders as o')
        .leftJoin('staff as s', 's.id', 'o.signed_by')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .selectAll('o')
        .select('u.name as doctor')
        .where('o.job_id', '=', jobId)
        .where('o.clinic_id', '=', clinicId)
        .executeTakeFirst();
}

type OrderRow = NonNullable<Awaited<ReturnType<typeof orderRow>>>;

function viewOf(o: OrderRow): JobOrderView {
    const fields = readJson<ActionField[]>(o.fields as string, []);
    const values = JSON.parse(open(o.answers) ?? '{}') as Record<string, unknown>;
    const token = open(o.access_token);
    return {
        status: o.status === 'signed' ? 'signed' : 'draft',
        fields,
        values,
        lines: orderLines(fields, values),
        signed: o.signed_at ? { doctor: o.doctor ?? '—', at: o.signed_at.toISOString() } : null,
        document_id: o.document_id,
        link: token ? orderLinkUrl(token) : null,
        seen_at: o.seen_at?.toISOString() ?? null,
    };
}

/** A job's order, or null for a job without one. No side effects. */
export async function jobOrder(clinicId: number, jobId: number): Promise<JobOrderView | null> {
    const o = await orderRow(db(), clinicId, jobId);
    return o ? viewOf(o) : null;
}

const valuesSchema = z.object({ values: z.record(z.unknown()).default({}) });

/** The draft order of a clinic's job, locked for the change. Throws 404; ValidationError 'order' once signed. */
async function draftOrder(tx: Tx, clinicId: number, jobId: number) {
    const o = await tx.selectFrom('lab_job_orders').selectAll().where('job_id', '=', jobId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!o) throw new HttpError(404);
    if (o.status === 'signed') throw ValidationError.of('order', 'این دستور امضا شده و دیگر تغییر نمی‌کند.');
    return o;
}

/**
 * Keep the draft order's values (an assistant may fill it for the doctor). Input: `values` by field key; a
 * required field may still be empty. Throws 404; ValidationError 'order' (signed), `details.<key>`. Audited
 * `lab_order.saved`.
 */
export async function saveJobOrder(user: AuthUser, jobId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const { values } = parse(valuesSchema, input);
    await transaction(async (tx) => {
        const o = await draftOrder(tx, clinicId, jobId);
        const r = cleanDetails(formOf(readJson<ActionField[]>(o.fields as string, [])), values, { partial: true });
        if (Object.keys(r.errors).length) throw new ValidationError(r.errors);
        await tx.updateTable('lab_job_orders').set({ answers: seal(JSON.stringify(r.data)) }).where('id', '=', o.id).execute();
        await audit('lab_order.saved', { type: 'lab_job', id: jobId }, null, tx);
    });
}

/**
 * The doctor signs the order with its final values (owner 2026-11-09: generated, reviewed and signed by the
 * doctor). Input: `values` by field key, every required field filled. Result: the lab's link. Throws 404, 403
 * (not a doctor), ValidationError 'order' (already signed, or the job was cancelled), `details.<key>`. Side
 * effects: the fixed page stored as the patient's document of kind `lab_order`, the link's token, audit
 * `lab_order.signed` (and `document.generated` for the copy).
 */
export async function signJobOrder(user: AuthUser, jobId: number, input: unknown): Promise<{ link: string; document_id: number }> {
    const m = user.clinic!;
    if (!user.can('clinical.sign') || !m.isClinician) throw new HttpError(403, 'دستور لابراتوار را پزشک امضا می‌کند.');
    const { values } = parse(valuesSchema, input);
    const { job } = await jobDetail(m.clinicId, jobId);
    if (job.status === 'cancelled') throw ValidationError.of('order', 'این کار لغو شده است.');
    const pending = await orderRow(db(), m.clinicId, jobId);
    if (!pending) throw new HttpError(404);
    if (pending.status === 'signed') throw ValidationError.of('order', 'این دستور امضا شده و دیگر تغییر نمی‌کند.');
    const fields = readJson<ActionField[]>(pending.fields as string, []);
    const r = cleanDetails(formOf(fields), values);
    if (Object.keys(r.errors).length) throw new ValidationError(r.errors);
    const signedAt = new Date();
    const order: PrintedOrder = { lines: orderLines(fields, r.data), teeth: orderTeeth(fields, r.data), signed: { doctor: user.name, at: signedAt.toISOString() } };
    // The page is written once, now, in today's letterhead with this doctor's stamp, and kept as it is.
    const html = renderSlip(job, order, await printFrame(m.clinicId, { doctor: m.staffId }), jobAddress(job.id), (await toothChart(m.clinicId, job.patient.id)).picture);
    const file = await storeGenerated(m.clinicId, job.patient.id, html);
    const token = randomBytes(24).toString('base64url');
    const documentId = await transaction(async (tx) => {
        const o = await draftOrder(tx, m.clinicId, jobId);
        const d = await tx
            .insertInto('documents')
            .values({
                clinic_id: m.clinicId,
                patient_id: job.patient.id,
                treatment_id: job.treatment?.id ?? null,
                kind: ORDER_KIND,
                title: `دستور لابراتوار: ${job.title}`,
                // The clinic's own day, not UTC's (decisions/0299).
                taken_on: localDate(signedAt),
                file_path: file.path,
                mime: file.mime,
                size: file.size,
                sha256: createHash('sha256').update(html).digest('hex'),
                source: 'system',
                template: ORDER_TEMPLATE,
                created_by: user.id,
                accepted_by: user.id,
                accepted_at: signedAt,
            })
            .executeTakeFirstOrThrow();
        const id = Number(d.insertId);
        await tx
            .updateTable('lab_job_orders')
            .set({ status: 'signed', answers: seal(JSON.stringify(r.data)), signed_by: m.staffId, signed_at: signedAt, document_id: id, access_token: seal(token), access_hash: tokenHash(token), access_expires_at: new Date(signedAt.getTime() + LINK_DAYS * 86_400_000) })
            .where('id', '=', o.id)
            .execute();
        await audit('document.generated', { type: 'patient', id: job.patient.id }, { document: id, template: ORDER_TEMPLATE, source: { type: 'lab_job', id: jobId } }, tx);
        await audit('lab_order.signed', { type: 'patient', id: job.patient.id }, { job: jobId, document: id }, tx);
        return id;
    });
    return { link: orderLinkUrl(token), document_id: documentId };
}

/** The job's address in this clinic, what the page's QR holds. */
export const jobAddress = (jobId: number) => `${config.appUrl}/lab-work/${jobId}`;

/**
 * The job's printable page: the signed order's fixed copy when there is one, else today's page (a draft order
 * marked «پیش‌نویس», or a job recorded by hand). Throws 404. Side effects: audit `document.viewed` for the copy.
 */
export async function jobPage(clinicId: number, jobId: number): Promise<string> {
    const { job } = await jobDetail(clinicId, jobId);
    const o = await orderRow(db(), clinicId, jobId);
    if (o?.document_id) return (await storedPage(clinicId, o.document_id, job.patient.id)).toString('utf8');
    const v = o ? viewOf(o) : null;
    const order: PrintedOrder | null = v ? { lines: v.lines, teeth: orderTeeth(v.fields, v.values), signed: null } : null;
    return renderSlip(job, order, await printFrame(clinicId), jobAddress(job.id), (await toothChart(clinicId, job.patient.id)).picture);
}

async function storedPage(clinicId: number, documentId: number, patientId: number): Promise<Buffer> {
    const d = await db().selectFrom('documents').select(['id', 'file_path']).where('id', '=', documentId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!d?.file_path) throw new HttpError(404);
    const body = await readStored(d.file_path);
    await audit('document.viewed', { type: 'patient', id: patientId }, { document: d.id });
    return body;
}

/**
 * The lab opens its link (/o/<token>, no account): the fixed page of the signed order. Throws 404 for a bad or
 * expired link or a cancelled job. Side effects: the first opening marks the order seen; every opening is
 * audited `lab_order.viewed`.
 */
export async function openOrderByLink(token: string): Promise<Buffer> {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404);
    const o = await db()
        .selectFrom('lab_job_orders as o')
        .innerJoin('lab_jobs as j', 'j.id', 'o.job_id')
        .select(['o.id', 'o.clinic_id', 'o.job_id', 'o.document_id', 'o.access_expires_at', 'o.seen_at', 'j.patient_id', 'j.status'])
        .where('o.access_hash', '=', tokenHash(token))
        .executeTakeFirst();
    if (!o || !o.document_id || !o.access_expires_at || o.access_expires_at.getTime() < Date.now() || o.status === 'cancelled') throw new HttpError(404);
    const d = await db().selectFrom('documents').select('file_path').where('id', '=', o.document_id).where('clinic_id', '=', o.clinic_id).executeTakeFirst();
    if (!d?.file_path) throw new HttpError(404);
    const body = await readStored(d.file_path);
    if (!o.seen_at) await db().updateTable('lab_job_orders').set({ seen_at: new Date() }).where('id', '=', o.id).where('seen_at', 'is', null).execute();
    await audit('lab_order.viewed', { type: 'patient', id: o.patient_id }, { job: o.job_id, clinic: o.clinic_id, first: !o.seen_at });
    return body;
}

/**
 * Text the signed order's link to the lab's phone when it is a mobile, like a letter's link. Result: whether the
 * SMS was accepted. Throws 404; ValidationError 'order' (not signed), 'phone' (the lab has no mobile). Side
 * effects: the SMS through the clinic's wallet; audit `lab_order.link_sent`.
 */
export async function smsOrderLink(user: AuthUser, jobId: number): Promise<boolean> {
    const clinicId = user.clinic!.clinicId;
    const { job } = await jobDetail(clinicId, jobId);
    const o = await jobOrder(clinicId, jobId);
    if (!o?.link) throw ValidationError.of('order', 'اول دستور پزشک امضا شود.');
    const mobile = normalizeMobile(job.lab.phone ?? '');
    if (!mobile) throw ValidationError.of('phone', 'تلفن این لابراتوار موبایل نیست؛ پیوند را کپی کنید و بفرستید.');
    const clinic = await db().selectFrom('clinics').select('name').where('id', '=', clinicId).executeTakeFirstOrThrow();
    try {
        await sendClinicMessage(clinicId, { to: mobile, key: `lab-order-${jobId}`, channel: 'sms', text: `${clinic.name}\nسفارش لابراتوار «${job.title}»:\n${o.link}` });
    } catch (e) {
        if (e instanceof ValidationError || e instanceof CoreApiError) return false;
        throw e;
    }
    await audit('lab_order.link_sent', { type: 'patient', id: job.patient.id }, { job: jobId });
    return true;
}

/** A signed order's state beside its document in «مدارک»: its job and when it was sent, seen by the lab and back. */
export interface OrderDocumentState { job_id: number; sent_at: string | null; seen_at: string | null; back_at: string | null }

/** The states of the orders whose fixed copies are among `documentIds`, by document id. No side effects. */
export async function orderDocumentStates(clinicId: number, documentIds: number[]): Promise<Map<number, OrderDocumentState>> {
    if (!documentIds.length) return new Map();
    const rows = await db()
        .selectFrom('lab_job_orders as o')
        .innerJoin('lab_jobs as j', 'j.id', 'o.job_id')
        .select(['o.document_id', 'o.job_id', 'o.seen_at', 'j.sent_at', 'j.received_at'])
        .where('o.clinic_id', '=', clinicId)
        .where('o.document_id', 'in', documentIds)
        .execute();
    return new Map(rows.map((r) => [r.document_id!, { job_id: r.job_id, sent_at: r.sent_at?.toISOString() ?? null, seen_at: r.seen_at?.toISOString() ?? null, back_at: r.received_at?.toISOString() ?? null }]));
}

