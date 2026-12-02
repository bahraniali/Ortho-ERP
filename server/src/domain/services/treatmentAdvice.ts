/**
 * A treatment's advice («توصیه‌ها», decisions/0289, owner's decision 2026-11-09): the texts a patient gets after
 * a visit of the treatment, edited only on the treatment's page, each with two independent switches, «در اپ»
 * (into the patient's instruction list in the patient app, kept for the treatment) and «پیامک» (one SMS after
 * the visit). The treatment may be connected to the patient app with one of the app's treatment types
 * («به اپ بیمار وصل شود»); each of its visits picks the advice its session proposes («بعد از ویزیت»). Sending
 * at the session's end is clinical/visitAdvice.ts.
 *
 * Rules it guarantees:
 * - saved at once, never with the treatment's publish (like doctors and insurance): it shapes only sessions
 *   signed from now on, and a sent advice keeps the text it was sent with (session_advice);
 * - «در اپ» counts only while the treatment is connected to the app; the switch stays stored so connecting
 *   again brings it back;
 * - a visit picks only its own treatment's advice, by the visit's appointment type code;
 * - the old «الگوهای دستور درمان» and their per-stage choices move into the treatments once, at start
 *   (`moveEveryClinicsTemplates`): a template into every treatment of its app type, a «همهٔ درمان‌ها» one into
 *   every treatment connected to the app, a stage's choice to the visit that stage books.
 * Never: read or change another clinic's treatments or advice; put advice text in audit data (it can be
 * clinical; ids and counts are enough).
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/**
 * The patient app's treatment types (the lab's, as app/patients.ts TREATMENT_TYPES; written out here because
 * patients.ts reads this module for a patient's default type).
 */
export const APP_TYPES = ['fixed', 'aligner', 'retainer', 'removable_kids'] as const;
export type AppType = (typeof APP_TYPES)[number];
/** The owner's words for them on the treatment page (2026-11-09). */
export const APP_TYPE_LABELS: Record<AppType, string> = { fixed: 'ثابت', aligner: 'الاینر', retainer: 'نگهدارنده', removable_kids: 'متحرک کودکان' };

/** The lab keeps at most 20 instructions per patient (app/instructions.ts MAX_INSTRUCTIONS); a treatment offers no more. */
const MAX_ADVICE = 20;

/** One advice text of a treatment. */
export interface Advice {
    id: number;
    title: string;
    body: string;
    in_app: boolean;
    sms: boolean;
}

/** What the treatment page shows: the app link, the advice, and each visit's default advice ids in order. */
export interface TreatmentAdviceView {
    app_type: AppType | null;
    app_types: Array<{ value: AppType; label: string }>;
    items: Advice[];
    visits: Record<string, number[]>;
}

const adviceSchema = z.object({
    title: z.string().trim().min(1, 'عنوان توصیه را بنویسید.').max(120, 'عنوان حداکثر ۱۲۰ نویسه است.'),
    body: z.string().trim().min(1, 'متن توصیه را بنویسید.').max(4000, 'متن توصیه حداکثر ۴۰۰۰ نویسه است.'),
    in_app: z.boolean().default(false),
    sms: z.boolean().default(false),
});
const linkSchema = z.object({ app_treatment_type: z.enum(APP_TYPES).nullable() });
const visitSchema = z.object({
    visit: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'ویزیت معتبر نیست.'),
    advice_ids: z.array(z.coerce.number().int().positive()).max(MAX_ADVICE, `حداکثر ${MAX_ADVICE} توصیه برای یک ویزیت.`),
});

const asAdvice = (r: { id: number; title: string; body: string; in_app: number; sms: number }): Advice => ({ id: r.id, title: r.title, body: r.body, in_app: !!r.in_app, sms: !!r.sms });

/** The treatment's advice, app link and visit defaults. Throws HttpError 404 for another clinic's treatment. No side effects. */
export async function treatmentAdviceOf(clinicId: number, serviceId: number): Promise<TreatmentAdviceView> {
    const service = await ownService(db(), clinicId, serviceId);
    const [items, visits] = await Promise.all([adviceOfService(db(), clinicId, serviceId), db().selectFrom('visit_advice').select(['visit_code', 'advice_id']).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).orderBy('sort').orderBy('id').execute()]);
    const byVisit: Record<string, number[]> = {};
    for (const v of visits) (byVisit[v.visit_code] ??= []).push(v.advice_id);
    return { app_type: appTypeOf(service.app_treatment_type), app_types: APP_TYPES.map((value) => ({ value, label: APP_TYPE_LABELS[value] })), items, visits: byVisit };
}

