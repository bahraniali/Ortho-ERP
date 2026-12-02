/**
 * What a treatment points to in the clinic's libraries (decisions/0211, owner's ask 2026-11-02: one page per
 * treatment, the old settings pages become libraries): its letter templates, its usual dental lab and work,
 * and its process, all held in the service's versioned definition (definition.ts). Its contract and consent
 * clauses are layers of their own (contractLayers.ts, decisions/0230), listed here for «استفاده در», as are the
 * catalogue actions of its session templates (decisions/0227), its insurers' coverage rows (decisions/0212,
 * 0231) and its default brands (decisions/0216): since the owner's ask of 2026-11-07 («ترکیب تنظیمات با
 * درمان») every library shows where each item is used.
 *
 * Rules it guarantees:
 * - a treatment suggests only letters written from a template («نامهٔ دیگر»); work letters (extraction,
 *   surgery, restoration) are made from the requested work (decisions/0201) and are never suggested here;
 * - a treatment's lab works are checked by labWorks.ts (decisions/0290); a started treatment's lab work to
 *   start a job from is the first of its works that its start answers pick;
 * - a started treatment reads the links of the version it started with, like its price and process;
 * - «استفاده در» on a library reads each treatment's working definition (its draft, else its published
 *   version), so the library shows what the treatment page shows.
 * Never: read another clinic's services, templates or labs.
 */
import { db } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { WORK_TEMPLATES } from '../letters/requests.js';
import { clinicTemplates } from '../letters/templates.js';
import { clinicLayers } from './contractLayers.js';
import { definitionSchema, type Definition } from './definition.js';
import { labWorkErrors, worksFor } from './labWorks.js';

/**
 * A treatment as a library lists it: where it is used, with a link to its page. `category` marks a category
 * of «درخت درمان» instead (a contract layer, decisions/0230), linked to its place on «درمان‌ها».
 */
export interface ServiceRef { id: number; name: string; category?: true }

/** What a library item is used by, keyed by the item's code or id. */
export type UsedIn = Record<string, ServiceRef[]>;

/**
 * Every library a treatment points to, each item with the treatments (and categories) that use it:
 * `actions` by catalogue code, `insurers` and `kinds` by id, the rest as before.
 */
export interface LibraryUse { letters: UsedIn; labs: UsedIn; processes: UsedIn; clauses: UsedIn; types: UsedIn; actions: UsedIn; insurers: UsedIn; kinds: UsedIn }

/** The links a started treatment carries: letters to offer first and the lab work to start from. */
export interface TreatmentLinks { letters: string[]; lab: { lab_id: number | null; price_id: number | null } }

/**
 * A stored definition's links for a patient with these start answers, or none when it no longer parses. The
 * lab work is the first the answers pick (decisions/0290), so a new job by hand starts from the patient's own.
 */
function linksOf(raw: unknown, form: Record<string, unknown>): TreatmentLinks {
    const d = definitionSchema.safeParse(readJson(raw as string, null));
    if (!d.success) return { letters: [], lab: { lab_id: null, price_id: null } };
    const work = worksFor(d.data.lab, form).find((w) => w.lab_id);
    return { letters: d.data.letters, lab: { lab_id: work?.lab_id ?? null, price_id: work?.price_id ?? null } };
}

/**
 * The letter templates a person picks from in «نامهٔ دیگر», and so the ones a treatment may suggest: switched
 * on and not a work letter. No side effects.
 */
export async function templateChoices(clinicId: number): Promise<Array<{ code: string; name: string; purpose: string }>> {
    return (await clinicTemplates(clinicId)).filter((t) => t.active && !WORK_TEMPLATES.includes(t.code)).map((t) => ({ code: t.code, name: t.name, purpose: t.purpose }));
}

/**
 * Errors for the letters and lab works a draft points to, keyed by field, as the treatment page shows them
 * (`letters.<i>`, `lab.works.<i>.*`); `visits` are the treatment's own and listed visit codes. No side effects.
 */
