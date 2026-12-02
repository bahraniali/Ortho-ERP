/**
 * Letter templates (phase 6.1, decisions/0086): what a referral, an opinion request, a health
 * clearance or a plain letter says by default, who it goes to, which documents it suggests attaching,
 * what kind of answer it expects and whether the recipient must confirm what they read.
 *
 * Rules:
 * - every save is a new version (rows never change or disappear); the latest version of a code is the
 *   one in use and a letter keeps the code and version it was written from;
 * - a clinic that saved nothing uses the starter templates here (version 0); switching one off is a
 *   new version with `active` false, so old letters still name it;
 * - read-back confirmation is a per-template setting, on by default for irreversible work (extraction,
 *   surgery) and off for opinion requests (owner's decision 2026-10-27);
 * - the body's placeholders ({بیمار}, {سن}, {درمان}, {پزشک}, {مطب}, {گیرنده}, {تاریخ}) are filled once,
 *   when the letter is written; the person edits the result before sending;
 * - a template is only the frame (decisions/0201, owner 2026-11-01): the work asked for is the letter's
 *   request block, and «{کار}» in its subject or body is filled from that block (requests.ts `fillWork`),
 *   so the text never names other work; the signature, clinic and date are the printed page's, not the body's.
 * Never: read or write another clinic's templates.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { WORK } from './requests.js';
import { chartViewSchema } from '../services/definition.js';

export const PURPOSES = { referral: 'ارجاع برای انجام کار', opinion: 'درخواست نظر', clearance: 'نامهٔ سلامت', information: 'اطلاع‌رسانی' } as const;
export type Purpose = keyof typeof PURPOSES;

/** Who a template writes to: a named doctor, a specialty (any colleague of it), a physician, or a colleague in this clinic. */
export const RECIPIENT_KINDS = { doctor: 'پزشک مشخص', specialty: 'متخصص یک رشته', physician: 'پزشک معالج بیمار', internal: 'همکار همین مطب' } as const;
export type RecipientKind = keyof typeof RECIPIENT_KINDS;

/** The answer a letter waits for: none, a written reply, or the health clearance form (6.4). */
export const REPLY_KINDS = { none: 'بدون پاسخ', text: 'پاسخ نوشتاری', clearance: 'فرم آمادگی برای درمان' } as const;
export type ReplyKind = keyof typeof REPLY_KINDS;

/** The words the body may hold, filled when a letter is written. */
export const PLACEHOLDERS = ['{بیمار}', '{سن}', '{درمان}', '{پزشک}', '{مطب}', '{گیرنده}', '{تاریخ}'] as const;

/** Every word the template editor offers: the placeholders and «{کار}», the request's work (filled from the request, not here). */
export const TEMPLATE_WORDS = [...PLACEHOLDERS, WORK];

export const templateSchema = z.object({
    name: z.string().trim().min(2, 'نام را بنویسید.').max(80),
    purpose: z.enum(Object.keys(PURPOSES) as [Purpose, ...Purpose[]]),
    recipient_kind: z.enum(Object.keys(RECIPIENT_KINDS) as [RecipientKind, ...RecipientKind[]]),
    specialty: z.string().trim().max(100).default(''),
    subject: z.string().trim().min(2, 'موضوع را بنویسید.').max(200),
    body: z.string().trim().min(10, 'متن کوتاه است.').max(6000, 'متن بیش از حد بلند است.'),
    attachment_kinds: z.array(z.string().max(40)).max(20).default([]),
    reply_kind: z.enum(Object.keys(REPLY_KINDS) as [ReplyKind, ...ReplyKind[]]),
    requires_ack: z.boolean(),
    active: z.boolean().default(true),
    /** The odontogram's view its letters show (decisions/0322, owner's ask 2026-11-12); «معمولی» unless set. */
    chart_view: chartViewSchema,
});
export type TemplateDefinition = z.infer<typeof templateSchema>;

