/**
 * The clinic's tooth events written into the odontogram's chart format (decisions/0322): the findings the
 * old «چارت دندان» recorded (tooth_findings, decisions/0118) and the general-dentistry work of signed
 * sessions, so a chart saved in the new odontogram also shows everything that happened after it.
 *
 * The format is the one React Advanced Odontogram serialises (vendor/odontogram/src/state/payload.ts
 * `serializeState`): `{ version, teeth: { "16": { toothSelection, caries, fillingSurfaces, … } } }`, one record
 * per permanent position; a primary tooth (51–85) is drawn on its permanent position (11–45) with
 * `toothSelection: "milktooth"`. The engine fills every field a record leaves out with its default.
 *
 * Rules it guarantees:
 * - pure: no database, no clock; the same events in the same order give the same chart;
 * - an event changes only its own tooth and only the fields its state names, so a later event adds to what an
 *   earlier one drew («ترمیم» after «پوسیدگی» on the same surface replaces the caries with the filling);
 * - «سالم» clears the tooth back to the drawing's default (a fixed problem can be cleared, as in 0118).
 * Never: read or write the engine's drawing state beyond the fields named here.
 */

/** A chart as the odontogram serialises it; the clinic stores it whole. */
export interface ChartPayload {
    version: string;
    teeth: Record<string, ToothRecord>;
    [key: string]: unknown;
}

/** One tooth's record in the odontogram's format (only the fields the clinic writes are typed). */
export type ToothRecord = Record<string, unknown> & {
    toothSelection?: string;
    caries?: string[];
    fillingSurfaces?: string[];
    fillingSurfaceMaterials?: Record<string, string>;
    fillingMaterial?: string;
};

/** One thing that happened to one tooth: a recorded finding or a signed session's work. */
export interface ToothEventInput {
    tooth: number;
    state: string;
    surfaces: string | null;
    /** The session action's material or stage, when it had one (crown, filling, root canal, implant). */
    material?: string | null;
    stage?: string | null;
}

/** The payload version the copied engine writes (vendor/odontogram collectExportPayload). */
export const PAYLOAD_VERSION = '2.22';

/** A chart with no tooth recorded: every tooth drawn as the engine's default (permanent, sound). */
export function emptyChart(): ChartPayload {
    return { version: PAYLOAD_VERSION, teeth: {} };
}

const SURFACE_NAMES: Record<string, string> = { M: 'mesial', D: 'distal', O: 'occlusal', B: 'buccal', L: 'lingual' };

/** The chart's surface names for the clinic's letters ('MO' → mesial, occlusal); the whole crown is occlusal. */
function surfaceNames(letters: string | null): string[] {
    const names = [...(letters ?? '').toUpperCase()].map((l) => SURFACE_NAMES[l]).filter(Boolean);
    return names.length ? [...new Set(names)] : ['occlusal'];
}

/** Session materials in the odontogram's words. Unknown or missing: composite, the usual filling. */
const FILLING_MATERIALS: Record<string, string> = { composite: 'composite', amalgam: 'amalgam', glass_ionomer: 'gic', temporary: 'temporary' };

/**
 * Crown materials. A crown recorded without its material (the old chart's «روکش») is drawn metal-ceramic,
 * the most common crown in Iranian practices; decided by the development team under the owner's go 2026-11-12, to review.
 */
const CROWN_MATERIALS: Record<string, string> = { zirconia: 'zircon', pfm: 'metal-ceramic', metal: 'metal', temporary: 'temporary' };
const DEFAULT_CROWN = 'metal-ceramic';

/** The permanent position a tooth is drawn on, and whether it is a primary tooth. */
export function chartPosition(tooth: number): { position: number; primary: boolean } {
    return tooth >= 51 ? { position: tooth - 40, primary: true } : { position: tooth, primary: false };
}

/** A fresh record for a tooth: the defaults the engine would draw, primary or permanent. */
function freshRecord(primary: boolean): ToothRecord {
    return { toothSelection: primary ? 'milktooth' : 'tooth-base', restorationType: 'none', restorationMaterial: 'none' };
}

const without = (list: unknown, drop: string[]): string[] => (Array.isArray(list) ? list.map(String).filter((x) => !drop.includes(x)) : []);
const union = (list: unknown, add: string[]): string[] => [...new Set([...(Array.isArray(list) ? list.map(String) : []), ...add])];

/** What one event does to its tooth's record. Unknown states change nothing. */
function applyEvent(record: ToothRecord, e: ToothEventInput, primary: boolean): ToothRecord {
    const surfaces = surfaceNames(e.surfaces);
    switch (e.state) {
        case 'healthy':
            return freshRecord(primary);
        case 'caries':
            return { ...record, caries: union(record.caries, surfaces.map((s) => `caries-${s}`)) };
        case 'filled': {
            const material = FILLING_MATERIALS[e.material ?? ''] ?? 'composite';
            const materials = { ...(record.fillingSurfaceMaterials ?? {}) };
            for (const s of surfaces) materials[s] = material;
            return { ...record, fillingMaterial: material, fillingSurfaces: union(record.fillingSurfaces, surfaces), fillingSurfaceMaterials: materials, caries: without(record.caries, surfaces.map((s) => `caries-${s}`)) };
        }
        case 'root_canal':
            return { ...record, endo: e.stage && e.stage !== 'obturation' ? 'endo-medical-filling' : 'endo-filling' };
        case 'crown':
            if (e.stage === 'prep') return { ...record, toothSubstrate: 'crownprep' };
            return { ...record, toothSubstrate: 'natural', restorationType: 'crown', restorationMaterial: CROWN_MATERIALS[e.material ?? ''] ?? DEFAULT_CROWN };
        case 'bridge':
            return { ...record, restorationType: 'bridge', restorationMaterial: record.restorationMaterial && record.restorationMaterial !== 'none' ? record.restorationMaterial : DEFAULT_CROWN, bridgePillar: true };
        case 'implant':
            if (e.stage === 'healing') return { ...record, toothSelection: 'implant', prosthesis: 'healing-abutment' };
            if (e.stage === 'crown') return { ...record, toothSelection: 'implant', prosthesis: 'none', restorationType: 'crown', restorationMaterial: DEFAULT_CROWN };
            return { ...record, toothSelection: 'implant' };
        case 'sealant':
            return { ...record, fissureSealing: true };
        case 'fractured':
            return { ...record, toothSubstrate: 'broken' };
        case 'to_extract':
            return { ...record, extractionPlan: true };
        case 'impacted':
            return { ...record, toothSelection: 'tooth-under-gum' };
        case 'missing':
            return { ...freshRecord(primary), toothSelection: 'none' };
        default:
            return record;
    }
}

/**
 * The chart after these events, oldest first. Input: a stored chart (left unchanged) and the events.
 * Result: a new chart. No side effects.
 */
export function applyToothEvents(chart: ChartPayload, events: ToothEventInput[]): ChartPayload {
    const teeth: Record<string, ToothRecord> = { ...chart.teeth };
    for (const e of events) {
        const { position, primary } = chartPosition(e.tooth);
        const key = String(position);
        const record = teeth[key] ?? freshRecord(primary);
        teeth[key] = applyEvent(primary ? { ...record, toothSelection: record.toothSelection === 'tooth-base' ? 'milktooth' : record.toothSelection } : record, e, primary);
    }
    return { ...chart, teeth };
}
