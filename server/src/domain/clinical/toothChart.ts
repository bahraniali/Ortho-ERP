/**
 * «چارت دندان»: the patient's odontogram (decisions/0322, owner's go 2026-11-12; before it decisions/0118) and
 * each tooth's history, from three sources: the charts saved in the odontogram (`tooth_charts`), the findings the
 * old chart recorded (`tooth_findings`, read only) and the general-dentistry actions of signed sessions (filling,
 * root canal, extraction, crown, implant, sealant).
 *
 * Rules it guarantees:
 * - the chart shown is the last saved chart with every finding and signed action after it drawn on top
 *   (odontogramMapping.ts), so a session signed after the save still shows without anyone saving again;
 * - a saved chart is never changed or deleted: each save is a new row, so the history stays true;
 * - only signed sessions count, the way every other clinical figure does (decisions/0061);
 * - the chart, its pictures, notes and action details are sealed; they are opened only for this patient's chart;
 * - a picture is kept only after lib/svg.ts rebuilt it, and shown only while nothing came after its save.
 * Never: read another clinic's rows, or write into clinical_actions or tooth_findings.
 */
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError } from '../../lib/errors.js';
import { cleanSvg } from '../../lib/svg.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { chartViewSchema, type ChartView } from '../services/definition.js';
import { FDI_TEETH, orderSurfaces, readSurfaceToken } from './catalogue.js';
import { applyToothEvents, emptyChart, type ChartPayload } from './odontogramMapping.js';

/** The states a tooth can be in, as the chart colours and names them. */
export const TOOTH_STATES = {
    healthy: 'سالم',
    caries: 'پوسیدگی',
    filled: 'ترمیم‌شده',
    root_canal: 'درمان ریشه‌شده',
    crown: 'روکش',
    implant: 'ایمپلنت',
    bridge: 'پایه یا پونتیک بریج',
    sealant: 'سیلانت',
    fractured: 'شکسته',
    to_extract: 'نیاز به کشیدن',
    impacted: 'نهفته',
    missing: 'کشیده‌شده یا نبود',
} as const;
export type ToothState = keyof typeof TOOTH_STATES;

/** Surface letters, as dentists write them: mesial, occlusal/incisal, distal, buccal, lingual. */
export const SURFACES = { M: 'مزیال', O: 'اکلوزال', D: 'دیستال', B: 'باکال', L: 'لینگوال' } as const;

/**
 * What a signed general-dentistry action leaves on its teeth. A root canal or implant in an early
 * stage still marks the tooth, because that is the treatment it is under.
 */
const ACTION_STATES: Record<string, ToothState> = { filling: 'filled', root_canal: 'root_canal', extraction: 'missing', crown: 'crown', implant: 'implant', sealant: 'sealant' };

/** One event on one tooth, newest first in the chart's history. */
export interface ToothEvent {
    tooth: number;
    state: ToothState;
    surfaces: string | null;
    note: string | null;
    at: string;
    by: string | null;
    source: 'chart' | 'session';
    /** A session action's material or stage (crown, filling, root canal, implant), for the chart's drawing. */
    material?: string | null;
    stage?: string | null;
}

/**
 * Each tooth's surfaces from a list of entries: `"16:MO"` names one tooth; bare letters (the shape
 * before decisions/0129, kept readable for old sessions) apply to every tooth that has no own entry.
 * Result: a lookup giving the ordered letters, or null. No side effects.
 */
function surfacesByTooth(entries: string[]): (tooth: number) => string | null {
    const own = new Map(entries.map(readSurfaceToken).filter((t) => !!t).map((t) => [t!.tooth, t!.surfaces]));
    const shared = orderSurfaces(entries.filter((e) => !e.includes(':')).join('')) || null;
    return (tooth) => own.get(tooth) ?? shared;
}

async function chartFindings(clinicId: number, patientId: number): Promise<ToothEvent[]> {
    const rows = await db()
        .selectFrom('tooth_findings as f')
        .leftJoin('users as u', 'u.id', 'f.recorded_by')
        .select(['f.id', 'f.tooth', 'f.state', 'f.surfaces', 'f.note', 'f.recorded_at', 'u.name'])
        .orderBy('f.id', 'desc')
        .where('f.clinic_id', '=', clinicId)
        .where('f.patient_id', '=', patientId)
        .execute();
    return rows.map((r) => ({ tooth: r.tooth, state: r.state as ToothState, surfaces: r.surfaces, note: open(r.note), at: new Date(r.recorded_at).toISOString(), by: r.name, source: 'chart' }));
}