export async function linkRefErrors(clinicId: number, d: Pick<Definition, 'letters' | 'lab' | 'fields'>, visits: string[] = []): Promise<Record<string, string>> {
    const errors: Record<string, string> = {};
    if (d.letters.length) {
        const offered = new Set((await templateChoices(clinicId)).map((t) => t.code));
        d.letters.forEach((code, i) => {
            if (!offered.has(code)) errors[`letters.${i}`] = WORK_TEMPLATES.includes(code) ? 'این نامه از «درخواست کار» نوشته می‌شود.' : 'این الگوی نامه نیست یا خاموش است.';
        });
    }
    return { ...errors, ...(await labWorkErrors(clinicId, d.lab, d.fields, visits)) };
}

/** The links of each given treatment, from the version it started with and its start answers. No side effects. */
export async function treatmentLinks(clinicId: number, treatmentIds: number[]): Promise<Record<number, TreatmentLinks>> {
    if (!treatmentIds.length) return {};
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select(['t.id', 'v.definition', 't.form_data'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.id', 'in', treatmentIds)
        .execute();
    return Object.fromEntries(rows.map((r) => [r.id, linksOf(r.definition, readJson<Record<string, unknown>>(r.form_data, {}))]));
}

/**
 * «استفاده در»: for each letter template, lab, process, contract clause, appointment type, catalogue action,
 * insurer and material kind, the treatments (and, for clauses, insurers and kinds, the categories) that use
 * it, by name. Every read is the clinic's own. No side effects.
 */
export async function libraryUse(clinicId: number): Promise<LibraryUse> {
    const [services, versions] = await Promise.all([
        db().selectFrom('services').select(['id', 'name', 'current_version_id']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
        db().selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute(),
    ]);
    const use: LibraryUse = { letters: {}, labs: {}, processes: {}, clauses: {}, types: {}, actions: {}, insurers: {}, kinds: {} };
    const add = (into: UsedIn, key: string | number, s: ServiceRef) => {
        const list = (into[String(key)] ??= []);
        if (!list.some((x) => x.id === s.id)) list.push(s);
    };
    for (const s of services) {
        const v = versions.find((x) => x.service_id === s.id && x.status === 'draft') ?? versions.find((x) => x.id === s.current_version_id);
        const parsed = v ? definitionSchema.safeParse(readJson(v.definition, null)) : null;
        if (!parsed?.success) continue;
        const d = parsed.data;
        const ref = { id: s.id, name: s.name };
        add(use.processes, d.process, ref);
        for (const code of d.letters) add(use.letters, code, ref);
        for (const work of d.lab.works) if (work.lab_id) add(use.labs, work.lab_id, ref);
        for (const code of d.appointment_types) add(use.types, code, ref);
        for (const t of d.session_templates) for (const a of t.actions) add(use.actions, a.code, ref);
    }
    const categories = await db().selectFrom('service_categories').select(['id', 'name']).where('clinic_id', '=', clinicId).execute();
    /** The place a per-treatment or per-category row belongs to, or none when it was removed. */
    const placeRef = (scope: 'service' | 'category', targetId: number): ServiceRef | undefined => {
        if (scope === 'service') {
            const s = services.find((x) => x.id === targetId);
            return s && { id: s.id, name: s.name };
        }
        const c = categories.find((x) => x.id === targetId);
        return c && { id: c.id, name: c.name, category: true };
    };
    // A clause is in use while any layer lists it, switched on or off: switching a layer on restores its list.
    for (const l of await clinicLayers(clinicId)) {
        const ref = placeRef(l.scope, l.target_id);
        if (ref) for (const code of l.clauses) add(use.clauses, code, ref);
    }
    // An insurer's «همهٔ درمان‌ها» row is the clinic's default, not a use: only its own rows for a treatment or a category count.
    for (const r of await db().selectFrom('insurance_coverage').select(['insurer_id', 'target', 'target_id']).where('clinic_id', '=', clinicId).where('target', 'in', ['service', 'category']).execute()) {
        const ref = placeRef(r.target as 'service' | 'category', r.target_id);
        if (ref) add(use.insurers, r.insurer_id, ref);
    }
    // A kind is used where a treatment or category sets a default brand of it, for any doctor or one.
    for (const r of await db().selectFrom('material_defaults').select(['kind_id', 'target', 'target_id']).where('clinic_id', '=', clinicId).where('target', 'in', ['service', 'category']).execute()) {
        const ref = placeRef(r.target as 'service' | 'category', r.target_id);
        if (ref) add(use.kinds, r.kind_id, ref);
    }
    return use;
}