/** A template in use: its code and version beside its definition. */
export interface LetterTemplate extends TemplateDefinition { code: string; version: number }

/**
 * The starter templates (written by the development team under the owner's go 2026-10-31; to review with
 * the reference clinic's own letters). Legal wording needs a lawyer before it is relied on (owner 2026-10-27).
 */
const STARTER: Record<string, Omit<TemplateDefinition, 'chart_view'>> = {
    extraction: {
        name: 'ارجاع کشیدن دندان',
        purpose: 'referral',
        recipient_kind: 'specialty',
        specialty: 'جراح دهان، فک و صورت',
        subject: 'درخواست {کار} برای درمان ارتودنسی',
        body: 'همکار گرامی {گیرنده}\nبا سلام، {بیمار} ({سن}) برای {درمان} زیر نظر اینجانب است. خواهشمند است {کار} را برای دندان‌های فهرست و نقشهٔ همین نامه انجام دهید. پیش از انجام کار، لطفاً شمارهٔ دندان‌ها را با همین نامه تطبیق دهید و تأیید کنید.\nبا سپاس',
        attachment_kinds: ['opg'],
        reply_kind: 'text',
        requires_ack: true,
        active: true,
    },
    surgery: {
        name: 'ارجاع جراحی',
        purpose: 'referral',
        recipient_kind: 'specialty',
        specialty: 'جراح دهان، فک و صورت',
        subject: 'درخواست {کار}',
        body: 'همکار گرامی {گیرنده}\nبا سلام، {بیمار} ({سن}) برای {درمان} زیر نظر اینجانب است. خواهشمند است {کار} را طبق فهرست همین نامه ارزیابی و انجام دهید و نتیجه را اعلام فرمایید.\nبا سپاس',
        attachment_kinds: ['opg', 'ceph', 'cbct'],
        reply_kind: 'text',
        requires_ack: true,
        active: true,
    },
    restorative: {
        name: 'ارجاع ترمیم، عصب‌کشی و جرم‌گیری',
        purpose: 'referral',
        recipient_kind: 'specialty',
        specialty: 'دندانپزشک عمومی',
        subject: 'درخواست {کار}',
        body: 'همکار گرامی {گیرنده}\nبا سلام، {بیمار} ({سن}) برای {درمان} زیر نظر اینجانب است. خواهشمند است {کار} را طبق فهرست همین نامه انجام دهید و پایان آن را اعلام فرمایید.\nبا سپاس',
        attachment_kinds: ['opg'],
        reply_kind: 'text',
        requires_ack: false,
        active: true,
    },
    opinion: {
        name: 'درخواست نظر همکار',
        purpose: 'opinion',
        recipient_kind: 'doctor',
        specialty: '',
        subject: 'درخواست نظر دربارهٔ طرح درمان',
        body: 'همکار گرامی {گیرنده}\nبا سلام، نظر شما را دربارهٔ طرح درمان {بیمار} ({سن}) جویا هستم. مدارک بیمار پیوست است.\nبا سپاس',
        attachment_kinds: ['opg', 'ceph', 'photos'],
        reply_kind: 'text',
        requires_ack: false,
        active: true,
    },
    clearance: {
        name: 'نامهٔ سلامت',
        purpose: 'clearance',
        recipient_kind: 'physician',
        specialty: '',
        subject: 'استعلام آمادگی پزشکی برای درمان ارتودنسی',
        body: 'پزشک محترم {گیرنده}\nبا سلام، {بیمار} ({سن}) قرار است {درمان} را شروع کند. خواهشمند است آمادگی ایشان برای درمان و ملاحظات لازم (داروها، بیماری‌ها، احتیاط‌ها) را اعلام فرمایید.\nبا سپاس',
        attachment_kinds: [],
        reply_kind: 'clearance',
        requires_ack: false,
        active: true,
    },
    information: {
        name: 'نامهٔ اطلاع‌رسانی',
        purpose: 'information',
        recipient_kind: 'doctor',
        specialty: '',
        subject: 'گزارش درمان بیمار',
        body: 'همکار گرامی {گیرنده}\nبا سلام، به اطلاع می‌رساند {بیمار} ({سن}) تحت {درمان} در این مطب است.\nبا سپاس',
        attachment_kinds: [],
        reply_kind: 'none',
        requires_ack: false,
        active: true,
    },
    // A colleague in the clinic: the opinion or the work goes to their «برای من» list (decisions/0091).
    internal: {
        name: 'ارجاع داخلی به همکار',
        purpose: 'opinion',
        recipient_kind: 'internal',
        specialty: '',
        subject: 'ارجاع داخلی',
        body: 'همکار گرامی\nبا سلام، لطفاً {بیمار} ({سن}) را ببینید و نظر یا اقدام خود را ثبت کنید.\nبا سپاس',
        attachment_kinds: ['opg', 'photos'],
        reply_kind: 'text',
        requires_ack: false,
        active: true,
    },
};

