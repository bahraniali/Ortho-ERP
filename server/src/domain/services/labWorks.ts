/**
 * «کارهای لابراتواری این درمان» (decisions/0290, owner's decision 2026-11-09): what a treatment sends to a
 * dental lab, held in its versioned definition (`lab`). Each work has a name, its usual lab and line of that
 * lab's price list, its try-in rounds before delivery with the days each round takes, the start-question
 * answers that pick it (like a price level's `answers`) and the visits after which it is ordered.
 *
 * Rules it guarantees:
 * - a work applies to a patient when it has no answers, or when every answer it names is the patient's;
 *   so a treatment with one work needs no question, and removable orthodontics picks Hawley or expansion
 *   plate from the start question;
 * - a work names a lab of this clinic and, when given, an active line of that lab's own price list; its
 *   answers name an option of a single-choice start question; its visits are the treatment's own;
 * - the single `{lab_id, price_id}` of decisions/0211 reads as one work, and `upgradeEveryClinicsLabWorks`
 *   rewrites it in place in each treatment's published version and draft at start, once;
 * - a work's order form (`order_fields`, decisions/0291) has the shape of the action catalogue's fields, so the
 *   same editor and inputs serve it; a field whose key is a start question's or a session form's is prefilled
 *   from it when the job is made (labwork/jobOrders.ts).
 * Never: create or change lab jobs (labwork/sessionOrders.ts does), or read another clinic's labs.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { z } from '../../lib/validate.js';
import { actionFieldSchema } from '../clinical/catalogue.js';

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _');
const days = z.number().int().min(1, 'دست‌کم یک روز').max(180);

/** One try-in round before delivery, e.g. «امتحان مومی», and the days the lab usually takes for it. */
export const labStepSchema = z.object({ name: z.string().trim().min(1).max(60), days, optional: z.boolean().default(false) }).strict();
export type LabStep = z.infer<typeof labStepSchema>;

export const labWorkSchema = z
    .object({
        key,
        name: z.string().trim().min(1, 'نام کار را بنویسید.').max(80),
        lab_id: z.number().int().positive().nullable().default(null),
        price_id: z.number().int().positive().nullable().default(null),
        /** Try-ins before delivery, in order; empty = the work comes back finished. */
        steps: z.array(labStepSchema).max(8).default([]),
        /** Days of the delivery round; null = the price line's turnaround, else a week (labwork/jobs.ts). */
        final_days: days.nullable().default(null),
        /** Start-question answers that pick this work, by field key; empty = every patient of the treatment. */
        answers: z.record(key, z.string().trim().min(1).max(40)).default({}),
        /** Visit (appointment type) codes whose signed session orders this work. */
        order_after: z.array(key).max(20).default([]),
        /**
         * The doctor's order form for this work (decisions/0291, owner's decision 2026-11-09), e.g. for a plate:
         * jaw, design, clasps, screw, colour, note. Same shape as an action's fields (clinical/catalogue.ts).
         */
        order_fields: z.array(actionFieldSchema).max(20).default([]),
    })
    .strict()
    .refine((w) => new Set(w.order_fields.map((f) => f.key)).size === w.order_fields.length, { message: 'کلید فیلدهای دستور تکراری است.', path: ['order_fields'] });
export type LabWork = z.infer<typeof labWorkSchema>;

/** Today's shape from a stored `lab`: decisions/0211's single lab and line become one work. Pure. */
export function upgradeLegacyLab(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object') return {};
    const r = raw as Record<string, unknown>;
    if ('works' in r || 'enabled' in r) return raw;
    if (!('lab_id' in r) && !('price_id' in r)) return raw;
    const labId = typeof r.lab_id === 'number' ? r.lab_id : null;
    const priceId = typeof r.price_id === 'number' ? r.price_id : null;
    return labId ? { enabled: true, works: [{ key: 'work_1', name: typeof r.name === 'string' ? r.name : 'کار لابراتوار', lab_id: labId, price_id: priceId }] } : { enabled: false, works: [] };
}

export const treatmentLabSchema = z.preprocess(
    upgradeLegacyLab,
    z
        .object({
            /** «این درمان کار لابراتواری دارد». Off keeps the list, so switching back on restores it. */
            enabled: z.boolean().default(false),
            works: z.array(labWorkSchema).max(12).default([]),
        })
        .strict()
        .superRefine((l, ctx) => {
            const keys = new Set<string>();
            l.works.forEach((w, i) => {
                if (keys.has(w.key)) ctx.addIssue({ code: 'custom', path: ['works', i, 'key'], message: 'کد کار تکراری است.' });
                keys.add(w.key);
            });
        }),
);
export type TreatmentLab = z.infer<typeof treatmentLabSchema>;