async function sessionEvents(clinicId: number, patientId: number): Promise<ToothEvent[]> {
    const rows = await db()
        .selectFrom('clinical_actions as ca')
        .innerJoin('clinical_sessions as s', 's.id', 'ca.session_id')
        .leftJoin('users as u', 'u.id', 's.signed_by')
        .select(['ca.code', 'ca.details', 's.signed_at', 'u.name'])
        .where('ca.clinic_id', '=', clinicId)
        .where('s.patient_id', '=', patientId)
        .where('s.status', '=', 'signed')
        .where('ca.status', '=', 'performed')
        .where('ca.removed_at', 'is', null)
        .where('ca.code', 'in', Object.keys(ACTION_STATES))
        .execute();
    return rows.flatMap((r) => {
        const d = readDetails(r.details);
        const teeth = Array.isArray(d.teeth) ? d.teeth.map(Number).filter((t) => FDI_TEETH.includes(t)) : [];
        const surfaces = surfacesByTooth(Array.isArray(d.surfaces) ? d.surfaces.map(String) : []);
        const material = typeof d.material === 'string' ? d.material : null;
        const stage = typeof d.stage === 'string' ? d.stage : null;
        return teeth.map((tooth) => ({ tooth, state: ACTION_STATES[r.code], surfaces: surfaces(tooth), note: null, at: new Date(r.signed_at!).toISOString(), by: r.name, source: 'session' as const, material, stage }));
    });
}

function readDetails(sealed: string | null): { teeth?: unknown[]; surfaces?: unknown[]; material?: unknown; stage?: unknown } {
    try {
        return JSON.parse(open(sealed) ?? '{}');
    } catch {
        return {};
    }
}