/** The treatment's advice in its order. No side effects. */
export async function adviceOfService(conn: Conn, clinicId: number, serviceId: number): Promise<Advice[]> {
    const rows = await conn.selectFrom('treatment_advice').select(['id', 'title', 'body', 'in_app', 'sms']).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).orderBy('position').orderBy('id').execute();
    return rows.map(asAdvice);
}

/** The advice a visit of the treatment proposes at its session's end, in the visit's order. No side effects. */
export async function visitDefaults(conn: Conn, clinicId: number, serviceId: number, visitCode: string | null): Promise<Advice[]> {
    if (!visitCode) return [];
    const rows = await conn
        .selectFrom('visit_advice as v')
        .innerJoin('treatment_advice as a', 'a.id', 'v.advice_id')
        .select(['a.id', 'a.title', 'a.body', 'a.in_app', 'a.sms'])
        .where('v.clinic_id', '=', clinicId)
        .where('v.service_id', '=', serviceId)
        .where('v.visit_code', '=', visitCode)
        .orderBy('v.sort')
        .orderBy('v.id')
        .execute();
    return rows.map(asAdvice);
}

/**
 * «به اپ بیمار وصل شود»: connect the treatment to one of the app's treatment types, or disconnect it (null).
 * Patients already in the app keep their type; the treatment's type is the default for those who join later.
 * Throws HttpError 404 (another clinic's), ValidationError 'app_treatment_type'. Side effect: audit
 * `service.app_link_saved`.
 */
export async function setAppLink(user: AuthUser, serviceId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await ownService(db(), clinicId, serviceId);
    const { app_treatment_type } = parse(linkSchema, input);
    await db().updateTable('services').set({ app_treatment_type, updated_at: new Date() }).where('id', '=', serviceId).where('clinic_id', '=', clinicId).execute();
    await audit('service.app_link_saved', { type: 'service', id: serviceId }, { app_treatment_type });
}

/**
 * Add an advice to the treatment (`adviceId` absent) or change one of its own. Result: the advice's id.
 * Throws HttpError 404 (another clinic's treatment or advice), ValidationError on `title`, `body` or
 * `_` (the treatment has MAX_ADVICE already). Side effect: audit `treatment_advice.saved` (no text).
 */
export async function saveAdvice(user: AuthUser, serviceId: number, input: unknown, adviceId?: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await ownService(db(), clinicId, serviceId);
    const a = parse(adviceSchema, input);
    const values = { title: a.title, body: a.body, in_app: a.in_app ? 1 : 0, sms: a.sms ? 1 : 0 };
    let id = adviceId ?? 0;
    if (adviceId) {
        // Found first: an update that changes nothing reports no rows on MariaDB, which is not a 404.
        const own = await db().selectFrom('treatment_advice').select('id').where('id', '=', adviceId).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).executeTakeFirst();
        if (!own) throw new HttpError(404);
        await db().updateTable('treatment_advice').set({ ...values, updated_at: new Date() }).where('id', '=', adviceId).execute();
    } else {
        const count = await db().selectFrom('treatment_advice').select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.max('position').as('p')]).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).executeTakeFirstOrThrow();
        if (Number(count.n) >= MAX_ADVICE) throw ValidationError.of('_', `هر درمان حداکثر ${MAX_ADVICE} توصیه دارد.`);
        const r = await db().insertInto('treatment_advice').values({ clinic_id: clinicId, service_id: serviceId, ...values, position: Number(count.p ?? 0) + 1 }).executeTakeFirstOrThrow();
        id = Number(r.insertId);
    }
    await audit('treatment_advice.saved', { type: 'service', id: serviceId }, { advice: id, new: !adviceId, in_app: a.in_app, sms: a.sms });
    return id;
}

/**
 * Delete one of the treatment's advice; visits stop proposing it, and sessions that already sent it keep
 * their copy. Throws HttpError 404. Side effect: audit `treatment_advice.deleted`.
 */
export async function deleteAdvice(user: AuthUser, serviceId: number, adviceId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const r = await tx.deleteFrom('treatment_advice').where('id', '=', adviceId).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).executeTakeFirst();
        if (!Number(r.numDeletedRows)) throw new HttpError(404);
        await audit('treatment_advice.deleted', { type: 'service', id: serviceId }, { advice: adviceId }, tx);
    });
}

/**
 * «بعد از ویزیت»: the advice one visit of the treatment proposes, in this order (replaces the visit's list).
 * Throws HttpError 404 (another clinic's treatment), ValidationError 'visit' (not one of the clinic's visits)
 * or 'advice_ids' (an advice of another treatment). Side effect: audit `visit_advice.saved` (ids only).
 */
