/**
 * Clinical defaults in four layers (phase 2.3, decisions/0059): what an action's fields start with
 * when the assistant or the doctor picks it. Each layer overrides the one below:
 *   1. the catalogue's own defaults (the starting list, copied into the clinic's catalogue);
 *   2. the clinic's preferences (e.g. the bracket brand in stock);
 *   3. the session doctor's preferences (system, slot, elastic hours) and wire sequence;
 *   4. the patient's state: the wire in each jaw now, so «تعویض وایر» starts at the next wire in the
 *      doctor's sequence, and an aligner visit at the next set; and the treatment's own answers, so a
 *      field with the same key as a treatment form field (e.g. «نوع براکت» of «باند براکت») starts at
 *      what the treatment was started with, the level the patient chose (decisions/0186); and a template
 *      field marked «از جلسهٔ قبل» starts at the patient's last recorded value (decisions/0227).
 * The treatment's session templates' forms (decisions/0227) are layered like actions: their own field
 * defaults take the catalogue's place, and the doctor's own values per treatment and template
 * (`template_defaults`, decisions/0228) take the doctor's.
 *
 * Rules: preferences are checked against the clinic's actions by code (its treatments' own and its catalogue,
 * decisions/0288) when saved and read again through what the session offers, so an option a later version
 * dropped is ignored rather than offered; the patient's state
 * comes from the treatment's recorded actions (signed ones from phase 2.5), never from free text.
 * Never: save into the actions themselves (a default is only a starting value), or read another clinic's
 * preferences or actions.
 */
import { db, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import type { AuthUser } from '../identity/users.js';
import { cleanDetails, type ActionDef, type Catalogue, type DetailValue } from './catalogue.js';
import { actionOffer, clinicActions, offeredActions } from '../services/ownActions.js';
import { readDetails } from './sessions.js';
import { teethOf } from '../patients/patients.js';
import { storedTeeth } from '../treatments/planRows.js';
import { isTemplateCode, TEMPLATE_PREFIX, templateAction, templateCode, type SessionTemplate } from './templateShape.js';
import { clinicTemplates, NO_TEMPLATES, templateActions, treatmentTemplates, type TreatmentTemplates } from './treatmentTemplates.js';

/** One step of a doctor's wire sequence: option codes of the catalogue's `wire` action. */
export interface WireStep {
    material: string;
    size: string;
}

/** The stored preferences of the clinic or of one doctor. */
export interface Preferences {
    /** By action code, then field key. */
    defaults: Record<string, Record<string, DetailValue>>;
    /** The doctor's usual order of wires; the clinic's row keeps it empty. */
    wire_sequence: WireStep[];
    /**
     * The doctor's own starting values for the treatments' template forms (decisions/0228): by treatment
     * code, then template key, then field key. Values only: the fields are the treatment's. The clinic's
     * row keeps it empty, since the treatment page holds the clinic's defaults.
     */
    template_defaults: Record<string, Record<string, Record<string, DetailValue>>>;
}

/** What is in the patient's mouth now, by the treatment's recorded actions. */
export interface MouthState {
    wire: { upper: WireStep | null; lower: WireStep | null };
    elastic: Record<string, DetailValue> | null;
    aligner_set: number | null;
    /** The bracket slot of the patient's last bonding, which limits the wires that fit. */
    slot: string | null;
    /** The treatment's form answers (empty for general sessions), the starting value of same-key fields. */
    form: Record<string, DetailValue>;
    /**
     * The FDI teeth the treatment works on (decisions/0298): an action's «دندان‌ها» starts with them ticked, so the
     * doctor does not pick on the arch again what «درمان جدید» or the plan already said (e2e/BASELINE.md, scenarios 1, 3).
     */
    teeth: number[];
}

const EMPTY: Preferences = { defaults: {}, wire_sequence: [], template_defaults: {} };

// Templates are no longer preferences: they belong to each treatment (decisions/0227).
const prefsSchema = z.object({
    defaults: z.record(z.record(z.unknown())).default({}),
    wire_sequence: z.array(z.object({ material: z.string(), size: z.string() }).strict()).max(20).default([]),
    template_defaults: z.record(z.record(z.record(z.unknown()))).default({}),
});

/** The clinic's (staffId null) or one doctor's preferences; empty when none are saved. No side effects. */
export async function preferencesOf(conn: Conn, clinicId: number, staffId: number | null): Promise<Preferences> {
    const r = await conn.selectFrom('clinical_preferences').select('prefs').where('clinic_id', '=', clinicId).where('staff_key', '=', staffId ?? 0).executeTakeFirst();
    const p = r ? readJson<Partial<Preferences>>(r.prefs, EMPTY) : EMPTY;
    return { defaults: p.defaults ?? {}, wire_sequence: p.wire_sequence ?? [], template_defaults: p.template_defaults ?? {} };
}

/**
 * Save the clinic's (staffId null) or one doctor's preferences. Inputs: defaults by action and field,
 * and the wire sequence, both checked against the clinic's published catalogue; a doctor's values for the
 * treatments' template forms, checked against each treatment's published templates (a treatment or
 * template since removed is dropped). Throws field errors keyed `defaults.<action>.<field>`,
 * `wire_sequence.<n>` and `template_defaults.<treatment>.<template>.<field>`, HttpError 404 (not this
 * clinic's doctor). No audit: preferences only prefill forms.
 */
export async function savePreferences(user: AuthUser, staffId: number | null, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (staffId !== null) {
        const s = await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).executeTakeFirst();
        if (!s) throw new HttpError(404);
    }
    const p = parse(prefsSchema, input);
    // Preferences are keyed by action code across the clinic's treatments (decisions/0288).
    const prefs = cleanPreferences({ actions: await clinicActions(db(), clinicId) }, p.defaults, p.wire_sequence);
    const own = staffId === null ? { value: {}, errors: {} } : cleanTemplateDefaults(await clinicTemplates(db(), clinicId), p.template_defaults, (await preferencesOf(db(), clinicId, staffId)).template_defaults);
    prefs.value.template_defaults = own.value;
    Object.assign(prefs.errors, own.errors);
    if (Object.keys(prefs.errors).length) throw new ValidationError(prefs.errors);
    await db()
        .insertInto('clinical_preferences')
        .values({ clinic_id: clinicId, staff_id: staffId, prefs: toJson(prefs.value), updated_by: user.id })
        .onDuplicateKeyUpdate({ prefs: toJson(prefs.value), updated_by: user.id })
        .execute();
}