/** The last saved chart of a patient, opened; undefined before the first save. */
async function lastSaved(clinicId: number, patientId: number) {
    const row = await db()
        .selectFrom('tooth_charts as c')
        .leftJoin('users as u', 'u.id', 'c.recorded_by')
        .select(['c.id', 'c.payload', 'c.picture', 'c.perio_picture', 'c.recorded_at', 'u.name'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.patient_id', '=', patientId)
        .orderBy('c.id', 'desc')
        .limit(1)
        .executeTakeFirst();
    if (!row) return undefined;
    return { at: new Date(row.recorded_at).toISOString(), by: row.name, payload: JSON.parse(open(row.payload) ?? '{}') as ChartPayload, picture: open(row.picture), perioPicture: open(row.perio_picture) };
}

/** The patient's chart as the odontogram reads it, with what the page shows beside it. */
export interface ToothChartView {
    /** The chart to draw: the last save with everything after it applied. */
    payload: ChartPayload;
    /**
     * The pictures of `payload`: the save's while nothing came after it, else the ones a browser drew of this very
     * chart (decisions/0326); null when neither exists, and the browser draws it.
     */
    picture: string | null;
    perioPicture: string | null;
    /** The chart's fingerprint, which a browser sends back with a picture it drew (`keepDrawnPicture`). */
    stamp: string;
    /** When and by whom the chart was last saved; null before the first save. */
    savedAt: string | null;
    savedBy: string | null;
    /** Each tooth's latest finding or signed action (as before decisions/0322), for the history list. */
    teeth: Record<number, ToothState>;
    history: ToothEvent[];
}

/**
 * The patient's chart: the last saved odontogram with every later finding and signed action drawn on it, each
 * tooth's latest state and the whole history, newest first. Opens sealed rows; reads nothing outside this clinic.
 * No other side effects.
 */
export async function toothChart(clinicId: number, patientId: number): Promise<ToothChartView> {
    // Stable sort: findings come newest id first, so two in the same second keep their order.
    const events = [...(await chartFindings(clinicId, patientId)), ...(await sessionEvents(clinicId, patientId))].sort((a, b) => b.at.localeCompare(a.at));
    const teeth: Record<number, ToothState> = {};
    for (const e of events) if (!(e.tooth in teeth)) teeth[e.tooth] = e.state;
    const saved = await lastSaved(clinicId, patientId);
    const later = events.filter((e) => !saved || e.at > saved.at).reverse();
    const fresh = later.length === 0;
    const payload = applyToothEvents(saved?.payload ?? emptyChart(), later);
    const stamp = chartStamp(payload);
    const drawn = saved && fresh ? {} : await drawnPictures(clinicId, patientId, stamp);
    return {
        payload,
        picture: saved && fresh ? saved.picture : (drawn.normal ?? null),
        perioPicture: saved && fresh ? saved.perioPicture : (drawn.perio ?? null),
        stamp,
        savedAt: saved?.at ?? null,
        savedBy: saved?.by ?? null,
        teeth,
        history: events,
    };
}

/** The fingerprint of a chart: SHA-256 of its JSON, so a drawn picture is matched to exactly the chart it shows. */
export const chartStamp = (payload: ChartPayload): string => createHash('sha256').update(JSON.stringify(payload)).digest('hex');

/** The pictures browsers drew of the chart with this stamp, by view. */
async function drawnPictures(clinicId: number, patientId: number, stamp: string): Promise<Partial<Record<ChartView, string>>> {
    const rows = await db().selectFrom('tooth_chart_pictures').select(['view', 'picture']).where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('stamp', '=', stamp).execute();
    return Object.fromEntries(rows.map((r) => [r.view, open(r.picture) ?? ''])) as Partial<Record<ChartView, string>>;
}

const drawnSchema = z.object({ view: chartViewSchema, stamp: z.string().regex(/^[0-9a-f]{64}$/), picture: z.string().min(1).max(2_000_000) });

/**
 * Keep a picture a browser drew of the patient's current chart in one view (decisions/0326), so letters and lab slips
 * print it. Kept only when `stamp` is still the chart's: a picture of an older chart is dropped. Result: whether it
 * was kept. Throws 404 (another clinic's patient), field errors (`picture` not an SVG). No audit: it shows only what
 * the chart already holds, and a later save or session replaces it.
 */
export async function keepDrawnPicture(user: AuthUser, patientId: number, input: unknown): Promise<boolean> {
    const clinicId = user.clinic!.clinicId;
    await ownPatient(clinicId, patientId);
    const v = parse(drawnSchema, input);
    const chart = await toothChart(clinicId, patientId);
    if (chart.stamp !== v.stamp) return false;
    const picture = seal(cleanSvg(v.picture))!;
    await db()
        .insertInto('tooth_chart_pictures')
        .values({ clinic_id: clinicId, patient_id: patientId, view: v.view, stamp: v.stamp, picture, drawn_by: user.id })
        .onDuplicateKeyUpdate({ stamp: v.stamp, picture, drawn_by: user.id, drawn_at: new Date() })
        .execute();
    return true;
}

/**
 * The chart and its saved pictures for the tooth pickers and for a letter sent from the browser (decisions/0322).
 * Throws 404 for another clinic's patient. No side effects.
 */
export async function chartPicture(user: AuthUser, patientId: number): Promise<{ payload: ChartPayload; picture: string | null; perioPicture: string | null; stamp: string }> {
    const clinicId = user.clinic!.clinicId;
    await ownPatient(clinicId, patientId);
    const chart = await toothChart(clinicId, patientId);
    return { payload: chart.payload, picture: chart.picture, perioPicture: chart.perioPicture, stamp: chart.stamp };
}

/** Throws 404 unless the patient is this clinic's. */
async function ownPatient(clinicId: number, patientId: number): Promise<void> {
    if (!(await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst())) throw new HttpError(404);
}

const saveSchema = z.object({
    payload: z
        .object({ version: z.string().max(10), teeth: z.record(z.string().regex(/^[1-4][1-8]$/), z.record(z.string(), z.unknown())) })
        .passthrough()
        .refine((p) => JSON.stringify(p).length <= 1_000_000, 'چارت بزرگ‌تر از اندازهٔ مجاز است.'),
    picture: z.string().max(2_000_000).nullish(),
    perio_picture: z.string().max(2_000_000).nullish(),
});

/**
 * Save the patient's odontogram as a new version, with its pictures cleaned (lib/svg.ts).
 * Throws 404 (another clinic's patient) or field errors (`payload`, `picture`).
 * Audited `tooth.charted` with the teeth it records, never the chart itself.
 */
export async function saveChart(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await ownPatient(clinicId, patientId);
    const v = parse(saveSchema, input);
    const picture = v.picture ? cleanSvg(v.picture) : null;
    const perioPicture = v.perio_picture ? cleanSvg(v.perio_picture) : null;
    await db()
        .insertInto('tooth_charts')
        .values({ clinic_id: clinicId, patient_id: patientId, payload: seal(JSON.stringify(v.payload))!, picture: seal(picture), perio_picture: seal(perioPicture), recorded_by: user.id })
        .execute();
    await audit('tooth.charted', { type: 'patient', id: patientId }, { teeth: Object.keys(v.payload.teeth).map(Number) });
}

/**
 * The view the patient's chart opens with: the «نمای چارت دندان» of their newest running treatment, else of their
 * newest treatment, else «معمولی» (decisions/0322). Reads this clinic only; no side effects.
 */
export async function chartViewOfPatient(clinicId: number, patientId: number): Promise<ChartView> {
    const row = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select('v.definition')
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', '=', patientId)
        .orderBy(sql`t.status = 'active'`, 'desc')
        .orderBy('t.id', 'desc')
        .limit(1)
        .executeTakeFirst();
    return chartViewOf(row?.definition);
}

/** A treatment version's «نمای چارت دندان»; «معمولی» when it has none or it does not read. Pure. */
export function chartViewOf(definition: unknown): ChartView {
    const parsed = chartViewSchema.safeParse(readJson<{ chart_view?: unknown }>(definition, {}).chart_view);
    return parsed.success ? parsed.data : 'normal';
}