/** The latest saved version of every code this clinic saved. */
async function saved(clinicId: number): Promise<Map<string, LetterTemplate>> {
    const rows = await db().selectFrom('letter_templates').select(['code', 'version', 'definition']).where('clinic_id', '=', clinicId).orderBy('version', 'asc').execute();
    const out = new Map<string, LetterTemplate>();
    for (const r of rows) {
        const def = templateSchema.safeParse(readJson(r.definition, null));
        if (def.success) out.set(r.code, { ...def.data, code: r.code, version: r.version });
    }
    return out;
}

/** Every template of the clinic, switched off ones included, starters first. No side effects. */
export async function clinicTemplates(clinicId: number): Promise<LetterTemplate[]> {
    const own = await saved(clinicId);
    const starters = Object.entries(STARTER).map(([code, def]) => own.get(code) ?? { ...def, chart_view: 'normal' as const, code, version: 0 });
    return [...starters, ...[...own.values()].filter((t) => !(t.code in STARTER))];
}

/** One template in use. Throws HttpError 404 for an unknown code. */
export async function templateOf(clinicId: number, code: string): Promise<LetterTemplate> {
    const t = (await clinicTemplates(clinicId)).find((x) => x.code === code);
    if (!t) throw new HttpError(404);
    return t;
}

/**
 * Save a template: a new version of `code`, or a new template when `code` is empty. Nothing is saved
 * when nothing changed. Result: its code and version. Throws 404 for an unknown code, 422 for an
 * invalid definition. Side effect: audit `letter_template.saved` (code and version, not the text).
 */
export async function saveTemplate(user: AuthUser, code: string | null, input: unknown): Promise<{ code: string; version: number }> {
    const clinicId = user.clinic!.clinicId;
    const def = parse(templateSchema, input);
    const current = code ? await templateOf(clinicId, code) : null;
    const target = current?.code ?? `t${Date.now().toString(36)}`;
    if (current && JSON.stringify(definitionOf(current)) === JSON.stringify(def)) return { code: target, version: current.version };
    const version = (current?.version ?? 0) + 1;
    await db().insertInto('letter_templates').values({ clinic_id: clinicId, code: target, version, definition: toJson(def), created_by: user.id }).execute();
    await audit('letter_template.saved', { type: 'clinic', id: clinicId }, { code: target, version });
    return { code: target, version };
}

/** A template's definition without its code and version, in the schema's key order. */
const definitionOf = (t: LetterTemplate): TemplateDefinition => templateSchema.parse(t);

/** Fill the placeholders of a template's text. Unknown values stay empty rather than show braces. */
export function fillPlaceholders(text: string, values: Partial<Record<(typeof PLACEHOLDERS)[number], string>>): string {
    return PLACEHOLDERS.reduce((s, p) => s.split(p).join(values[p] ?? ''), text);
}
