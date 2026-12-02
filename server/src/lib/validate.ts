import { z, type ZodTypeAny } from 'zod';
import { ValidationError } from './errors.js';

/** Persian messages for the zod checks the app uses. */
const messages: z.ZodErrorMap = (issue, ctx) => {
    switch (issue.code) {
        case 'invalid_type':
            return { message: issue.received === 'undefined' || issue.received === 'null' ? 'این فیلد الزامی است.' : 'مقدار معتبر نیست.' };
        case 'too_small':
            return { message: issue.type === 'string' ? (issue.minimum === 1 ? 'این فیلد الزامی است.' : `حداقل ${issue.minimum} نویسه.`) : issue.type === 'array' ? `حداقل ${issue.minimum} مورد لازم است.` : `حداقل ${issue.minimum}.` };
        case 'too_big':
            return { message: issue.type === 'string' ? `حداکثر ${issue.maximum} نویسه.` : issue.type === 'array' ? `حداکثر ${issue.maximum} مورد.` : `حداکثر ${issue.maximum}.` };
        case 'invalid_enum_value':
            return { message: 'گزینه انتخاب‌شده معتبر نیست.' };
        case 'invalid_string':
            return { message: 'قالب معتبر نیست.' };
        default:
            return { message: ctx.defaultError };
    }
};
z.setErrorMap(messages);

/** Parse input or throw a field-keyed ValidationError ("fields.2.label" style keys). */
export function parse<S extends ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
    const r = schema.safeParse(input);
    if (r.success) return r.data;
    const errors: Record<string, string> = {};
    for (const i of r.error.issues) {
        const key = i.path.join('.') || '_';
        if (!errors[key]) errors[key] = i.message;
    }
    throw new ValidationError(errors);
}

/**
 * Optional free text: the request middleware turns an empty field into null (http/app.ts), so a
 * text that may be empty reads null as ''. Without it a service whose field had no hint could not
 * be saved from its page (found 2026-11-01, decisions/0131).
 */
export const optionalText = (max: number) => z.preprocess((v) => v ?? '', z.string().trim().max(max));

export { z };