function cleanPreferences(catalogue: Catalogue, defaults: Record<string, Record<string, unknown>>, sequence: WireStep[]): { value: Preferences; errors: Record<string, string> } {
    const errors: Record<string, string> = {};
    const value: Preferences = { defaults: {}, wire_sequence: [], template_defaults: {} };
    for (const [code, details] of Object.entries(defaults)) {
        const def = catalogue.actions.find((a) => a.code === code);
        if (!def) continue;
        const r = cleanDetails(def, details, { partial: true });
        for (const [k, m] of Object.entries(r.errors)) errors[`defaults.${code}.${k.replace(/^details\./, '')}`] = m;
        if (Object.keys(r.data).length) value.defaults[code] = r.data;
    }
    const wire = catalogue.actions.find((a) => a.code === 'wire');
    sequence.forEach((step, i) => {
        if (!wire || !validWire(wire, step)) errors[`wire_sequence.${i}`] = 'جنس یا اندازهٔ این سیم در فهرست کارهای درمانی نیست.';
        else value.wire_sequence.push(step);
    });
    return { value, errors };
}

/**
 * A doctor's template values kept only where the active treatment's published template still has the
 * field. A treatment switched off is not on the page, so its saved values are kept as they were and come
 * back with it.
 */
function cleanTemplateDefaults(treatments: Array<{ code: string; templates: SessionTemplate[] }>, input: Record<string, Record<string, Record<string, unknown>>>, saved: Preferences['template_defaults']): { value: Preferences['template_defaults']; errors: Record<string, string> } {
    const value: Preferences['template_defaults'] = Object.fromEntries(Object.entries(saved).filter(([code]) => !treatments.some((t) => t.code === code)));
    const errors: Record<string, string> = {};
    for (const [code, byTemplate] of Object.entries(input)) {
        const treatment = treatments.find((t) => t.code === code);
        for (const [key, details] of Object.entries(byTemplate)) {
            const template = treatment?.templates.find((t) => t.key === key);
            if (!template) continue;
            const r = cleanDetails(templateAction(template), details, { partial: true });
            for (const [k, m] of Object.entries(r.errors)) errors[`template_defaults.${code}.${key}.${k.replace(/^details\./, '')}`] = m;
            if (Object.keys(r.data).length) (value[code] ??= {})[key] = r.data;
        }
    }
    return { value, errors };
}

