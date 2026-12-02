/**
 * «لابراتوار» in the clinic: the doctor's ORTHO Lab cases and everything the lab's doctor panel did
 * with them (phase 3, decisions/0034: doctors and secretaries enter only at clinic.ortho.ir; the lab's
 * panel sends them here). Lists, one case as the doctor sees it, the draft order form, messages,
 * documents, plans and clinical actions, batches and parcels; all live from the lab's case desk
 * (docs/lab-api.md «case desk»).
 *
 * Guarantees: every call names one clinician of this clinic as the doctor (the one the session
 * picked, else the acting clinician, else the first; `labActorFor`), so a user only ever reaches the
 * lab cases of their own clinic's doctors; the lab enforces who may decide (doctor or owner; a
 * secretary may ask) and answers 404 for anyone else's case; amounts leave here in rials; files are
 * relayed once, inline only when they are images, PDFs or videos.
 * Never: keep the lab's cases, messages or files here (the lab is the record), or audit message text.
 */
import type { Request } from 'express';
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { labActorFor, type AppActor } from '../app/actor.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { lab, labFile, type LabFile } from './client.js';
import { viaLab } from './orders.js';
import { DOCTOR_ROLES } from '../identity/roles.js';

/** The lab's tomans in this app's rials. */
const rials = (toman: unknown): number | null => (toman === null || toman === undefined || toman === '' ? null : Math.round(Number(toman)) * 10);

/** Any staff member of a clinic with the lab module may open the desk; the lab decides the rest by role. */
export function assertDeskUser(user: AuthUser): void {
    if (!user.clinic) throw new HttpError(403);
}

