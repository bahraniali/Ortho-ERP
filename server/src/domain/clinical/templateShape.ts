/**
 * The shape of a treatment's session templates (decisions/0227, owner's ask 2026-11-03 «الگوهای درمان
 * منتقل بشه به هر درمان»): a template is a name, its own form (fields built like the action catalogue's,
 * each with a default and, optionally, «از جلسهٔ قبل») and catalogue actions it adds with the values it fixes.
 *
 * Rules it guarantees:
 * - a template's own form is recorded as one action of code `tpl_<key>`, so the session's list, the
 *   signature and the summary treat it like any other action; its words come from the treatment version
 *   it was written with;
 * - a template has a form or actions, never neither.
 * Never: read the database (treatmentTemplates.ts does), or decide defaults (defaults.ts layers them).
 */
import { z } from '../../lib/validate.js';
import { actionFieldSchema, cleanDetails, type ActionDef, type ActionField } from './catalogue.js';

/** Codes of template actions start with this; catalogue codes never do (decisions/0227). */
export const TEMPLATE_PREFIX = 'tpl_';

const key = z.string().regex(/^[a-z][a-z0-9_]{0,35}$/, 'فقط حروف کوچک انگلیسی، عدد و _');

export const sessionTemplateSchema = z
    .object({
        key,
        name: z.string().trim().min(1, 'نام فرم لازم است.').max(60),
        fields: z.array(actionFieldSchema).max(15).default([]),
        /** Catalogue actions the template adds, with only the values it fixes; the rest come from the defaults. */
        actions: z.array(z.object({ code: z.string(), details: z.record(z.unknown()).default({}) }).strict()).max(10).default([]),
        /**
         * The visit (appointment type code) this is the form of (decisions/0287): edited in that visit's card and
         * offered first at its sessions. Absent: offered at any session of the treatment, as before.
         */
        visit: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional(),
    })
    .strict()
    .refine((t) => t.fields.length > 0 || t.actions.length > 0, { message: 'فرم دست‌کم یک پرسش یا یک کار درمانی لازم دارد.', path: ['fields'] })
    .refine((t) => new Set(t.fields.map((f) => f.key)).size === t.fields.length, { message: 'کلید فیلدها تکراری است.', path: ['fields'] });
export type SessionTemplate = z.infer<typeof sessionTemplateSchema>;

/** A treatment's templates: at most twenty (a form per visit since decisions/0287), keys unique. */
export const sessionTemplatesSchema = z
    .array(sessionTemplateSchema)
    .max(20)
    .default([])
    .refine((list) => new Set(list.map((t) => t.key)).size === list.length, { message: 'کلید الگوها تکراری است.' });

/** The action code a template's own form is recorded with. Pure. */
export const templateCode = (t: Pick<SessionTemplate, 'key'>) => `${TEMPLATE_PREFIX}${t.key}`;

/** Whether an action code is a template's own form. Pure. */
export const isTemplateCode = (code: string) => code.startsWith(TEMPLATE_PREFIX);

/** The template's own form as an action definition, for the session form and its sentence. Pure. */
export function templateAction(t: SessionTemplate): ActionDef {
    return { code: templateCode(t), label: t.name, enabled: true, fields: t.fields as ActionField[] };
}

/**
 * The templates' visits checked against the treatment's visits (its own and the general ones it lists,
 * decisions/0287). Errors keyed `session_templates.<i>.visit`. Pure.
 */
export function templateVisitErrors(templates: SessionTemplate[], visits: ReadonlySet<string>): Record<string, string> {
    const errors: Record<string, string> = {};
    templates.forEach((t, i) => {
        if (t.visit && !visits.has(t.visit)) errors[`session_templates.${i}.visit`] = 'این ویزیت مال این درمان نیست؛ فرم را به ویزیتی از همین درمان وصل کنید.';
    });
    return errors;
}

/**
 * The templates' catalogue actions checked against the clinic's offered actions: a code it does not offer
 * or a value its field refuses. Errors keyed `session_templates.<i>.actions.<n>[.details.<field>]`. Pure.
 */
export function templateRefErrors(templates: SessionTemplate[], offered: ActionDef[]): Record<string, string> {
    const errors: Record<string, string> = {};
    templates.forEach((t, i) =>
        t.actions.forEach((a, n) => {
            const at = `session_templates.${i}.actions.${n}`;
            const def = offered.find((x) => x.code === a.code && x.enabled);
            if (!def) errors[at] = 'این کار درمانی در فهرست کارهای درمانی مطب نیست.';
            else for (const [k, m] of Object.entries(cleanDetails(def, a.details, { partial: true }).errors)) errors[`${at}.${k}`] = m;
        }),
    );
    return errors;
}