export async function setVisitAdvice(user: AuthUser, serviceId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    // Ownership before validation: another clinic's treatment answers 404, never a 422 that confirms it exists.
    await ownService(db(), clinicId, serviceId);
    const { visit, advice_ids } = parse(visitSchema, input);
    const ids = [...new Set(advice_ids)];
    const type = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('code', '=', visit).executeTakeFirst();
    if (!type) throw ValidationError.of('visit', 'این ویزیت در مطب نیست.');
    if (ids.length) {
        const own = await db().selectFrom('treatment_advice').select('id').where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).where('id', 'in', ids).execute();
        if (own.length !== ids.length) throw ValidationError.of('advice_ids', 'توصیه‌ای که انتخاب شد مال این درمان نیست.');
    }
    await transaction(async (tx) => {
        await tx.deleteFrom('visit_advice').where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).where('visit_code', '=', visit).execute();
        if (ids.length) await tx.insertInto('visit_advice').values(ids.map((advice_id, sort) => ({ clinic_id: clinicId, service_id: serviceId, visit_code: visit, advice_id, sort }))).execute();
        await audit('visit_advice.saved', { type: 'service', id: serviceId }, { visit, advice: ids }, tx);
    });
}

/**
 * The app treatment type a patient's treatments suggest: that of their latest active treatment connected to
 * the app, else null. The default of «فعال کردن اپلیکیشن»; a patient already in the app keeps their own.
 * No side effects.
 */
export async function appTypeOfPatient(clinicId: number, patientId: number): Promise<AppType | null> {
    const row = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select('s.app_treatment_type')
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', '=', patientId)
        .where('t.status', '=', 'active')
        .where('s.app_treatment_type', 'is not', null)
        .orderBy('t.started_at', 'desc')
        .orderBy('t.id', 'desc')
        .executeTakeFirst();
    return appTypeOf(row?.app_treatment_type ?? null);
}

/**
 * What a patient joining the app with no list of their own starts with: the «در اپ» advice of their active
 * treatments connected to the app (what the old templates of their type gave, decisions/0020). No side effects.
 */