const matches = (w: LabWork, form: Record<string, unknown>) => Object.entries(w.answers).every(([k, v]) => String(form[k] ?? '') === v);

/** The works a patient of the treatment gets, given their start answers; none while the switch is off. Pure. */
export function worksFor(lab: TreatmentLab, form: Record<string, unknown>): LabWork[] {
    return lab.enabled ? lab.works.filter((w) => matches(w, form)) : [];
}

/** The patient's works ordered after a visit of `visitCode`. Pure. */
export function worksOrderedAfter(lab: TreatmentLab, form: Record<string, unknown>, visitCode: string): LabWork[] {
    return worksFor(lab, form).filter((w) => w.order_after.includes(visitCode));
}

/**
 * Errors keyed by field path (`lab.works.<i>.lab_id`, `.price_id`, `.answers`, `.order_after`) for works that
 * name a lab or line the clinic does not offer, an answer the start questions lack, or a visit that is not the
 * treatment's (`visits`: its own and listed general codes). No side effects.
 */
export async function labWorkErrors(clinicId: number, lab: TreatmentLab, fields: Array<{ key: string; type: string; options: Array<{ value: string }> }>, visits: string[]): Promise<Record<string, string>> {
    const errors: Record<string, string> = {};
    if (!lab.works.length) return errors;
    const [labs, prices] = await Promise.all([
        db().selectFrom('dental_labs').select(['id', 'is_active']).where('clinic_id', '=', clinicId).execute(),
        db().selectFrom('dental_lab_prices').select(['id', 'lab_id']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).execute(),
    ]);
    lab.works.forEach((w, i) => {
        const at = `lab.works.${i}`;
        if (w.lab_id && !labs.some((l) => l.id === w.lab_id && l.is_active)) errors[`${at}.lab_id`] = 'این لابراتوار نیست یا خاموش است.';
        else if (w.price_id && !w.lab_id) errors[`${at}.price_id`] = 'اول لابراتوار را انتخاب کنید.';
        else if (w.price_id && !prices.some((p) => p.id === w.price_id && p.lab_id === w.lab_id)) errors[`${at}.price_id`] = 'این کار در فهرست این لابراتوار نیست.';
        for (const [k, v] of Object.entries(w.answers)) {
            const f = fields.find((x) => x.key === k && x.type === 'select');
            if (!f || !f.options.some((o) => o.value === v)) errors[`${at}.answers`] = 'پاسخ این کار در پرسش‌های شروع درمان نیست.';
        }
        if (w.order_after.some((c) => !visits.includes(c))) errors[`${at}.order_after`] = 'این ویزیت از ویزیت‌های این درمان نیست.';
    });
    return errors;
}

/** Whether a stored definition still holds decisions/0211's single lab. Pure. */
const isLegacy = (lab: unknown) => !!lab && typeof lab === 'object' && !('works' in lab) && ('lab_id' in lab || 'price_id' in lab);

/**
 * Rewrite decisions/0211's `lab: {lab_id, price_id}` as one lab work in every published version and draft of
 * a clinic's treatments, named after its price line (else its lab). Idempotent: a rewritten definition is
 * never touched again. Result: versions changed. No audit: it only reshapes what the treatment already held.
 */
export async function upgradeLabWorks(conn: Conn, clinicId: number): Promise<number> {
    const versions = await conn.selectFrom('service_versions').select(['id', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute();
    let changed = 0;
    for (const v of versions) {
        const def = readJson<Record<string, unknown>>(v.definition, {});
        if (!isLegacy(def.lab)) continue;
        const old = def.lab as { lab_id?: number | null; price_id?: number | null };
        const price = old.price_id ? await conn.selectFrom('dental_lab_prices').select('name').where('id', '=', old.price_id).where('clinic_id', '=', clinicId).executeTakeFirst() : undefined;
        const lab = old.lab_id ? await conn.selectFrom('dental_labs').select('name').where('id', '=', old.lab_id).where('clinic_id', '=', clinicId).executeTakeFirst() : undefined;
        const next = upgradeLegacyLab({ ...old, name: price?.name ?? (lab ? `کار ${lab.name}` : undefined) });
        await conn.updateTable('service_versions').set({ definition: toJson({ ...def, lab: next }) }).where('id', '=', v.id).execute();
        changed++;
    }
    return changed;
}

/** Run `upgradeLabWorks` for every clinic, at start (decisions/0290). Result: versions changed. */
export async function upgradeEveryClinicsLabWorks(): Promise<number> {
    const clinics = await db().selectFrom('clinics').select('id').execute();
    let changed = 0;
    for (const c of clinics) changed += await transaction((tx) => upgradeLabWorks(tx, c.id));
    return changed;
}