function validWire(wire: ActionDef, step: WireStep): boolean {
    return !Object.keys(cleanDetails(wire, { jaw: 'both', ...step }).errors).some((k) => k === 'details.material' || k === 'details.size');
}

/**
 * The patient's current wires, elastic and aligner set from the actions of one treatment (or of the
 * patient's general sessions when treatmentId is null), latest first. No side effects.
 */
export async function mouthState(clinicId: number, patientId: number, treatmentId: number | null): Promise<MouthState> {
    const rows = await db()
        .selectFrom('clinical_actions as a')
        .innerJoin('clinical_sessions as s', 's.id', 'a.session_id')
        .select(['a.code', 'a.details'])
        .where('a.clinic_id', '=', clinicId)
        .where('s.patient_id', '=', patientId)
        .where('s.treatment_key', '=', treatmentId ?? 0)
        .where('a.removed_at', 'is', null)
        .where('a.code', 'in', ['bond', 'wire', 'elastic', 'aligner', 'debond'])
        .orderBy('a.created_at')
        .orderBy('a.id')
        .execute();
    const treatment = treatmentId ? await db().selectFrom('patient_treatments').select(['form_data', 'teeth']).where('id', '=', treatmentId).where('clinic_id', '=', clinicId).executeTakeFirst() : null;
    const form = readJson<Record<string, DetailValue>>(treatment?.form_data, {});
    // Treatments started before decisions/0298 have no stored teeth until the start-up move: read the form's answer.
    const teeth = treatment?.teeth ? storedTeeth(treatment.teeth) : teethOf(form.teeth);
    const state: MouthState = { wire: { upper: null, lower: null }, elastic: null, aligner_set: null, slot: null, form, teeth };
    for (const r of rows) applyAction(state, r.code, readDetails(r.details));
    return state;
}

/** One recorded action's effect on what is in the mouth, in the order they were done. */
function applyAction(state: MouthState, code: string, d: Record<string, unknown>): void {
    const jaws: Array<'upper' | 'lower'> = d.jaw === 'both' ? ['upper', 'lower'] : d.jaw === 'upper' || d.jaw === 'lower' ? [d.jaw] : [];
    if (code === 'wire' && typeof d.material === 'string' && typeof d.size === 'string') for (const j of jaws) state.wire[j] = { material: d.material, size: d.size };
    if (code === 'debond') for (const j of jaws) state.wire[j] = null;
    if (code === 'bond' && typeof d.slot === 'string') state.slot = d.slot;
    if (code === 'elastic') state.elastic = d as Record<string, DetailValue>;
    if (code === 'aligner' && typeof d.set === 'number') state.aligner_set = d.set + (typeof d.sets_given === 'number' ? d.sets_given - 1 : 0);
}

/**
 * Starting values for every action on offer to one session: the four layers merged per field
 * (decisions/0059), the treatment's template forms included (decisions/0227). Inputs: the clinic, the
 * session's doctor (staff id or null), the patient's state, and the session's treatment templates with
 * the values carried from the patient's last session (`carried`, by template code), and the session's visit,
 * whose session gives some actions their starting values (decisions/0296). Result: details by action code. No
 * side effects.
 */