export async function appAdviceOfPatient(clinicId: number, patientId: number): Promise<Array<{ title: string; body: string }>> {
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .innerJoin('treatment_advice as a', 'a.service_id', 's.id')
        .select(['a.title', 'a.body'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', '=', patientId)
        .where('t.status', '=', 'active')
        .where('s.app_treatment_type', 'is not', null)
        .where('a.in_app', '=', 1)
        .orderBy('t.started_at')
        .orderBy('a.position')
        .orderBy('a.id')
        .execute();
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(`${r.title}\n${r.body}`) && seen.add(`${r.title}\n${r.body}`)).slice(0, MAX_ADVICE);
}

/**
 * The advice of a patient's treatments, for «افزودن از توصیه‌های درمان» on the patient's instruction list,
 * each named after its treatment. No side effects.
 */
export async function adviceChoicesOfPatient(clinicId: number, patientId: number): Promise<Array<{ id: number; title: string; body: string; group: string }>> {
    return db()
        .selectFrom('treatment_advice as a')
        .innerJoin('services as s', 's.id', 'a.service_id')
        .select(['a.id', 'a.title', 'a.body', 's.name as group'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.service_id', 'in', (eb) => eb.selectFrom('patient_treatments').select('service_id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId))
        .orderBy('s.sort')
        .orderBy('a.position')
        .orderBy('a.id')
        .execute();
}

/**
 * Move the clinic's old templates and stage choices into its treatments (see the module's rules), once: every
 * row moved is marked `moved_at`, so a later start never copies again what the clinic since deleted. A copy
 * keeps «در اپ» on (it was an app text) and «پیامک» off (no SMS is paid for without the clinic's choice).
 * Result: advice copied. No audit: it only files what the clinic already had.
 */
export async function moveTemplatesIntoTreatments(conn: Conn, clinicId: number): Promise<number> {
    const [templates, stages, services] = await Promise.all([
        conn.selectFrom('instruction_templates').select(['id', 'treatment_type', 'title', 'body']).where('clinic_id', '=', clinicId).where('moved_at', 'is', null).orderBy('position').orderBy('id').execute(),
        conn.selectFrom('stage_instructions').select(['id', 'service_id', 'stage_key', 'template_id', 'sort']).where('clinic_id', '=', clinicId).where('moved_at', 'is', null).orderBy('sort').orderBy('id').execute(),
        conn.selectFrom('services').select(['id', 'app_treatment_type']).where('clinic_id', '=', clinicId).execute(),
    ]);
    if (!templates.length && !stages.length) return 0;
    let copied = 0;
    const copy = async (serviceId: number, templateId: number): Promise<number | null> => {
        const t = templates.find((x) => x.id === templateId) ?? (await conn.selectFrom('instruction_templates').select(['id', 'treatment_type', 'title', 'body']).where('id', '=', templateId).where('clinic_id', '=', clinicId).executeTakeFirst());
        if (!t) return null;
        const had = await conn.selectFrom('treatment_advice').select('id').where('service_id', '=', serviceId).where('from_template_id', '=', t.id).executeTakeFirst();
        if (had) return had.id;
        const last = await conn.selectFrom('treatment_advice').select((eb) => eb.fn.max('position').as('p')).where('service_id', '=', serviceId).executeTakeFirst();
        const r = await conn.insertInto('treatment_advice').values({ clinic_id: clinicId, service_id: serviceId, title: t.title, body: t.body, in_app: 1, sms: 0, position: Number(last?.p ?? 0) + 1, from_template_id: t.id }).executeTakeFirstOrThrow();
        copied++;
        return Number(r.insertId);
    };
    for (const t of templates) {
        const targets = services.filter((s) => s.app_treatment_type && (t.treatment_type === 'general' || s.app_treatment_type === t.treatment_type));
        for (const s of targets) await copy(s.id, t.id);
    }
    const visitOf = await stageVisits(conn, clinicId, [...new Set(stages.map((s) => s.service_id))]);
    for (const st of stages) {
        const visit = visitOf.get(`${st.service_id}:${st.stage_key}`);
        if (!visit || !services.some((s) => s.id === st.service_id)) continue;
        const adviceId = await copy(st.service_id, st.template_id);
        if (adviceId) await conn.insertInto('visit_advice').ignore().values({ clinic_id: clinicId, service_id: st.service_id, visit_code: visit, advice_id: adviceId, sort: st.sort }).execute();
    }
    const now = new Date();
    if (templates.length) await conn.updateTable('instruction_templates').set({ moved_at: now }).where('clinic_id', '=', clinicId).where('id', 'in', templates.map((t) => t.id)).execute();
    if (stages.length) await conn.updateTable('stage_instructions').set({ moved_at: now }).where('clinic_id', '=', clinicId).where('id', 'in', stages.map((s) => s.id)).execute();
    return copied;
}

/** Run `moveTemplatesIntoTreatments` for every clinic, at start (decisions/0289). Result: advice copied. */
export async function moveEveryClinicsTemplates(): Promise<number> {
    const clinics = await db().selectFrom('clinics').select('id').execute();
    let copied = 0;
    for (const c of clinics) copied += await transaction((tx) => moveTemplatesIntoTreatments(tx, c.id));
    return copied;
}

/**
 * The visit (appointment type code) each stage of the treatments' paths books, keyed `service:stage`: from the
 * process their published version names (else their draft), read at its published version (else its draft).
 */
async function stageVisits(conn: Conn, clinicId: number, serviceIds: number[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!serviceIds.length) return out;
    const [services, versions] = await Promise.all([
        conn.selectFrom('services').select(['id', 'current_version_id']).where('clinic_id', '=', clinicId).where('id', 'in', serviceIds).execute(),
        conn.selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('service_id', 'in', serviceIds).where('status', 'in', ['draft', 'published']).execute(),
    ]);
    for (const s of services) {
        const v = versions.find((x) => x.id === s.current_version_id) ?? versions.find((x) => x.service_id === s.id && x.status === 'draft');
        const code = v ? readJson<{ process?: string }>(v.definition, {}).process : undefined;
        if (!code) continue;
        const process = await conn.selectFrom('process_definitions').select(['id', 'current_version_id']).where('clinic_id', '=', clinicId).where('code', '=', code).executeTakeFirst();
        if (!process) continue;
        const graphRow = process.current_version_id
            ? await conn.selectFrom('process_versions').select('graph').where('id', '=', process.current_version_id).executeTakeFirst()
            : await conn.selectFrom('process_versions').select('graph').where('process_id', '=', process.id).orderBy('version_no', 'desc').executeTakeFirst();
        for (const st of readJson<{ stages?: Array<{ key: string; appointment_type?: string | null }> }>(graphRow?.graph, {}).stages ?? []) {
            if (st.appointment_type) out.set(`${s.id}:${st.key}`, st.appointment_type);
        }
    }
    return out;
}

async function ownService(conn: Conn, clinicId: number, serviceId: number) {
    const s = await conn.selectFrom('services').select(['id', 'app_treatment_type']).where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    return s;
}

function appTypeOf(v: string | null): AppType | null {
    return (APP_TYPES as readonly string[]).includes(v ?? '') ? (v as AppType) : null;
}
