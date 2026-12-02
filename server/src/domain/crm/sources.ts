/**
 * Where enquiries come from («از کجا آمده», decisions/0302, owner's go 2026-11-09): the real channels an Iranian
 * clinic gets patients from (دیوار، گوگل، اینستاگرام، تلگرام، واتساپ، بله، تابلو، معرفی بیمار…), and the clinic's
 * own ones, so «سایر» and «اینستاگرام» no longer swallow everything and the cost of a patient per source can be
 * counted (reports/funnel.ts).
 *
 * Rules it guarantees:
 * - the base sources come with the app and keep every code leads were saved with before (phone, walk_in, instagram,
 *   website, referral, ortho_ir, smile, process, other), so old leads read as before;
 * - a clinic adds its own sources (codes `c_…`, never meeting a base code) and hides base ones it never uses (the
 *   lead_reasons pattern, decisions/0232). A hidden source is not offered any more; leads already saved with it keep
 *   its label;
 * - «سایر» is always offered; sources other apps set (ارتو from Ortho.ir, «فرایند درمان» from a process action) are
 *   never offered by hand, but a lead that has one may keep it.
 * Never: delete a source (leads point at it), or let one clinic see another's sources.
 */
import { randomBytes } from 'node:crypto';
import { db, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/**
 * The base sources in offering order. The new channels and their words are the review's list of 2026-11-09
 * (decided by the development team under the owner's go 2026-11-09; to review); «معرفی» became «معرفی بیمار».
 */
export const BASE_SOURCES = {
    phone: 'تماس تلفنی',
    walk_in: 'مراجعهٔ حضوری',
    divar: 'دیوار',
    google: 'گوگل',
    instagram: 'اینستاگرام',
    telegram: 'تلگرام',
    whatsapp: 'واتساپ',
    bale: 'بله',
    billboard: 'تابلو و تبلیغات محیطی',
    referral: 'معرفی بیمار',
    website: 'سایت',
    // Leads that arrive from Ortho.ir (S8).
    ortho_ir: 'ارتو',
    // People who made a smile preview in Ortho Smile and chose this clinic (decisions/0037).
    smile: 'لبخند ارتو',
    // Opened by a treatment process's «ثبت متقاضی برای پیگیری» action (decisions/0105).
    process: 'فرایند درمان',
    other: 'سایر',
} as const;
export type BaseSource = keyof typeof BASE_SOURCES;

/** The source every list ends with. */
export const OTHER_SOURCE = 'other';

/** Sources another app or a process sets; nobody picks them by hand. */
const SYSTEM_SOURCES: readonly string[] = ['ortho_ir', 'process'];

/** One source as a clinic sees it. */
export interface SourceView {
    code: string;
    label: string;
    hidden: boolean;
    custom: boolean;
    /** Set by another app; never offered by hand. */
    system: boolean;
}

/** The clinic's sources, hidden ones included: base first, then its own, «سایر» last. No side effects. */
export async function clinicSources(clinicId: number, conn: Conn = db()): Promise<SourceView[]> {
    const rows = await conn.selectFrom('lead_sources').select(['code', 'label', 'hidden']).where('clinic_id', '=', clinicId).orderBy('id').execute();
    const hidden = new Set(rows.filter((r) => r.hidden).map((r) => r.code));
    const base = (Object.entries(BASE_SOURCES) as Array<[string, string]>)
        .filter(([code]) => code !== OTHER_SOURCE)
        .map(([code, label]) => ({ code, label, hidden: hidden.has(code), custom: false, system: SYSTEM_SOURCES.includes(code) }));
    const own = rows.filter((r) => r.code.startsWith('c_')).map((r) => ({ code: r.code, label: r.label ?? r.code, hidden: !!r.hidden, custom: true, system: false }));
    return [...base, ...own, { code: OTHER_SOURCE, label: BASE_SOURCES.other, hidden: false, custom: false, system: false }];
}

/** Every source's label by code, hidden ones included: for showing leads and reports. No side effects. */
export async function sourceLabels(clinicId: number, conn: Conn = db()): Promise<Record<string, string>> {
    return Object.fromEntries((await clinicSources(clinicId, conn)).map((s) => [s.code, s.label]));
}

/** The codes reception may pick now, in order. No side effects. */
export async function offeredSources(clinicId: number): Promise<string[]> {
    return (await clinicSources(clinicId)).filter((s) => !s.hidden && !s.system).map((s) => s.code);
}

/**
 * Check a source picked for a lead. `current` is the lead's saved source, which it may keep even when hidden or set
 * by another app. Returns the code. Throws ValidationError('source') for one the clinic does not offer.
 */
export async function checkedSource(clinicId: number, code: string, current: string | null = null): Promise<string> {
    if (code === current) return code;
    const s = (await clinicSources(clinicId)).find((x) => x.code === code);
    if (!s || s.hidden || s.system) throw ValidationError.of('source', 'این منبع در فهرست مطب نیست.');
    return code;
}

const addSchema = z.object({ label: z.string().trim().min(2, 'نام منبع را بنویسید.').max(60) });

/**
 * Add a clinic's own source. Throws ValidationError('label') when the list already has that name. Result: its code.
 * Side effects: audit `lead_source.added`.
 */
export async function addSource(user: AuthUser, input: unknown): Promise<string> {
    const v = parse(addSchema, input);
    const clinicId = user.clinic!.clinicId;
    if ((await clinicSources(clinicId)).some((s) => s.label === v.label)) throw ValidationError.of('label', 'این منبع در فهرست هست.');
    const code = `c_${randomBytes(4).toString('hex')}`;
    await db().insertInto('lead_sources').values({ clinic_id: clinicId, code, label: v.label, created_by: user.id }).execute();
    await audit('lead_source.added', { type: 'clinic', id: clinicId }, { code });
    return code;
}

/**
 * Stop offering a source, or offer it again. Throws 404 for a code the clinic does not have, 422 for «سایر».
 * Side effects: audit `lead_source.hidden` / `lead_source.shown`.
 */
export async function setSourceHidden(user: AuthUser, code: string, hidden: boolean): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (code === OTHER_SOURCE) throw ValidationError.of('code', '«سایر» همیشه در فهرست می‌ماند.');
    const source = (await clinicSources(clinicId)).find((s) => s.code === code);
    if (!source) throw new HttpError(404);
    // A base source gets its row only when a clinic first hides it.
    await db()
        .insertInto('lead_sources')
        .values({ clinic_id: clinicId, code, label: source.custom ? source.label : null, hidden: hidden ? 1 : 0, created_by: user.id })
        .onDuplicateKeyUpdate({ hidden: hidden ? 1 : 0 })
        .execute();
    await audit(hidden ? 'lead_source.hidden' : 'lead_source.shown', { type: 'clinic', id: clinicId }, { code });
}