export async function sessionDefaults(clinicId: number, staffId: number | null, state: MouthState, own: TreatmentTemplates = NO_TEMPLATES, carried: Record<string, Record<string, DetailValue>> = {}, visit: string | null = null): Promise<Record<string, Record<string, DetailValue>>> {
    const [offer, clinic, doctor] = await Promise.all([actionOffer(db(), clinicId, own.actions, null), preferencesOf(db(), clinicId, null), staffId ? preferencesOf(db(), clinicId, staffId) : EMPTY]);
    // A template's doctor layer is the doctor's own values for this treatment's template (decisions/0228).
    const doctorLayer = (code: string) => (isTemplateCode(code) ? doctor.template_defaults[own.serviceCode ?? '']?.[code.slice(TEMPLATE_PREFIX.length)] : doctor.defaults[code]);
    // The session's own starting values (decisions/0296, a visit form's presets) sit above the clinic's, the doctor's and the
    // treatment's answers and below the patient's own state: the next wire and «از جلسهٔ قبل» know this patient better.
    const preset = (visit ? own.actions?.presets[visit] : undefined) ?? {};
    const out: Record<string, Record<string, DetailValue>> = {};
    for (const a of [...offeredActions(offer), ...templateActions(own.templates)]) {
        const layered = { ...catalogueDefaults(a), ...clinic.defaults[a.code], ...doctorLayer(a.code), ...treatmentLayer(a, state), ...(preset[a.code] as Record<string, DetailValue> | undefined), ...patientLayer(a.code, state, doctor.wire_sequence), ...carried[a.code] };
        // Read through the published version, so a value a later version dropped is not offered.
        const { data } = cleanDetails(a, layered, { partial: true });
        if (Object.keys(data).length) out[a.code] = data;
    }
    return out;
}

function catalogueDefaults(a: ActionDef): Record<string, DetailValue> {
    return Object.fromEntries(a.fields.filter((f) => f.default !== undefined).map((f) => [f.key, f.default as DetailValue]));
}

/**
 * The treatment's answers for the action's fields of the same key, and its teeth for the action's «دندان‌ها» (a teeth
 * field keyed `teeth`; others, such as a retainer's or attachments', are not the treatment's teeth); cleanDetails drops a
 * value the field does not offer.
 */
function treatmentLayer(a: ActionDef, state: Pick<MouthState, 'form' | 'teeth'>): Record<string, DetailValue> {
    const answers = Object.fromEntries(a.fields.filter((f) => state.form[f.key] !== undefined).map((f) => [f.key, state.form[f.key]]));
    const teeth: Record<string, DetailValue> = state.teeth.length && a.fields.some((f) => f.key === 'teeth' && f.type === 'teeth') ? { teeth: state.teeth } : {};
    return { ...answers, ...teeth };
}

/** The patient layer: the next wire in the doctor's sequence for the jaw(s) that hold the same wire, and the next aligner set. */
function patientLayer(code: string, state: MouthState, sequence: WireStep[]): Record<string, DetailValue> {
    if (code === 'aligner' && state.aligner_set !== null) return { set: state.aligner_set + 1 };
    if (code !== 'wire') return {};
    const { upper, lower } = state.wire;
    const same = upper && lower && upper.material === lower.material && upper.size === lower.size;
    const current = upper ?? lower;
    const next = nextWire(sequence, current);
    if (!next) return {};
    const jaw = !upper && !lower ? 'both' : same ? 'both' : upper ? 'upper' : 'lower';
    return { jaw, material: next.material, size: next.size };
}

/** The wire after `current` in the sequence; the first when nothing is in yet; none past the last or off the sequence. */
export function nextWire(sequence: WireStep[], current: WireStep | null): WireStep | null {
    if (!sequence.length) return null;
    if (!current) return sequence[0];
    const i = sequence.findIndex((s) => s.material === current.material && s.size === current.size);
    return i >= 0 ? (sequence[i + 1] ?? null) : null;
}

