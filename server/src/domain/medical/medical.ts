/**
 * Medical history. Each clinic edits its own question list; a patient's answers are one
 * encrypted JSON document. Answers raise alerts by severity (info, warn, critical) on the
 * patient page, the booking form and the calendar, and feed process conditions
 * (`medical:<code>`, `medical:complete`, `medical:reviewed_days`).
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { daysBetween, localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { afterConditionChange } from '../services/conditionTasks.js';
import type { AuthUser } from '../identity/users.js';

/** How serious an answer's alert is, with its Persian name. */
export const SEVERITIES = { info: 'اطلاع', warn: 'هشدار', critical: 'حیاتی' } as const;
export const ITEM_KINDS = { yes_no: 'بله / خیر', text: 'متن' } as const;
export type Severity = keyof typeof SEVERITIES;

export interface Answer {
    yes?: boolean;
    detail?: string;
}
export type Answers = Record<string, Answer>;

export interface MedicalAlert {
    code: string;
    label: string;
    severity: Severity;
    detail: string | null;
    hint: string | null;
}

export const STARTER_ITEMS: Array<{ code: string; label: string; hint: string | null; kind: keyof typeof ITEM_KINDS; severity: Severity }> = [
    { code: 'heart_prophylaxis', label: 'بیماری قلبی یا دریچه مصنوعی (نیاز به آنتی‌بیوتیک پیشگیری)', hint: 'پیش از کارهای خون‌ریزی‌دار با پزشک معالج هماهنگ شود.', kind: 'yes_no', severity: 'critical' },
    { code: 'bleeding', label: 'اختلال انعقادی یا مصرف داروی رقیق‌کننده خون', hint: null, kind: 'yes_no', severity: 'critical' },
    { code: 'bisphosphonates', label: 'مصرف بیس‌فسفونات (مثل آلندرونات)', hint: 'حرکت دندان کند می‌شود؛ خطر استئونکروز.', kind: 'yes_no', severity: 'critical' },
    { code: 'pregnancy', label: 'بارداری یا احتمال بارداری', hint: 'پیش از رادیوگرافی بررسی شود.', kind: 'yes_no', severity: 'warn' },
    { code: 'nickel_allergy', label: 'حساسیت به نیکل یا فلز', hint: 'از براکت و سیم بدون نیکل استفاده شود.', kind: 'yes_no', severity: 'warn' },
    { code: 'latex_allergy', label: 'حساسیت به لاتکس', hint: 'دستکش و کش بدون لاتکس.', kind: 'yes_no', severity: 'warn' },
    { code: 'diabetes', label: 'دیابت', hint: null, kind: 'yes_no', severity: 'warn' },
    { code: 'epilepsy', label: 'صرع', hint: null, kind: 'yes_no', severity: 'warn' },
    { code: 'medications', label: 'داروهای مصرفی فعلی', hint: null, kind: 'text', severity: 'info' },
    { code: 'other', label: 'بیماری یا حساسیت دیگر', hint: null, kind: 'text', severity: 'info' },
];

export async function seedMedicalItems(tx: Tx, clinicId: number): Promise<void> {
    await tx.insertInto('medical_items').values(STARTER_ITEMS.map((it, i) => ({ clinic_id: clinicId, ...it, sort: i + 1 }))).execute();
}

export async function listItems(clinicId: number, conn: Conn = db(), activeOnly = false) {
    let q = conn.selectFrom('medical_items').select(['id', 'code', 'label', 'hint', 'kind', 'severity', 'sort', 'is_active']).where('clinic_id', '=', clinicId);
    if (activeOnly) q = q.where('is_active', '=', 1);
    return q.orderBy('sort').orderBy('id').execute();
}

const itemSchema = z.object({
    code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _'),
    label: z.string().trim().min(2).max(150),
    hint: z.string().trim().max(300).nullable().optional(),
    kind: z.enum(Object.keys(ITEM_KINDS) as [keyof typeof ITEM_KINDS]),
    severity: z.enum(Object.keys(SEVERITIES) as [Severity]),
    sort: z.coerce.number().int().min(0).max(999).default(0),
    is_active: z.boolean().default(true),
});

export async function saveItem(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const it = parse(itemSchema, input);
    const clinicId = user.clinic!.clinicId;
    const values = { label: it.label, hint: it.hint || null, kind: it.kind, severity: it.severity, sort: it.sort, is_active: it.is_active ? 1 : 0 };
    if (id) {
        // The code is what process conditions refer to, so it never changes.
        const r = await db().updateTable('medical_items').set(values).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw new HttpError(404);
        await audit('medical_item.updated', { type: 'medical_item', id });
        return id;
    }
    const dup = await db().selectFrom('medical_items').select('id').where('clinic_id', '=', clinicId).where('code', '=', it.code).executeTakeFirst();
    if (dup) throw ValidationError.of('code', 'این کد قبلاً استفاده شده است.');
    const r = await db().insertInto('medical_items').values({ clinic_id: clinicId, code: it.code, ...values }).executeTakeFirstOrThrow();
    await audit('medical_item.created', { type: 'medical_item', id: Number(r.insertId) });
    return Number(r.insertId);
}

