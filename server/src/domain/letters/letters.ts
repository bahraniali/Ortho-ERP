/**
 * Letters and referrals (phase 6.1, decisions/0086): one letter about one patient to one recipient,
 * written from a template, with the patient's documents the recipient may see.
 *
 * Rules:
 * - a letter is written as a draft (anyone who drafts clinical work, `clinical.draft`) and sent under
 *   a doctor's name: only a doctor (`clinical.sign`) sends it, as its signer (owner's design
 *   2026-10-27: the doctor's order goes out over the doctor's signature);
 * - once sent the letter is locked: subject, body, recipient and attachments never change again, and
 *   only its lifecycle moves on; a draft that should not go is cancelled, never deleted;
 * - the body names the patient, so it is sealed; attachments are ids of this patient's own documents;
 * - opening a letter is opening the patient's record: audited `patient.viewed`;
 * - requested work is picked first and makes its own letters, one per specialty, each naming only its
 *   own work (decisions/0201): «{کار}» in the text follows the request until sending fixes it, and a
 *   referral never goes without a request.
 * Never: show or change another clinic's letters, or attach another patient's documents.
 */
import { db, transaction } from '../../db/index.js';
import { rememberRecipient } from './colleagues.js';
import { readJson, toJson } from '../../db/json.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { normalizeMobile } from '../../lib/text.js';
import { jalaliLabel, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { cleanSvg } from '../../lib/svg.js';
import { audit } from '../audit/audit.js';
import { markTeeth } from '../clinical/chartMarks.js';
import { activeTreatments } from '../clinical/sessions.js';
import { toothChart } from '../clinical/toothChart.js';
import type { ChartView } from '../services/definition.js';
import type { AuthUser } from '../identity/users.js';
import { BASE_KIND_LABELS } from '../patients/documentCatalogue.js';
import { CoreApiError, sendClinicMessage } from '../messaging/core.js';
import { issueLink, linkUrl } from './access.js';
import { replyOf, type LetterReply } from './replies.js';
import { cleanRequest, fillWork, requestSentence, requestTeeth, splitRequest, toothWords, type RequestItem } from './requests.js';
import { fillPlaceholders, PURPOSES, RECIPIENT_KINDS, REPLY_KINDS, templateOf, type LetterTemplate, type Purpose, type RecipientKind, type ReplyKind } from './templates.js';
import { DOCTOR_ROLES, type Role } from '../identity/roles.js';

export const LETTER_STATUSES = { draft: 'پیش‌نویس', sent: 'ارسال‌شده', opened: 'دیده‌شده', acknowledged: 'تأییدشده', answered: 'پاسخ‌داده‌شده', closed: 'بسته', cancelled: 'لغوشده' } as const;
export type LetterStatus = keyof typeof LETTER_STATUSES;

/** A letter as the pages show it. */
export interface LetterView {
    id: number;
    status: LetterStatus;
    status_label: string;
    purpose: Purpose;
    purpose_label: string;
    template: { code: string; version: number };
    patient: { id: number; name: string };
    treatment: { id: number; service: string } | null;
    recipient: { kind: RecipientKind; kind_label: string; name: string | null; specialty: string | null; mobile: string | null; staff_id: number | null; colleague: string | null };
    /** Subject and body as read, «{کار}» filled from the request. */
    subject: string;
    body: string;
    /** A draft's own text, «{کار}» still in it, for the editor; null once sent. */
    frame: { subject: string; body: string } | null;
    attachments: Array<{ id: number; title: string }>;
    /** What the recipient is asked to do (decisions/0087): the items, each in words, and every tooth named three ways. */
    request: { items: RequestItem[]; sentences: string[]; teeth: Array<{ fdi: number; words: string }> };
    /**
     * The patient's odontogram on the letter (decisions/0322): the template's view and its picture (cleaned SVG),
     * the requested teeth framed on «معمولی». A sent letter's is the one frozen at sending; a draft's is the
     * patient's current one. Null when there is none to show: no picture, or «معمولی» with no teeth asked.
     */
    chart: { view: ChartView; picture: string } | null;
    /** The view the letter's template names, for the browser that draws the picture at sending. */
    chart_view: ChartView;
    reply_kind: ReplyKind;
    reply_label: string;
    requires_ack: boolean;
    clinician: { id: number; name: string } | null;
    sent: { at: string; by: string | null; method: string | null } | null;
    /** When the recipient first opened the link with a code (decisions/0088). */
    opened_at: string | null;
    /** The recipient's read-back confirmation, with the name they typed. */
    acknowledged: { at: string; name: string } | null;
    /** The recipient's answer (decisions/0089). */
    reply: LetterReply | null;
    /** When the clinic closed the letter, and why when it had no answer. */
    closed: { at: string; reason: string | null } | null;
    created_at: string;
}

const ageOf = (birth: string | null) => {
    if (!birth) return '';
    const years = Math.floor((Date.now() - new Date(birth).getTime()) / (365.25 * 86_400_000));
    return years > 0 ? `${years.toLocaleString('fa-IR')} ساله` : '';
};

const staffName = async (staffId: number | null) =>
    staffId ? ((await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('u.name').where('s.id', '=', staffId).executeTakeFirst())?.name ?? null) : null;

/** The patient's latest document of each kind the template suggests, in that treatment when there is one. */
async function suggestedAttachments(clinicId: number, patientId: number, treatmentId: number | null, kinds: string[]): Promise<number[]> {
    if (!kinds.length) return [];
    const rows = await db().selectFrom('documents').select(['id', 'kind', 'treatment_id']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('kind', 'in', kinds).orderBy('id', 'desc').execute();
    return kinds.flatMap((k) => {
        const of = rows.filter((r) => r.kind === k);
        const pick = of.find((r) => treatmentId && r.treatment_id === treatmentId) ?? of[0];
        return pick ? [pick.id] : [];
    });
}

const createSchema = z.object({ template: z.string().max(40), treatment_id: z.coerce.number().int().positive().nullable().optional() });
const workSchema = z.object({ items: z.unknown(), treatment_id: z.coerce.number().int().positive().nullable().optional() });

/** The patient and treatment a new letter is about. Throws 404 (another clinic's patient), ValidationError 'treatment_id'. */
async function letterAbout(clinicId: number, patientId: number, treatmentId: number | null | undefined) {
    const patient = await db().selectFrom('patients').select(['id', 'first_name', 'last_name', 'birth_date']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const treatments = await activeTreatments(db(), clinicId, patientId);
    if (treatmentId && !treatments.some((t) => t.id === treatmentId)) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار نیست.');
    const treatment = treatmentId ? treatments.find((t) => t.id === treatmentId)! : treatments.length === 1 ? treatments[0] : null;
    return { patient, treatment };
}

/** A template in use, refused when the clinic switched it off. */
async function activeTemplate(clinicId: number, code: string, field: string) {
    const template = await templateOf(clinicId, code);
    if (!template.active) throw ValidationError.of(field, `الگوی «${template.name}» خاموش است؛ آن را در «الگوهای نامه» روشن کنید.`);
    return template;
}

/**
 * Insert one draft: the template's subject and body with the placeholders filled («{کار}» stays, it is
 * the request's), its suggested attachments and read-back setting, and the request items when given.
 * The doctor is the treatment's, or the writer when they are a doctor. Side effect: audit `letter.created`.
 */
async function writeDraft(user: AuthUser, about: Awaited<ReturnType<typeof letterAbout>>, template: LetterTemplate, extra: { specialty?: string | null; items?: RequestItem[] } = {}): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const { patient, treatment } = about;
    const treatmentDoctor = treatment ? (await db().selectFrom('patient_treatments').select('clinician_id').where('id', '=', treatment.id).executeTakeFirst())?.clinician_id ?? null : null;
    const clinicianId = user.clinic!.isClinician ? user.clinic!.staffId : treatmentDoctor;
    const clinic = await db().selectFrom('clinics').select('name').where('id', '=', clinicId).executeTakeFirstOrThrow();
    const specialty = extra.specialty ?? template.specialty;
    const values = {
        '{بیمار}': `${patient.first_name} ${patient.last_name}`.trim(),
        '{سن}': ageOf(patient.birth_date),
        '{درمان}': treatment?.service ?? 'درمان ارتودنسی',
        '{پزشک}': (await staffName(clinicianId)) ?? '',
        '{مطب}': clinic.name,
        '{گیرنده}': specialty,
        '{تاریخ}': jalaliLabel(localDate()),
    };
    const attachments = await suggestedAttachments(clinicId, patient.id, treatment?.id ?? null, template.attachment_kinds);
    const r = await db()
        .insertInto('letters')
        .values({
            clinic_id: clinicId,
            patient_id: patient.id,
            treatment_id: treatment?.id ?? null,
            template_code: template.code,
            template_version: template.version,
            purpose: template.purpose,
            recipient_kind: template.recipient_kind,
            recipient_specialty: specialty || null,
            subject: fillPlaceholders(template.subject, values),
            body: seal(fillPlaceholders(template.body, values))!,
            attachments: toJson(attachments),
            request: extra.items?.length ? toJson(extra.items) : null,
            chart_view: template.chart_view,
            reply_kind: template.reply_kind,
            requires_ack: template.requires_ack ? 1 : 0,
            clinician_id: clinicianId,
            created_by: user.id,
        })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('letter.created', { type: 'patient', id: patient.id }, { letter: id, template: `${template.code}@${template.version}` });
    return id;
}

/**
 * Write a new draft from a template for a patient (a letter that asks for no work: an opinion, a
 * clearance, a report). Result: the letter id. Throws 404 (another clinic's patient, unknown
 * template), ValidationError 'template' (switched off), 'treatment_id'. Side effect: audit `letter.created`.
 */
export async function createLetter(user: AuthUser, patientId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(createSchema, input);
    const about = await letterAbout(clinicId, patientId, v.treatment_id);
    return writeDraft(user, about, await activeTemplate(clinicId, v.template, 'template'));
}

/**
 * Write the letters a piece of requested work needs (decisions/0201): the work is picked first, tooth
 * by tooth, and split into one draft per specialty (requests.ts `splitRequest`), each framed by its
 * template, addressed to that specialty and holding its own items. Result: the new letters' ids, in
 * order. Throws 404, ValidationError 'treatment_id', cleanRequest's ('request…'), 'request' when
 * nothing was asked or a template is switched off. Side effect: audit `letter.created` per letter.
 */
export async function createLettersFromWork(user: AuthUser, patientId: number, input: unknown): Promise<number[]> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(workSchema, input);
    const about = await letterAbout(clinicId, patientId, v.treatment_id);
    const items = cleanRequest(v.items ?? []);
    if (!items.length) throw ValidationError.of('request', 'دست‌کم یک کار درخواستی انتخاب کنید.');
    const letters = splitRequest(items);
    const templates = await Promise.all(letters.map((l) => activeTemplate(clinicId, l.template, 'request')));
    const ids: number[] = [];
    for (const [k, l] of letters.entries()) ids.push(await writeDraft(user, about, templates[k], { specialty: l.specialty, items: l.items }));
    return ids;
}

/** A letter row of this clinic, or 404. */
async function letterRow(clinicId: number, id: number) {
    const row = await db().selectFrom('letters').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    return row;
}

/** The documents of this patient among `ids`, with their titles, in the order given. */
async function patientDocuments(clinicId: number, patientId: number, ids: number[]): Promise<Array<{ id: number; title: string }>> {
    if (!ids.length) return [];
    const rows = await db().selectFrom('documents').select(['id', 'kind', 'title', 'taken_on']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('id', 'in', ids).execute();
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.flatMap((id) => {
        const d = byId.get(id);
        return d ? [{ id, title: [d.title || BASE_KIND_LABELS[d.kind] || d.kind, d.taken_on ? jalaliLabel(String(d.taken_on).slice(0, 10)) : null].filter(Boolean).join(' · ') }] : [];
    });
}

const draftSchema = z.object({
    recipient_name: z.string().trim().max(150).default(''),
    recipient_specialty: z.string().trim().max(100).default(''),
    recipient_mobile: z.string().trim().max(20).default(''),
    recipient_staff_id: z.coerce.number().int().positive().nullable().optional(),
    subject: z.string().trim().min(2, 'موضوع را بنویسید.').max(200),
    body: z.string().trim().min(10, 'متن کوتاه است.').max(6000, 'متن بیش از حد بلند است.'),
    attachments: z.array(z.coerce.number().int().positive()).max(30).default([]),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
});

/**
 * Change a draft: recipient, subject, body, attachments and its doctor. Throws 404, ValidationError
 * 'letter' (no longer a draft), 'recipient_mobile', 'recipient_staff_id', 'attachments',
 * 'clinician_id'. Side effect: audit `letter.updated`.
 */
export async function updateDraft(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(draftSchema, input);
    const row = await letterRow(clinicId, id);
    if (row.status !== 'draft') throw ValidationError.of('letter', 'نامهٔ ارسال‌شده تغییر نمی‌کند.');
    const mobile = v.recipient_mobile ? normalizeMobile(v.recipient_mobile) : null;
    if (v.recipient_mobile && !mobile) throw ValidationError.of('recipient_mobile', 'شمارهٔ همراه درست نیست.');
    const staffIds = [v.recipient_staff_id, v.clinician_id].filter((x): x is number => !!x);
    const staff = staffIds.length ? await db().selectFrom('staff').select(['id', 'is_clinician', 'role']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('id', 'in', staffIds).execute() : [];
    if (v.recipient_staff_id && !staff.some((s) => s.id === v.recipient_staff_id)) throw ValidationError.of('recipient_staff_id', 'همکار پیدا نشد.');
    // A letter is signed by a doctor; a provider who is not one (decisions/0312) does not sign it.
    if (v.clinician_id && !staff.some((s) => s.id === v.clinician_id && s.is_clinician && DOCTOR_ROLES.includes(s.role as Role))) throw ValidationError.of('clinician_id', 'پزشک پیدا نشد.');
    const attachments = [...new Set(v.attachments)];
    if ((await patientDocuments(clinicId, row.patient_id, attachments)).length !== attachments.length) throw ValidationError.of('attachments', 'مدرک پیوست از پروندهٔ همین بیمار نیست.');
    await db()
        .updateTable('letters')
        .set({
            recipient_name: v.recipient_name || null,
            recipient_specialty: v.recipient_specialty || null,
            recipient_mobile: mobile,
            recipient_staff_id: row.recipient_kind === 'internal' ? (v.recipient_staff_id ?? null) : null,
            subject: v.subject,
            body: seal(v.body)!,
            attachments: toJson(attachments),
            clinician_id: v.clinician_id ?? row.clinician_id,
        })
        .where('id', '=', id)
        .where('status', '=', 'draft')
        .execute();
    await audit('letter.updated', { type: 'patient', id: row.patient_id }, { letter: id });
}

/** A request block as the pages show it. */
function requestView(items: RequestItem[]): LetterView['request'] {
    return { items, sentences: items.map(requestSentence), teeth: requestTeeth(items).map((fdi) => ({ fdi, words: toothWords(fdi) })) };
}

/**
 * Set a draft's request block (decisions/0087): the actions asked of the recipient, each checked like
 * a chair action. Throws 404, ValidationError 'letter' (not a draft) and cleanRequest's.
 * Side effect: audit `letter.updated`.
 */
export async function updateRequest(user: AuthUser, id: number, input: unknown): Promise<void> {
    const items = cleanRequest((input as { items?: unknown } | null)?.items ?? []);
    const row = await letterRow(user.clinic!.clinicId, id);
    if (row.status !== 'draft') throw ValidationError.of('letter', 'نامهٔ ارسال‌شده تغییر نمی‌کند.');
    await db().updateTable('letters').set({ request: items.length ? toJson(items) : null }).where('id', '=', id).where('status', '=', 'draft').execute();
    await audit('letter.updated', { type: 'patient', id: row.patient_id }, { letter: id, request: items.length });
}

/**
 * Why a draft cannot go yet, or null: a recipient to address it to, its doctor, and for a referral the
 * work it asks for (decisions/0201: a referral's text names only its request, so it needs one).
 */
function notReady(row: Awaited<ReturnType<typeof letterRow>>): [string, string] | null {
    if (row.purpose === 'referral' && !readJson<RequestItem[]>(row.request, []).length) return ['request', 'کار درخواستی این ارجاع را انتخاب کنید.'];
    if (row.recipient_kind === 'internal' ? !row.recipient_staff_id : !row.recipient_name && !row.recipient_specialty) return ['recipient_name', 'گیرندهٔ نامه را بنویسید.'];
    if (!row.clinician_id) return ['clinician_id', 'پزشکِ امضاکنندهٔ نامه را انتخاب کنید.'];
    return null;
}

const sendSchema = z.object({
    method: z.enum(['print', 'link']).default('print'),
    /** The patient's chart in the letter's view as the browser drew it (decisions/0322); the server's own when left out. */
    picture: z.string().max(2_000_000).nullish(),
});

/** The patient's current chart picture in a view, while it is fresh (toothChart.ts); null when the browser must draw it. */
async function currentPicture(clinicId: number, patientId: number, view: ChartView): Promise<string | null> {
    const chart = await toothChart(clinicId, patientId);
    return view === 'perio' ? chart.perioPicture : chart.picture;
}

/** The letter's chart as LetterView shows it: perio as it is, «معمولی» only with requested teeth, framed. */
function letterChart(view: ChartView, picture: string | null, teeth: number[]): LetterView['chart'] {
    if (!picture) return null;
    if (view === 'perio') return { view, picture };
    return teeth.length ? { view, picture: markTeeth(picture, teeth) } : null;
}

/** What sending gave back: the recipient's link when sent by link, and whether its SMS went. */
export interface SendResult { link: string | null; sms: boolean }

/**
 * Send a draft under its doctor's name: printed or handed over (`print`), or by a secure link
 * (`link`, decisions/0088) the recipient opens with a one-time code. It is locked and goes out under
 * its doctor's name, so the sender must be that doctor (`clinical.sign`). A letter to a colleague in
 * the clinic is never sent by link: it goes to their «برای من» list (`internal`, decisions/0091). Throws 404, 403 (not the letter's
 * doctor), ValidationError 'letter' (not a draft, or a link to a colleague) and notReady's.
 * Side effects: audit `letter.sent`; for a link, an SMS with the link to the recipient's mobile when
 * there is one (best effort: a refused SMS leaves the link for the clinic to pass on).
 */
export async function sendLetter(user: AuthUser, id: number, input: unknown = {}): Promise<SendResult> {
    const m = user.clinic!;
    const { method, picture } = parse(sendSchema, input);
    const chartPicture = picture ? cleanSvg(picture) : null;
    const sent = await transaction(async (tx) => {
        const row = await tx.selectFrom('letters').selectAll().where('id', '=', id).where('clinic_id', '=', m.clinicId).forUpdate().executeTakeFirst();
        if (!row) throw new HttpError(404);
        if (row.status !== 'draft') throw ValidationError.of('letter', 'این نامه پیش‌تر ارسال یا لغو شده است.');
        const missing = notReady(row);
        if (missing) throw ValidationError.of(...missing);
        if (!user.can('clinical.sign') || row.clinician_id !== m.staffId) throw new HttpError(403, 'نامه را پزشکِ امضاکننده‌اش ارسال می‌کند.');
        if (method === 'link' && row.recipient_kind === 'internal') throw ValidationError.of('letter', 'نامه به همکار داخل مطب با پیوند فرستاده نمی‌شود.');
        // A colleague's letter goes to their «برای من» list, not on paper (decisions/0091).
        const how = row.recipient_kind === 'internal' ? 'internal' : method;
        // The text is fixed as sent: «{کار}» becomes the request's work for good (decisions/0201).
        const items = readJson<RequestItem[]>(row.request, []);
        await tx
            .updateTable('letters')
            .set({
                status: 'sent',
                send_method: how,
                sent_by: user.id,
                sent_at: new Date(),
                subject: fillWork(row.subject, items),
                body: seal(fillWork(open(row.body) ?? '', items))!,
                // The chart is frozen with the letter (decisions/0322): what the recipient sees never changes after.
                chart_picture: seal(chartPicture ?? (await currentPicture(m.clinicId, row.patient_id, row.chart_view as ChartView))),
            })
            .where('id', '=', id)
            .execute();
        const token = method === 'link' ? await issueLink(tx, id) : null;
        // The recipient joins «پزشکان همکار», so the next letter to them is picked, not typed (decisions/0283).
        if (row.recipient_kind !== 'internal') await rememberRecipient(tx, m.clinicId, { name: row.recipient_name, specialty: row.recipient_specialty, mobile: row.recipient_mobile });
        await audit('letter.sent', { type: 'patient', id: row.patient_id }, { letter: id, method: how }, tx);
        return { token, mobile: row.recipient_mobile };
    });
    if (!sent.token) return { link: null, sms: false };
    const link = linkUrl(sent.token);
    return { link, sms: sent.mobile ? await smsLink(m.clinicId, id, sent.mobile, link) : false };
}

/** Text the recipient their link. Result: whether the SMS was accepted; never throws for a refused SMS. */
async function smsLink(clinicId: number, letterId: number, mobile: string, link: string): Promise<boolean> {
    const clinic = await db().selectFrom('clinics').select('name').where('id', '=', clinicId).executeTakeFirstOrThrow();
    try {
        await sendClinicMessage(clinicId, { to: mobile, key: `letter-link-${letterId}`, channel: 'sms', text: `${clinic.name}\nنامه‌ای برای شما فرستاده شد:\n${link}` });
        return true;
    } catch (e) {
        if (e instanceof ValidationError || e instanceof CoreApiError) return false;
        throw e;
    }
}

/** Cancel a draft that should not go; it stays in the record as cancelled. Throws 404, ValidationError 'letter'. Audited `letter.cancelled`. */
export async function cancelLetter(user: AuthUser, id: number): Promise<void> {
    const row = await letterRow(user.clinic!.clinicId, id);
    if (row.status !== 'draft') throw ValidationError.of('letter', 'فقط پیش‌نویس لغو می‌شود.');
    await db().updateTable('letters').set({ status: 'cancelled' }).where('id', '=', id).where('status', '=', 'draft').execute();
    await audit('letter.cancelled', { type: 'patient', id: row.patient_id }, { letter: id });
}

/** A letter with its body, attachments and names. Throws 404. Side effect: audit `patient.viewed`. */
export async function letterView(user: AuthUser, id: number): Promise<LetterView> {
    const view = await viewOf(user.clinic!.clinicId, id);
    await audit('patient.viewed', { type: 'patient', id: view.patient.id }, { for: 'letter', letter: id });
    return view;
}

/**
 * A letter as its recipient reads it through the link (decisions/0088), without the clinic's own
 * fields (the recipient's mobile, the staff id). The caller has checked the code; no audit here,
 * opening was audited as `letter.opened`. Throws 404.
 */
export async function recipientView(clinicId: number, id: number): Promise<Omit<LetterView, 'recipient'> & { recipient: { name: string | null; specialty: string | null } }> {
    const { recipient, ...view } = await viewOf(clinicId, id);
    return { ...view, recipient: { name: recipient.name, specialty: recipient.specialty } };
}

/** A letter with its names, attachments and request. Throws 404. No side effects. */
async function viewOf(clinicId: number, id: number): Promise<LetterView> {
    const row = await letterRow(clinicId, id);
    const [patient, treatment, attachments, clinician, sender, colleague] = await Promise.all([
        db().selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', row.patient_id).executeTakeFirstOrThrow(),
        row.treatment_id ? db().selectFrom('patient_treatments as t').innerJoin('services as s', 's.id', 't.service_id').select(['t.id', 's.name as service']).where('t.id', '=', row.treatment_id).executeTakeFirst() : undefined,
        patientDocuments(clinicId, row.patient_id, readJson<number[]>(row.attachments, [])),
        staffName(row.clinician_id),
        row.sent_by ? db().selectFrom('users').select('name').where('id', '=', row.sent_by).executeTakeFirst() : undefined,
        staffName(row.recipient_kind === 'internal' ? row.recipient_staff_id : null),
    ]);
    const status = row.status as LetterStatus;
    const items = readJson<RequestItem[]>(row.request, []);
    const body = open(row.body) ?? '';
    const view = row.chart_view as ChartView;
    const picture = status === 'draft' ? await currentPicture(clinicId, row.patient_id, view) : open(row.chart_picture);
    const request = requestView(items);
    return {
        id: row.id,
        status,
        status_label: LETTER_STATUSES[status] ?? row.status,
        purpose: row.purpose as Purpose,
        purpose_label: PURPOSES[row.purpose as Purpose] ?? row.purpose,
        template: { code: row.template_code, version: row.template_version },
        patient: { id: row.patient_id, name: `${patient.first_name} ${patient.last_name}`.trim() },
        treatment: treatment ?? null,
        recipient: { kind: row.recipient_kind as RecipientKind, kind_label: RECIPIENT_KINDS[row.recipient_kind as RecipientKind] ?? row.recipient_kind, name: row.recipient_name, specialty: row.recipient_specialty, mobile: row.recipient_mobile, staff_id: row.recipient_staff_id, colleague },
        subject: fillWork(row.subject, items),
        body: fillWork(body, items),
        frame: status === 'draft' ? { subject: row.subject, body } : null,
        attachments,
        request,
        chart: letterChart(view, picture, request.teeth.map((t) => t.fdi)),
        chart_view: view,
        reply_kind: row.reply_kind as ReplyKind,
        reply_label: REPLY_KINDS[row.reply_kind as ReplyKind] ?? row.reply_kind,
        requires_ack: !!row.requires_ack,
        clinician: row.clinician_id && clinician ? { id: row.clinician_id, name: clinician } : null,
        sent: row.sent_at ? { at: row.sent_at.toISOString(), by: sender?.name ?? null, method: row.send_method } : null,
        opened_at: row.opened_at?.toISOString() ?? null,
        acknowledged: row.acknowledged_at ? { at: row.acknowledged_at.toISOString(), name: row.acknowledged_name ?? '' } : null,
        reply: replyOf(row),
        closed: row.closed_at ? { at: row.closed_at.toISOString(), reason: row.close_reason } : null,
        created_at: row.created_at.toISOString(),
    };
}

/** One line of a letters list. */
export interface LetterLine { id: number; subject: string; status: LetterStatus; status_label: string; patient: { id: number; name: string }; recipient: string; created_at: string; sent_at: string | null }

/**
 * The clinic's letters, newest first, narrowed to a status, a patient or the letters sent to one
 * colleague when asked (100 at most).
 * No side effects: the list shows subjects and names only.
 */
export async function letterList(clinicId: number, filter: { status?: string; patientId?: number; toStaffId?: number } = {}): Promise<LetterLine[]> {
    let q = db()
        .selectFrom('letters as l')
        .innerJoin('patients as p', 'p.id', 'l.patient_id')
        .leftJoin('staff as rs', 'rs.id', 'l.recipient_staff_id')
        .leftJoin('users as ru', 'ru.id', 'rs.user_id')
        .select(['l.id', 'l.subject', 'l.request', 'l.status', 'l.recipient_name', 'l.recipient_specialty', 'l.created_at', 'l.sent_at', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'ru.name as colleague'])
        .where('l.clinic_id', '=', clinicId);
    // «برای من»: letters a colleague sent this person, from the moment they went (decisions/0091).
    if (filter.toStaffId) q = q.where('l.recipient_kind', '=', 'internal').where('l.recipient_staff_id', '=', filter.toStaffId).where('l.sent_at', 'is not', null);
    if (filter.status && filter.status in LETTER_STATUSES) q = q.where('l.status', '=', filter.status);
    if (filter.patientId) q = q.where('l.patient_id', '=', filter.patientId);
    const rows = await q.orderBy('l.id', 'desc').limit(100).execute();
    return rows.map((r) => ({
        id: r.id,
        subject: fillWork(r.subject, readJson<RequestItem[]>(r.request, [])),
        status: r.status as LetterStatus,
        status_label: LETTER_STATUSES[r.status as LetterStatus] ?? r.status,
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() },
        recipient: r.colleague || r.recipient_name || r.recipient_specialty || '—',
        created_at: r.created_at.toISOString(),
        sent_at: r.sent_at?.toISOString() ?? null,
    }));
}

/** The patient's documents a draft may attach, newest first. No side effects. */
export async function attachable(clinicId: number, patientId: number) {
    const rows = await db().selectFrom('documents').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('template', 'is', null).orderBy('id', 'desc').limit(200).execute();
    return patientDocuments(clinicId, patientId, rows.map((r) => r.id));
}
