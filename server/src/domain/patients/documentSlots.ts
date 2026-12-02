/**
 * The documents each active treatment of a patient asks for, as upload slots (phase 3.2,
 * decisions/0065): the kinds its service version lists and the kinds its open stages' prerequisites
 * test (`document:<kind>`). Each slot says whether the patient already has a valid document of that
 * kind, by the same rule the prerequisites use (documentValidity.ts, decisions/0197: a counted document
 * still valid for the day the treatment started), so the checklist and the stage gate never disagree.
 * Never: read another clinic's treatments or documents.
 */
import { db } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { conditionFacts, stageByKey, type Graph } from '../bpms/graph.js';
import type { Definition } from '../services/definition.js';
import { localDate } from '../../lib/time.js';
import { clinicKinds } from './documentKinds.js';
import { countedDocuments, documentDay, documentRules, type Anchor } from './documentValidity.js';

/** One kind a treatment asks for. `required` is false for a service's optional document. */
export interface DocumentSlot {
    kind: string;
    label: string;
    required: boolean;
    /** How many documents of this kind are valid for this treatment (count for the prerequisites). */
    have: number;
    /** Documents of this kind too old for this treatment (decisions/0197): shown, never counted. */
    stale: number;
    /** The newest document of this kind and whether its day is only the filing day; null when none. */
    newest: { day: string; approximate: boolean } | null;
    /** The day a doctor last asked for a new one (decisions/0198); null when never. */
    requested_on: string | null;
}

/** Slots per active treatment id, in the order the service and then the open stages name them. */
export async function documentSlots(clinicId: number, patientId: number): Promise<Record<number, DocumentSlot[]>> {
    return (await documentSlotsFor(clinicId, [patientId])).get(patientId) ?? {};
}

/**
 * The same slots for many patients at once (the completion engine reads the whole clinic,
 * decisions/0082). `patientIds` omitted: every patient with an active treatment. Result: per patient
 * id, slots per active treatment id. No side effects.
 */
export async function documentSlotsFor(clinicId: number, patientIds?: number[]): Promise<Map<number, Record<number, DocumentSlot[]>>> {
    const out = new Map<number, Record<number, DocumentSlot[]>>();
    if (patientIds && !patientIds.length) return out;
    let treatmentsQ = db()
        .selectFrom('patient_treatments as t')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select(['t.id', 't.patient_id', 't.started_at', 'v.definition'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'active');
    if (patientIds) treatmentsQ = treatmentsQ.where('t.patient_id', 'in', patientIds);
    const treatments = await treatmentsQ.execute();
    if (!treatments.length) return out;
    const ids = [...new Set(treatments.map((t) => t.patient_id))];
    const [stages, counted, kinds, rules] = await Promise.all([
        db()
            .selectFrom('stage_instances as s')
            .innerJoin('process_instances as i', 'i.id', 's.instance_id')
            .innerJoin('process_versions as pv', 'pv.id', 'i.process_version_id')
            .select(['i.treatment_id', 's.stage_key', 'pv.graph'])
            .where('i.clinic_id', '=', clinicId)
            .where('i.patient_id', 'in', ids)
            .where('s.status', '=', 'active')
            .execute(),
        countedDocuments(db(), clinicId, ids),
        clinicKinds(clinicId),
        documentRules(db(), clinicId, ids),
    ]);
    const requests = await db().selectFrom('document_requests').select(['patient_id', 'kind']).distinct().where('clinic_id', '=', clinicId).where('patient_id', 'in', ids).execute();
    const label = (k: string) => kinds.find((x) => x.code === k)?.label ?? k;
    const slot = (patientId: number, anchor: Anchor, kind: string, required: boolean): DocumentSlot => {
        const mine = counted.filter((d) => d.patient_id === patientId && d.kind === kind);
        const have = mine.filter((d) => rules.serves(d, anchor)).length;
        const newest = mine.map(documentDay).sort((a, b) => b.day.localeCompare(a.day))[0] ?? null;
        return { kind, label: label(kind), required, have, stale: mine.length - have, newest, requested_on: rules.floor(patientId, kind) };
    };
    for (const t of treatments) {
        const wanted = new Map<string, boolean>();
        for (const d of readJson<Definition | null>(t.definition, null)?.documents ?? []) wanted.set(d.kind, d.required);
        for (const s of stages.filter((x) => x.treatment_id === t.id)) {
            const graph = readJson<Graph | null>(s.graph, null);
            const stage = graph && stageByKey(graph, s.stage_key);
            // A stage that blocks on a document needs it now, whatever the service said; a warning keeps it optional.
            for (const p of stage?.prerequisites ?? []) {
                for (const f of conditionFacts(p.when)) if (f.startsWith('document:')) wanted.set(f.slice(9), (wanted.get(f.slice(9)) ?? false) || p.mode === 'block');
            }
        }
        // A doctor's open request makes the kind required now, whatever the service said (decisions/0198).
        for (const r of requests.filter((x) => x.patient_id === t.patient_id)) wanted.set(r.kind, true);
        const own = out.get(t.patient_id) ?? out.set(t.patient_id, {}).get(t.patient_id)!;
        const anchor = { treatmentId: t.id, day: localDate(t.started_at) };
        own[t.id] = [...wanted].map(([kind, required]) => slot(t.patient_id, anchor, kind, required));
    }
    return out;
}