// ---- A patient's history ----

export async function loadHistory(clinicId: number, patientId: number, conn: Conn = db()) {
    const row = await conn
        .selectFrom('patient_medical as m')
        .leftJoin('users as u', 'u.id', 'm.reviewed_by')
        .select(['m.answers', 'm.updated_at', 'm.reviewed_at', 'u.name as reviewer'])
        .where('m.patient_id', '=', patientId)
        .where('m.clinic_id', '=', clinicId)
        .executeTakeFirst();
    let answers: Answers = {};
    if (row) {
        try {
            answers = JSON.parse(open(row.answers) ?? '{}') as Answers;
        } catch {
            answers = {};
        }
    }
    return { answers, updated_at: row?.updated_at ?? null, reviewed_at: row?.reviewed_at ?? null, reviewer: row?.reviewer ?? null };
}

/** True when an answer counts: "yes" on a yes/no item, any text on a text item. */
export const isPositive = (kind: string, a: Answer | undefined) => (kind === 'text' ? !!a?.detail?.trim() : a?.yes === true);
const isAnswered = (kind: string, a: Answer | undefined) => (kind === 'text' ? a !== undefined : typeof a?.yes === 'boolean');

/**
 * The answer key that holds the record's old free-text «هشدارهای پزشکی» (decisions/0299): the field left the patient
 * form so medical information is asked once, in the structured history; what was written there moved here, sealed
 * with the answers, and keeps showing as one warning, whatever questions the clinic has.
 */
export const RECORD_NOTE = 'record_note';
const RECORD_NOTE_LABEL = 'هشدار پزشکی پرونده';

export function alertsFrom(items: Awaited<ReturnType<typeof listItems>>, answers: Answers): MedicalAlert[] {
    const rank: Record<string, number> = { critical: 0, warn: 1, info: 2 };
    const note = answers[RECORD_NOTE]?.detail?.trim();
    return [
        ...items.filter((it) => it.is_active && isPositive(it.kind, answers[it.code])).map((it) => ({ code: it.code, label: it.label, severity: it.severity as Severity, detail: answers[it.code]?.detail?.trim() || null, hint: it.hint })),
        ...(note ? [{ code: RECORD_NOTE, label: RECORD_NOTE_LABEL, severity: 'warn' as Severity, detail: note, hint: null }] : []),
    ].sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export async function patientMedical(clinicId: number, patientId: number) {
    const [items, history] = await Promise.all([listItems(clinicId, db(), true), loadHistory(clinicId, patientId)]);
    const complete = !!history.updated_at && items.every((it) => isAnswered(it.kind, history.answers[it.code]));
    return { items, ...history, complete, alerts: alertsFrom(items, history.answers) };
}

/** Alerts for several patients at once (calendar, search). Critical and warning only. */
export async function alertsFor(clinicId: number, patientIds: number[]): Promise<Map<number, MedicalAlert[]>> {
    const out = new Map<number, MedicalAlert[]>();
    if (!patientIds.length) return out;
    const [items, rows] = await Promise.all([
        listItems(clinicId, db(), true),
        db().selectFrom('patient_medical').select(['patient_id', 'answers']).where('clinic_id', '=', clinicId).where('patient_id', 'in', [...new Set(patientIds)]).execute(),
    ]);
    for (const r of rows) {
        let answers: Answers = {};
        try {
            answers = JSON.parse(open(r.answers) ?? '{}') as Answers;
        } catch {
            continue;
        }
        const alerts = alertsFrom(items, answers).filter((a) => a.severity !== 'info');
        if (alerts.length) out.set(r.patient_id, alerts);
    }
    return out;
}

const answersSchema = z.record(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), z.object({ yes: z.boolean().nullable().optional(), detail: z.string().trim().max(1000).nullable().optional() }));

