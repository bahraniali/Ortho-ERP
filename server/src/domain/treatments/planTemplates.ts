/**
 * «بسته‌های آماده» (decisions/0298, owner's decision 2 of 2026-11-09): ready-made treatment plans in Settings, e.g.
 * «ایمپلنت کامل = جراحی + اباتمنت + روکش». A template is only a list of the clinic's treatments in order; on the plan
 * page it prefills rows, which reception can then change (rows, doctors, teeth).
 *
 * Rules it guarantees:
 * - a template names only treatments a plan row can be (not the consultation; orthodontics too since decisions/0307), at
 *   least two;
 * - it holds no price, doctor or tooth (prices come from each treatment's own levels; no made-up numbers);
 * - suggestions are offered only from treatments the clinic has (matched by name), never made by themselves;
 * - a template is switched off, never deleted, so a plan made from it still reads.
 * Every change is audited `plan_template.*`. Never: read or change another clinic's templates.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { planServices } from './plans.js';

/** One template as Settings shows it. */
export interface PlanTemplateView {
    id: number;
    name: string;
    service_ids: number[];
    is_active: boolean;
}

/** A template the clinic could add: a name and its treatments, found among the clinic's own. */
export interface TemplateSuggestion {
    name: string;
    service_ids: number[];
}

/**
 * Starter ideas, by words in the treatments' names (decided by the development team under the owner's go 2026-11-09; to
 * review): each step is one or more name fragments, the first treatment whose name holds one of them fills it.
 */
const IDEAS: Array<{ name: string; steps: string[][] }> = [
    { name: 'ایمپلنت کامل', steps: [['جراحی ایمپلنت', 'ایمپلنت'], ['اباتمنت', 'اباتمنت'], ['روکش ایمپلنت', 'روکش']] },
    { name: 'درمان ریشه و روکش', steps: [['درمان ریشه', 'عصب‌کشی'], ['روکش']] },
];

/** The clinic's templates (switched-off ones too), newest name order, and the ideas it has the treatments for. No side effects. */
export async function planTemplatesPage(clinicId: number) {
    const [rows, services] = await Promise.all([
        db().selectFrom('plan_templates').select(['id', 'name', 'services', 'is_active']).where('clinic_id', '=', clinicId).orderBy('is_active', 'desc').orderBy('name').execute(),
        planServices(db(), clinicId),
    ]);
    const templates: PlanTemplateView[] = rows.map((r) => ({ id: r.id, name: r.name, service_ids: readJson<number[]>(r.services, []), is_active: !!r.is_active }));
    const list = services.map((s) => ({ id: s.id, name: s.name }));
    return { templates, services: list, suggestions: suggestionsFor(list, templates) };
}

/** The ideas whose every step the clinic has a treatment for, and that no template of the same name already holds. Pure. */
export function suggestionsFor(services: Array<{ id: number; name: string }>, templates: Array<{ name: string }>): TemplateSuggestion[] {
    const out: TemplateSuggestion[] = [];
    for (const idea of IDEAS) {
        if (templates.some((t) => t.name === idea.name)) continue;
        const ids: number[] = [];
        for (const step of idea.steps) {
            const hit = step.map((w) => services.find((s) => s.name.includes(w) && !ids.includes(s.id))).find(Boolean);
            if (!hit) break;
            ids.push(hit.id);
        }
        if (ids.length === idea.steps.length) out.push({ name: idea.name, service_ids: ids });
    }
    return out;
}

const templateSchema = z.object({
    name: z.string().trim().min(2, 'نام بسته را بنویسید.').max(120),
    service_ids: z.array(z.coerce.number().int().positive()).min(2, 'بسته دست‌کم دو درمان دارد.').max(12),
    is_active: z.boolean().default(true),
});

/**
 * Add a template (`id` null) or change one. Errors: 404 another clinic's template; 422 on `name`, `service_ids` (a
 * treatment that cannot be a plan row). Result: its id. Side effect: audit `plan_template.saved`.
 */
export async function savePlanTemplate(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    if (id) {
        const own = await db().selectFrom('plan_templates').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!own) throw new HttpError(404);
    }
    const v = parse(templateSchema, input);
    const allowed = new Set((await planServices(db(), clinicId)).map((s) => s.id));
    const bad = v.service_ids.findIndex((s) => !allowed.has(s));
    if (bad >= 0) throw ValidationError.of(`service_ids.${bad}`, 'این درمان در پروندهٔ درمان نمی‌آید (مشاوره جداست) یا فعال نیست.');
    const values = { name: v.name, services: toJson(v.service_ids), is_active: v.is_active ? 1 : 0 };
    let templateId = id;
    if (id) {
        await db().updateTable('plan_templates').set(values).where('id', '=', id).execute();
    } else {
        templateId = Number((await db().insertInto('plan_templates').values({ ...values, clinic_id: clinicId, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    }
    await audit('plan_template.saved', { type: 'clinic', id: clinicId }, { template: templateId, services: v.service_ids.length, active: v.is_active });
    return templateId!;
}
