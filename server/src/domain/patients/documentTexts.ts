/**
 * The clinic's own wording of a contract's and a consent's terms (phase 4.4, decisions/0076),
 * Settings → «متن قرارداد و رضایت‌نامه».
 *
 * Rules: every save is a new version (rows are never changed or deleted); a page always shows the
 * latest version, and a signed document keeps the exact terms it showed in its own sealed data, so a
 * later change never alters what a patient signed. A clinic that has written nothing uses the
 * starter wording here.
 * Never: read or write another clinic's texts.
 */
import { db } from '../../db/index.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

export const TEXT_CODES = ['contract', 'consent', 'plan'] as const;
export type TextCode = (typeof TEXT_CODES)[number];

export const TEXT_LABELS: Record<TextCode, string> = { contract: 'بندهای قرارداد درمان', consent: 'متن رضایت‌نامهٔ درمان', plan: 'متن طرح درمان' };

/**
 * The starter wording, one term per line, until the clinic writes its own (written by the build
 * thread under the owner's go 2026-10-30; to review with the reference clinic's own contract).
 */
const STARTER: Record<TextCode, string> = {
    contract: [
        'هزینهٔ درمان همان است که در این قرارداد آمده و در طول درمان تغییر نمی‌کند، مگر با الحاقیه‌ای که بیمار امضا کند.',
        'اقساط در سررسید پرداخت می‌شوند. قسط معوق طبق سیاست مطب ممکن است گرفتن نوبت تازه را تا پرداخت آن متوقف کند؛ ویزیت اورژانس هیچ‌گاه متوقف نمی‌شود.',
        'بیمار در نوبت‌ها حاضر می‌شود و دستورهای پزشک را رعایت می‌کند. غیبت‌های پیاپی ممکن است مدت درمان را طولانی کند.',
        'هزینهٔ دستگاه یا براکتی که بر اثر بی‌احتیاطی بیمار بشکند یا گم شود جداگانه دریافت می‌شود.',
        'اگر بیمار درمان را نیمه‌کاره رها کند، هزینهٔ کارهای انجام‌شده تا آن روز دریافت می‌شود.',
    ].join('\n'),
    consent: [
        'روش درمان، مدت تقریبی، جایگزین‌ها و خطرهای رایج آن برای من توضیح داده شد و پرسش‌هایم پاسخ گرفت.',
        'می‌دانم نتیجهٔ درمان به همکاری من (رعایت بهداشت، بستن کش و پلاک، حضور در نوبت‌ها) بستگی دارد.',
        'می‌دانم ممکن است در طول درمان درد خفیف، زخم دهان، لق شدن موقت دندان یا تحلیل ریشه پیش بیاید.',
        'با گرفتن عکس و قالب از دندان‌ها برای پروندهٔ درمان موافقم.',
    ].join('\n'),
    // The treatment plan is signed apart from the contract (decisions/0173): what will be done, not what it costs.
    plan: [
        'طرح درمان بالا، مدت تقریبی آن و دستگاهی که به کار می‌رود برای من توضیح داده شد.',
        'می‌دانم مدت درمان تخمینی است و به رشد، همکاری و حضور منظم من در نوبت‌ها بستگی دارد.',
        'هر تغییری در این طرح (مثلاً کشیدن دندان یا تغییر دستگاه) پیش از انجام برای من توضیح داده می‌شود و طرح تازه امضا می‌شود.',
    ].join('\n'),
};

/** The latest wording of `code`, as stored (one term per line), and its version (0 for the starter). */
export async function currentText(clinicId: number, code: TextCode): Promise<{ body: string; version: number }> {
    const r = await db().selectFrom('document_texts').select(['body', 'version']).where('clinic_id', '=', clinicId).where('code', '=', code).orderBy('version', 'desc').executeTakeFirst();
    return r ?? { body: STARTER[code], version: 0 };
}

/** The latest wording of `code` as the page's numbered terms. */
export async function currentTerms(clinicId: number, code: TextCode): Promise<string[]> {
    return (await currentText(clinicId, code)).body
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean);
}

/** The settings page: each text with its latest wording and version. */
export async function clinicTexts(clinicId: number) {
    return Promise.all(TEXT_CODES.map(async (code) => ({ code, label: TEXT_LABELS[code], ...(await currentText(clinicId, code)) })));
}

const saveSchema = z.object({
    code: z.enum(TEXT_CODES),
    body: z.string().trim().min(20, 'متن کوتاه است.').max(8000, 'متن بیش از حد بلند است.'),
});

/**
 * Save a new version of one text. Nothing is saved when the wording did not change. Result: the
 * version now current. Errors: 422 for an unknown code or a too short or too long text. Side
 * effect: audit `document_text.saved` (code and version, not the text).
 */
export async function saveText(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(saveSchema, input);
    const now = await currentText(clinicId, v.code);
    if (now.body === v.body) return now.version;
    const version = now.version + 1;
    await db().insertInto('document_texts').values({ clinic_id: clinicId, code: v.code, version, body: v.body, created_by: user.id }).execute();
    await audit('document_text.saved', { type: 'clinic', id: clinicId }, { code: v.code, version });
    return version;
}