export async function saveHistory(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const raw = parse(z.object({ answers: answersSchema }), input).answers;
    const items = await listItems(clinicId, db(), true);
    // The record's moved note stays unless the form sends it (changed or emptied): the questions never hold it.
    const kept = raw[RECORD_NOTE] ? raw[RECORD_NOTE].detail?.trim() : (await loadHistory(clinicId, patientId)).answers[RECORD_NOTE]?.detail;
    const answers: Answers = kept ? { [RECORD_NOTE]: { detail: kept } } : {};
    for (const it of items) {
        const a = raw[it.code];
        if (!a) continue;
        if (it.kind === 'text') answers[it.code] = { detail: a.detail ?? '' };
        else if (typeof a.yes === 'boolean') answers[it.code] = a.detail ? { yes: a.yes, detail: a.detail } : { yes: a.yes };
    }
    const sealed = seal(JSON.stringify(answers))!;
    // A changed history needs a fresh clinician review.
    await db()
        .insertInto('patient_medical')
        .values({ patient_id: patientId, clinic_id: clinicId, answers: sealed, updated_by: user.id, updated_at: new Date(), reviewed_by: null, reviewed_at: null })
        .onDuplicateKeyUpdate({ answers: sealed, updated_by: user.id, updated_at: new Date(), reviewed_by: null, reviewed_at: null })
        .execute();
    await audit('medical.updated', { type: 'patient', id: patientId });
}

export async function reviewHistory(user: AuthUser, patientId: number): Promise<void> {
    if (!user.clinic?.isClinician && user.clinic?.role !== 'owner') throw new HttpError(403, 'فقط پزشک می‌تواند سابقه را تأیید کند.');
    const r = await db().updateTable('patient_medical').set({ reviewed_by: user.id, reviewed_at: new Date() }).where('patient_id', '=', patientId).where('clinic_id', '=', user.clinic.clinicId).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw ValidationError.of('medical', 'ابتدا سابقه پزشکی را ثبت کنید.');
    await audit('medical.reviewed', { type: 'patient', id: patientId });
    // «سابقهٔ پزشکی بررسی‌شده» may have been a treatment's last condition (decisions/0297).
    await transaction((tx) => afterConditionChange(tx, user.clinic!.clinicId, patientId, user.id));
}

/** Facts for process conditions. */
export async function medicalFacts(conn: Conn, clinicId: number, patientId: number, today = localDate()): Promise<Record<string, string | number | boolean | null>> {
    const [items, h] = await Promise.all([listItems(clinicId, conn, true), loadHistory(clinicId, patientId, conn)]);
    const facts: Record<string, string | number | boolean | null> = {};
    for (const it of items) facts[`medical:${it.code}`] = isPositive(it.kind, h.answers[it.code]);
    facts['medical:complete'] = !!h.updated_at && items.every((it) => isAnswered(it.kind, h.answers[it.code]));
    facts['medical:reviewed_days'] = h.reviewed_at ? daysBetween(localDate(h.reviewed_at), today) : null;
    return facts;
}

/**
 * Put a record's free-text medical warning into its history (decisions/0299), in the caller's connection: appended to
 * the history's record note, the history otherwise unchanged (a history not written yet gets a row holding only the
 * note, which counts as not complete). Used by the start-up move and by an import that still brings the column.
 * Side effect: audit `medical.updated` (`from: record_note`), never the text.
 */
export async function noteRecordAlert(conn: Conn, clinicId: number, patientId: number, text: string): Promise<void> {
    const words = text.trim();
    if (!words) return;
    const history = await loadHistory(clinicId, patientId, conn);
    const before = history.answers[RECORD_NOTE]?.detail?.trim();
    if (before?.includes(words)) return;
    const answers: Answers = { ...history.answers, [RECORD_NOTE]: { detail: before ? `${before}\n${words}` : words } };
    const sealed = seal(JSON.stringify(answers))!;
    if (history.updated_at) await conn.updateTable('patient_medical').set({ answers: sealed }).where('patient_id', '=', patientId).where('clinic_id', '=', clinicId).execute();
    else await conn.insertInto('patient_medical').values({ patient_id: patientId, clinic_id: clinicId, answers: sealed, updated_by: null, updated_at: new Date(), reviewed_by: null, reviewed_at: null }).execute();
    await audit('medical.updated', { type: 'patient', id: patientId }, { from: 'record_note' }, conn);
}

/**
 * Start-up move (decisions/0299): every record's sealed free-text «هشدارهای پزشکی» goes into its history's record
 * note, then the column is emptied, in one transaction per record. Idempotent: only records still holding text are
 * read. Result: how many records moved. Never: lose or log the text.
 */
export async function moveRecordAlerts(): Promise<number> {
    const rows = await db().selectFrom('patients').select(['id', 'clinic_id', 'medical_alerts']).where('medical_alerts', 'is not', null).execute();
    let moved = 0;
    for (const r of rows) {
        const text = open(r.medical_alerts);
        await transaction(async (tx) => {
            if (text?.trim()) await noteRecordAlert(tx, r.clinic_id, r.id, text);
            await tx.updateTable('patients').set({ medical_alerts: null }).where('id', '=', r.id).execute();
        });
        moved++;
    }
    return moved;
}