/** The clinicians of this clinic a desk can work for, for the doctor picker. */
export async function deskDoctors(clinicId: number): Promise<Array<{ id: number; name: string }>> {
    return db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['u.id', 'u.name'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_clinician', '=', 1)
        // A provider who is not a doctor (an assistant, decisions/0312) is never this clinic's doctor outside it.
        .where('s.role', 'in', DOCTOR_ROLES)
        .where('s.is_active', '=', 1)
        .orderBy('s.id')
        .execute();
}

/** The actor for desk calls: the doctor the session picked (`labDoctor`), checked against this clinic's staff. */
export async function deskActor(req: Request): Promise<AppActor> {
    assertDeskUser(req.user());
    const picked = req.session.labDoctor;
    return labActorFor(req.user(), picked ? { app_doctor_user_id: picked } : null);
}

/** Remember which of the clinic's doctors the desk works for; 404 for anyone not a clinician here. */
export async function pickDoctor(req: Request, userId: number): Promise<void> {
    const doctors = await deskDoctors(req.user().clinic!.clinicId);
    if (!doctors.some((d) => d.id === userId)) throw new HttpError(404);
    req.session.labDoctor = userId;
}

export interface DeskCase {
    id: number;
    code: string | null;
    status: string;
    step: string | null;
    patient_name: string | null;
    service: string | null;
    clinic_patient_id: number | null;
    waiting_doctor: boolean;
    unread: boolean;
    submitted_at: string | null;
    updated_at: string | null;
}

/** The doctor's lab cases, newest first, with `waiting_doctor` and `unread` for the «منتظر شما» list. */
export async function deskCases(actor: AppActor): Promise<DeskCase[]> {
    const r = await viaLab(() => lab(actor).get<{ cases: Array<Record<string, unknown>> }>('/cases'));
    return r.cases.map((c) => ({
        id: Number(c.id),
        code: (c.code as string | null) ?? null,
        status: String(c.status),
        step: (c.step as string | null) ?? null,
        patient_name: (c.patient_name as string | null) ?? null,
        service: (c.service as string | null) ?? null,
        clinic_patient_id: (c.clinic_patient_id as number | null) ?? null,
        waiting_doctor: !!c.waiting_doctor,
        unread: !!c.unread,
        submitted_at: (c.submitted_at as string | null) ?? null,
        updated_at: (c.updated_at as string | null) ?? null,
    }));
}

type Obj = Record<string, any>;
const list = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

function invoiceView(i: Obj) {
    return {
        id: i.id,
        number: i.number ?? null,
        title: i.title ?? null,
        status: i.status,
        total_rials: rials(i.total) ?? 0,
        paid_rials: rials(i.paid) ?? 0,
        due_rials: (rials(i.total) ?? 0) - (rials(i.paid) ?? 0),
        installments: list(i.installments).map((n) => ({ id: n.id, label: n.label, amount_rials: rials(n.amount) ?? 0, paid_rials: rials(n.paid) ?? 0, due_date: n.due_date, blocking: !!n.blocking, overdue: !!n.overdue })),
    };
}

function planView(p: Obj) {
    const quote: Obj = p.quote ?? {};
    return {
        id: p.id,
        version_no: p.version_no,
        status: p.status,
        treatment_summary: p.treatment_summary ?? null,
        limitations: p.limitations ?? null,
        duration_weeks: p.duration_weeks ?? null,
        upper_stages: p.upper_stages ?? null,
        lower_stages: p.lower_stages ?? null,
        animation_url: p.animation?.url ?? null,
        has_video: !!p.animation?.video,
        price_rials: rials(p.price),
        installments: list(quote.installments).map((i) => ({ label: i.label ?? '', amount_rials: rials(i.amount), due_days: i.due_days ?? null })),
        doctor_note: p.doctor_note ?? null,
        published_at: p.published_at ?? null,
        decided_at: p.decided_at ?? null,
        decisions: list(p.decisions).map((d) => ({ decision: d.decision, body: d.body ?? null, created_at: d.created_at ?? null })),
    };
}

/**
 * The lab case as the doctor sees it, shaped for the clinic's page: phases, documents, messages,
 * plans, clinical actions, batches and parcels, invoices in rials, and the order form of a draft.
 * Errors: 404 another doctor's case, 503 lab down. Side effect at the lab: the conversation is read.
 */
export async function deskCase(actor: AppActor, caseId: number) {
    const v = await viaLab(() => lab(actor).get<Obj>(`/cases/${caseId}/view`));
    const c: Obj = v.case ?? {};
    const treatment: Obj = v.treatment ?? {};
    const production: Obj | null = v.production ?? null;
    const billing: Obj | null = v.billing ?? null;
    return {
        case: {
            id: c.id,
            code: c.code ?? null,
            status: c.status,
            patient: c.patient?.name ?? null,
            service: c.service?.name ?? null,
            submitted_at: c.submitted_at ?? null,
            due_date: c.due_date ?? null,
            completed_at: c.completed_at ?? null,
            cancel_reason: c.cancel_reason ?? null,
            shipping_address: c.shipping_address ?? null,
            clinic_patient_id: v.clinic_patient_id ?? null,
        },
        steps: list(v.steps).map((s) => ({ key: s.type ?? s.key ?? s.label, label: s.label, status: s.status })),
        documents: list(v.documents).map((d) => ({ id: d.id, label: d.doc_label ?? null, name: d.name, ext: d.ext, size: d.size, review_status: d.review_status, review_note: d.review_note ?? null, created_at: d.created_at })),
        requirements: list(v.documentRequirements).map((r) => ({ key: r.key, label: r.label, required: !!r.required })),
        messages: list(v.messages).map((m) => ({ id: m.id, kind: m.kind, body: m.body, author: m.author, from_doctor: !!m.from_doctor, resolved_at: m.resolved_at ?? null, created_at: m.created_at })),
        plans: list(treatment.proposals).map(planView),
        pay_on_approve: treatment.payOnApprove ?? null,
        action_types: (treatment.actionTypes as Record<string, { label?: string } | string>) ?? {},
        action_sets: list(treatment.actionSets).map((s) => ({
            id: s.id,
            version_no: s.version_no,
            status: s.status,
            note: s.note ?? null,
            published_at: s.published_at ?? null,
            items: list(s.items).map((i) => ({ id: i.id, action_type: i.action_type, jaw: i.jaw, stage_from: i.stage_from, stage_to: i.stage_to, teeth: i.teeth ?? [], doctor_instruction: i.doctor_instruction ?? null })),
            decisions: list(s.decisions).map((d) => ({ decision: d.decision, body: d.body ?? null, created_at: d.created_at ?? null })),
        })),
        production: production
            ? {
                  batches: list(production.batches).map((b) => ({ id: b.id, label: b.label, status: b.status, stage_from: b.stage_from, stage_to: b.stage_to, aligners: b.aligners, needed_by: b.needed_by ?? null, doctor_approved_at: b.doctor_approved_at ?? null })),
                  shipments: list(production.shipments).map((s) => ({ id: s.id, status: s.status, carrier: s.carrier ?? null, tracking_code: s.tracking_code ?? null, shipped_at: s.shipped_at ?? null, delivered_at: s.delivered_at ?? null, batches: s.batches ?? [] })),
                  awaiting_doctor: production.awaiting_doctor ?? null,
                  can_refine: !!production.can_refine,
              }
            : null,
        billing: billing ? { invoices: list(billing.invoices).map(invoiceView), credit_rials: rials(billing.credit) ?? 0, pending_targets: (billing.pending_targets as number[]) ?? [] } : null,
        order_form: v.order_form ?? null,
        can_decide: !!v.can?.decide,
    };
}

/** A relayed lab file as the browser gets it: inline only for types a browser shows safely. */
export function safeFile(f: LabFile): LabFile & { inline: boolean } {
    const mime = f.mime.split(';')[0].trim().toLowerCase();
    // Why: anything else (HTML, SVG, archives) on this origin could run script; it is a download.
    const inline = /^(image\/(jpeg|png|webp)|application\/pdf|video\/(mp4|webm|quicktime))$/.test(mime);
    return { ...f, mime: inline ? mime : 'application/octet-stream', inline };
}

/** The bytes of one doctor-visible document of the case. Errors: 404, 503. */
export async function deskDocument(actor: AppActor, caseId: number, documentId: number) {
    return safeFile(await viaLab(() => labFile(actor, `/cases/${caseId}/documents/${documentId}/file`)));
}

/** The uploaded simulation video of a published plan. Errors: 404, 503. */
export async function deskAnimation(actor: AppActor, caseId: number, planId: number) {
    return safeFile(await viaLab(() => labFile(actor, `/cases/${caseId}/plans/${planId}/animation`)));
}

const orderSchema = z.object({
    order_data: z.record(z.string(), z.unknown()).default({}),
    address_id: z.number().int().positive().nullable().optional(),
    save_preferences: z.boolean().optional(),
});

/** Save a draft's answers and delivery address (the lab validates them as its own form does). */
export async function saveOrder(actor: AppActor, caseId: number, input: unknown) {
    const v = parse(orderSchema, input);
    return viaLab(() => lab(actor).put(`/cases/${caseId}/order`, v));
}

/** Send the draft to the lab. Errors: 422 with what is still missing. Audit `lab.case_submitted`. */
export async function submitCase(actor: AppActor, caseId: number): Promise<void> {
    await viaLab(() => lab(actor).post(`/cases/${caseId}/submit`));
    await audit('lab.case_submitted', null, { case_id: caseId });
}

/** Throw a draft away. Audit `lab.case_draft_deleted`. */
export async function deleteDraft(actor: AppActor, caseId: number): Promise<void> {
    await viaLab(() => lab(actor).del(`/cases/${caseId}`));
    await audit('lab.case_draft_deleted', null, { case_id: caseId });
}

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/**
 * Add one file to a lab case (a draft, an open case, a requested record). The lab sniffs the bytes
 * and takes JPG, PNG, WebP, PDF or STL only. Errors: 422 too big or refused by the lab.
 */
export async function uploadDocument(actor: AppActor, caseId: number, name: string, kind: string | null, data: Buffer): Promise<void> {
    if (!data.length) throw ValidationError.of('file', 'فایلی انتخاب نشده است.');
    if (data.length > MAX_UPLOAD_BYTES) throw ValidationError.of('file', 'حجم فایل باید کمتر از ۱۵ مگابایت باشد.');
    await viaLab(() => lab(actor).post(`/cases/${caseId}/documents`, { documents: [{ name: name.slice(0, 200) || 'document', kind: kind || undefined, base64: data.toString('base64') }] }));
    await audit('lab.case_document_sent', null, { case_id: caseId, size: data.length });
}

/** Remove a file from a draft (the lab refuses once the order is sent). */
export async function deleteDocument(actor: AppActor, caseId: number, documentId: number): Promise<void> {
    await viaLab(() => lab(actor).del(`/cases/${caseId}/documents/${documentId}`));
}

const textSchema = (key: string, max: number, message: string) => z.object({ [key]: z.string().trim().min(1, message).max(max) });

/** A message to the lab, signed by the lab with the acting person's name. */
export async function sendMessage(actor: AppActor, caseId: number, input: unknown): Promise<void> {
    const v = parse(textSchema('body', 4000, 'پیام را بنویسید.'), input) as { body: string };
    await viaLab(() => lab(actor).post(`/cases/${caseId}/messages`, { body: v.body }));
}

/** The requested records are uploaded: the lab's review continues. */
export async function recordsSupplied(actor: AppActor, caseId: number, input: unknown): Promise<void> {
    const v = parse(z.object({ body: z.string().trim().max(2000).nullable().optional() }), input);
    await viaLab(() => lab(actor).post(`/cases/${caseId}/records-supplied`, { body: v.body || null }));
}

/** A refinement after the first parcel or completion. Doctor or owner (the lab refuses a secretary). */
export async function revise(actor: AppActor, caseId: number, input: unknown): Promise<void> {
    const v = parse(textSchema('reason', 2000, 'بنویسید چه اصلاحی لازم است.'), input) as { reason: string };
    await viaLab(() => lab(actor).post(`/cases/${caseId}/revise`, { reason: v.reason }));
    await audit('lab.case_revision', null, { case_id: caseId });
}

/** A new draft with the previous answers. Result: the new lab case id. */
export async function reorder(actor: AppActor, caseId: number): Promise<number> {
    const r = await viaLab(() => lab(actor).post<{ case_id: number }>(`/cases/${caseId}/reorder`));
    await audit('lab.case_reordered', null, { from: caseId, case_id: r.case_id });
    return r.case_id;
}

/** Take back a plan approval nothing was paid for. Doctor or owner. */
export async function unapprove(actor: AppActor, caseId: number): Promise<void> {
    await viaLab(() => lab(actor).post(`/cases/${caseId}/unapprove`));
    await audit('lab.plan_unapproved', null, { case_id: caseId });
}

const decisionSchema = z.object({
    decision: z.enum(['approve', 'question', 'revision', 'reject']),
    body: z.string().trim().max(4000).nullable().optional(),
    key: z.string().trim().min(8).max(64),
});

/**
 * The doctor's decision on a plan of this case (approve, ask, ask for changes, reject); a reason is
 * needed unless approving. Same lab call as the order screen's (decisions/0021). Audit `lab.plan_decided`.
 */
export async function decidePlan(actor: AppActor, caseId: number, planId: number, input: unknown): Promise<void> {
    const v = parse(decisionSchema, input);
    if (v.decision !== 'approve' && !v.body) throw ValidationError.of('body', 'توضیح خود را بنویسید.');
    await viaLab(() => lab(actor).post(`/lab/cases/${caseId}/plans/${planId}/decision`, { decision: v.decision, body: v.body || null, idempotency_key: v.key }));
    await audit('lab.plan_decided', null, { case_id: caseId, plan: planId, decision: v.decision });
}

/** The doctor's answer to clinical actions (approve, ask, ask for changes). */
export async function decideActions(actor: AppActor, caseId: number, setId: number, input: unknown): Promise<void> {
    const v = parse(decisionSchema.extend({ decision: z.enum(['approve', 'question', 'revision']) }), input);
    if (v.decision !== 'approve' && !v.body) throw ValidationError.of('body', 'توضیح خود را بنویسید.');
    await viaLab(() => lab(actor).post(`/cases/${caseId}/action-sets/${setId}/decision`, { decision: v.decision, body: v.body || null, idempotency_key: v.key }));
}

/** The go-ahead for the next batch. */
export async function approveBatch(actor: AppActor, caseId: number, batchId: number): Promise<void> {
    await viaLab(() => lab(actor).post(`/cases/${caseId}/batches/${batchId}/approve`));
}

/** Ask for a queued batch around a date (Gregorian YYYY-MM-DD); the lab decides. */
export async function requestBatchDate(actor: AppActor, caseId: number, batchId: number, input: unknown): Promise<void> {
    const v = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاریخ را انتخاب کنید.'), note: z.string().trim().max(500).nullable().optional() }), input);
    await viaLab(() => lab(actor).post(`/cases/${caseId}/batches/${batchId}/request-date`, { date: v.date, note: v.note || null }));
}

/** The parcel reached the clinic. */
export async function confirmDelivery(actor: AppActor, caseId: number, shipmentId: number): Promise<void> {
    await viaLab(() => lab(actor).post(`/cases/${caseId}/shipments/${shipmentId}/delivered`));
}