/**
 * Options that do not fit this patient, hidden from the session form (decisions/0060): with a 0.018
 * slot, 19×25 and 21×25 wires cannot seat. The slot is the patient's last bonding's, else the doctor's
 * preferred one. Only the starting catalogue's codes are known here; a clinic's own options are never
 * hidden. The server still accepts them: a doctor may have a reason, and the form only guides.
 * Result: hidden option values by action and field. No side effects.
 */
export function optionLimits(state: MouthState, doctor: Pick<Preferences, 'defaults'>): Record<string, Record<string, string[]>> {
    const slot = state.slot ?? (typeof doctor.defaults.bond?.slot === 'string' ? doctor.defaults.bond.slot : null);
    return slot === 's018' ? { wire: { size: ['x19_25', 'x21_25'] } } : {};
}

/**
 * The values the patient's last sessions of this treatment carry into the next one: a field marked «از جلسهٔ
 * قبل» (decisions/0227) starts at the latest value recorded under the same key by any of the treatment's
 * form fields (`forms`: the template forms, or since decisions/0296 the treatment's actions under a form code), so
 * the screw plan set at «تحویل دستگاه» reaches «کنترل دستگاه». Result: values by form code. No side effects.
 */
export async function carriedValues(clinicId: number, patientId: number, treatmentId: number | null, forms: ActionDef[]): Promise<Record<string, Record<string, DetailValue>>> {
    const carrying = forms.filter((t) => t.fields.some((f) => f.carry));
    if (!treatmentId || !carrying.length) return {};
    const rows = await db()
        .selectFrom('clinical_actions as a')
        .innerJoin('clinical_sessions as s', 's.id', 'a.session_id')
        .select(['a.details'])
        .where('a.clinic_id', '=', clinicId)
        .where('s.patient_id', '=', patientId)
        .where('s.treatment_key', '=', treatmentId)
        .where('a.removed_at', 'is', null)
        .where('a.code', 'in', forms.filter((t) => t.fields.length).map((t) => t.code))
        .orderBy('a.id', 'desc')
        .execute();
    const recorded = rows.map((r) => readDetails(r.details));
    const latest = (key: string) => recorded.find((d) => d[key] !== undefined)?.[key] as DetailValue | undefined;
    const out: Record<string, Record<string, DetailValue>> = {};
    for (const t of carrying) {
        const kept = Object.fromEntries(t.fields.filter((f) => f.carry && latest(f.key) !== undefined).map((f) => [f.key, latest(f.key)!]));
        if (Object.keys(kept).length) out[t.code] = kept;
    }
    return out;
}

/** A template as the session offers it: its own form (when it has one) then its catalogue actions. */
function offeredTemplate(t: SessionTemplate) {
    // `visit`: the session of that visit offers this form first (decisions/0287).
    return { name: t.name, visit: t.visit ?? null, actions: [...(t.fields.length ? [{ code: templateCode(t), details: {} }] : []), ...t.actions] };
}

/**
 * What the session form needs beyond the catalogue: the starting values, the hidden options, the doctor's
 * wire sequence, and the session's treatment templates (decisions/0227) with their forms as actions.
 * Inputs: the clinic, the session's doctor, the patient's state and whose session it is (none: no
 * templates). No side effects.
 */
export async function sessionAids(clinicId: number, staffId: number | null, state: MouthState, of: { patientId: number; treatmentId: number | null; visit?: string | null } | null = null) {
    const own = of ? await treatmentTemplates(db(), clinicId, of.treatmentId) : NO_TEMPLATES;
    const doctor = staffId ? await preferencesOf(db(), clinicId, staffId) : EMPTY;
    // A form's fields are a template's, or since decisions/0296 one of the treatment's own actions under its form code.
    const forms = [...templateActions(own.templates), ...(own.actions?.own ?? []).filter((a) => isTemplateCode(a.code))];
    const carried = of ? await carriedValues(clinicId, of.patientId, of.treatmentId, forms) : {};
    return {
        defaults: await sessionDefaults(clinicId, staffId, state, own, carried, of?.visit ?? null),
        limits: optionLimits(state, doctor),
        wire_sequence: doctor.wire_sequence,
        templates: own.templates.map(offeredTemplate),
        template_actions: templateActions(own.templates),
    };
}
