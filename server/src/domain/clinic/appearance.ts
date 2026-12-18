/**
 * «ظاهر و سربرگ» (decisions/0282, owner's «موافقم» 2026-11-09): the clinic's logo, its doctors' stamp images,
 * the layout of every page it prints (letters, consent forms, contracts) and its colours on screen (decisions/0284).
 *
 * Rules:
 * - images are PNG, JPEG or WebP, checked by their bytes, at most 512 KB (the browser shrinks a logo before
 *   sending it); an image row never changes and is never deleted, so a page issued with a logo prints with it
 *   later; replacing or removing only moves the clinic's current pointer;
 * - a stamp belongs to an active doctor of this clinic and prints only under that doctor's name;
 * - a layout that was never saved, or one saved by an older version, is read with the defaults filled in, so
 *   a clinic that set nothing prints as before.
 * Never: read or change another clinic's images or layout; serve an image to someone outside its clinic.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { sniff } from '../files/files.js';
import type { AuthUser } from '../identity/users.js';
import { config } from '../../config.js';
import { uiThemeMain } from '../../lib/uiTheme.js';
import { isHex, NO_THEME, themeCss, type ClinicTheme } from '../../../../shared/theme.js';

/** A logo is small on paper; 512 KB keeps every issued page that embeds it light. */
export const MAX_IMAGE_BYTES = 512 * 1024;

/** What an image is for: the logo on light paper and screens, the logo for dark screens, a doctor's stamp. */
export const IMAGE_PURPOSES = ['logo', 'logo_dark', 'stamp'] as const;
export type ImagePurpose = (typeof IMAGE_PURPOSES)[number];

// The forms send an empty box as null (http/app.ts), so free text takes null as empty.
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v ?? '');
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'رنگ را به شکل ‎#0f766e‎ بنویسید.');

/**
 * How a printed page looks. The defaults are the page as it printed before this setting existed: A4, the logo
 * at the start of the header, contact details under the clinic's name, the clinic's teal as accent.
 */
export const layoutSchema = z.object({
    paper: z.enum(['A4', 'A5']).default('A4'),
    margin_mm: z.coerce.number().int().min(8, 'حاشیه دست‌کم ۸ میلی‌متر است.').max(35, 'حاشیه حداکثر ۳۵ میلی‌متر است.').default(15),
    font_size: z.enum(['sm', 'md', 'lg']).default('md'),
    logo_position: z.enum(['right', 'center', 'left', 'none']).default('right'),
    tagline: text(120),
    contact_position: z.enum(['top', 'bottom', 'none']).default('top'),
    accent: hex.default('#0f766e'),
    show_date: z.boolean().default(true),
    show_number: z.boolean().default(true),
    show_arch: z.boolean().default(true),
    show_stamp: z.boolean().default(true),
    footer_text: text(300),
    // Paper with the letterhead already printed on it: the header is left blank at this height (owner's ask 2026-11-09).
    preprinted: z.boolean().default(false),
    header_space_mm: z.coerce.number().int().min(10).max(90).default(40),
});
export type PrintLayout = z.infer<typeof layoutSchema>;

export const DEFAULT_LAYOUT: PrintLayout = layoutSchema.parse({});

/** The layout and images a page was printed with, by id: what an issued document keeps so it prints the same later. */
export interface Letterhead {
    layout: PrintLayout;
    logo_id: number | null;
    stamps: Record<string, number>;
}

/** Everything a printed page needs to draw its frame, images already inline (pages load nothing from elsewhere). */
export interface PrintFrame {
    layout: PrintLayout;
    clinic: { name: string; phone: string | null; address: string | null };
    logo: string | null;
    stamp: string | null;
}

/** The clinic's appearance as the settings page edits it. */
export interface Appearance {
    theme: ClinicTheme;
    layout: PrintLayout;
    logo_id: number | null;
    logo_dark_id: number | null;
    stamps: Record<string, number>;
}

/** A stored layout read leniently: unknown keys dropped, missing or broken ones back to their defaults. */
export function readLayout(stored: unknown): PrintLayout {
    const raw = readJson<Record<string, unknown>>(stored, {});
    const out: Record<string, unknown> = { ...DEFAULT_LAYOUT };
    for (const key of Object.keys(DEFAULT_LAYOUT) as Array<keyof PrintLayout>) {
        const one = layoutSchema.shape[key].safeParse(raw[key]);
        if (one.success && raw[key] !== undefined) out[key] = one.data;
    }
    return out as PrintLayout;
}

/** The clinic's current logo, stamps and layout; defaults when nothing was saved. No side effects. */
export async function clinicAppearance(clinicId: number): Promise<Appearance> {
    const row = await db().selectFrom('clinic_appearance').selectAll().where('clinic_id', '=', clinicId).executeTakeFirst();
    return { theme: readTheme(row?.theme), layout: readLayout(row?.print_layout), logo_id: row?.logo_id ?? null, logo_dark_id: row?.logo_dark_id ?? null, stamps: readJson<Record<string, number>>(row?.stamps, {}) };
}

/** What the app's own screens take from the clinic: its logos by image id, and the CSS of its colours (decisions/0284). */
export interface Brand {
    logo: number | null;
    logo_dark: number | null;
    css: string;
}

/**
 * The clinic's brand for its screens. One indexed read. No side effects. The clinic's colours are drawn over Ortho
 * Core's palette (`UI_THEME`, decisions/0385): the palette is only the default under them.
 */
export async function clinicBrand(clinicId: number): Promise<Brand> {
    const row = await db().selectFrom('clinic_appearance').select(['logo_id', 'logo_dark_id', 'theme']).where('clinic_id', '=', clinicId).executeTakeFirst();
    return { logo: row?.logo_id ?? null, logo_dark: row?.logo_dark_id ?? null, css: themeCss(readTheme(row?.theme), uiThemeMain(config.uiTheme)) };
}

const colour = z
    .string()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || isHex(v), 'رنگ را به شکل ‎#0f766e‎ بنویسید.');

/** The clinic's colours: each `#rrggbb` or empty for the app's own. */
export const themeSchema = z.object({ primary: colour, sidebar: colour, primary_dark: colour, sidebar_dark: colour });

/** A stored theme read leniently: anything but `#rrggbb` is the app's own colour. */
export function readTheme(stored: unknown): ClinicTheme {
    const raw = readJson<Record<string, unknown>>(stored, {});
    return Object.fromEntries((Object.keys(NO_THEME) as Array<keyof ClinicTheme>).map((k) => [k, isHex(raw[k]) ? raw[k].toLowerCase() : null])) as unknown as ClinicTheme;
}

/**
 * Save the clinic's colours on screen. Input: `primary`, `sidebar`, `primary_dark`, `sidebar_dark`, each `#rrggbb` or
 * empty. Throws ValidationError naming the field. Side effects: audit `clinic.theme`.
 */
export async function saveTheme(user: AuthUser, input: unknown): Promise<ClinicTheme> {
    const theme = parse(themeSchema, input);
    await writeAppearance(user, { theme: toJson(theme) });
    await audit('clinic.theme', { type: 'clinic', id: user.clinic!.clinicId }, theme);
    return theme;
}

/** What a page printed now would use, to keep in an issued document. No side effects. */
export async function currentLetterhead(clinicId: number): Promise<Letterhead> {
    const a = await clinicAppearance(clinicId);
    return { layout: a.layout, logo_id: a.logo_id, stamps: a.stamps };
}

async function writeAppearance(user: AuthUser, change: Partial<{ theme: string; print_layout: string; logo_id: number | null; logo_dark_id: number | null; stamps: string }>): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await db()
        .insertInto('clinic_appearance')
        .values({ clinic_id: clinicId, updated_by: user.id, ...change })
        .onDuplicateKeyUpdate({ updated_by: user.id, ...change })
        .execute();
}

/**
 * Save the print layout. Input: the layout's fields (missing ones take their defaults). Result: the layout
 * saved. Throws ValidationError naming the field. Side effects: audit `clinic.print_layout`.
 */
export async function savePrintLayout(user: AuthUser, input: unknown): Promise<PrintLayout> {
    const layout = parse(layoutSchema, input);
    await writeAppearance(user, { print_layout: toJson(layout) });
    await audit('clinic.print_layout', { type: 'clinic', id: user.clinic!.clinicId });
    return layout;
}

async function assertDoctor(clinicId: number, staffId: number | null): Promise<number> {
    const doctor = staffId ? await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('is_active', '=', 1).executeTakeFirst() : undefined;
    if (!doctor) throw ValidationError.of('image', 'پزشک پیدا نشد.');
    return doctor.id;
}

/**
 * Store a new logo, dark logo or doctor's stamp and make it the current one. Input: the raw bytes; `staffId`
 * for a stamp (an active doctor of this clinic). Result: the image id. Throws ValidationError('image') for an
 * empty, too large or non-image file, or an unknown doctor. Side effects: an image row; the clinic's pointer
 * moved; audit `clinic.image_saved`.
 */
export async function saveClinicImage(user: AuthUser, purpose: ImagePurpose, staffId: number | null, body: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const doctor = purpose === 'stamp' ? await assertDoctor(clinicId, staffId) : null;
    const bytes = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
    if (!bytes.length) throw ValidationError.of('image', 'تصویری فرستاده نشد.');
    if (bytes.length > MAX_IMAGE_BYTES) throw ValidationError.of('image', 'تصویر حداکثر ۵۱۲ کیلوبایت است.');
    const type = sniff(bytes);
    if (!type || !type.mime.startsWith('image/')) throw ValidationError.of('image', 'فقط تصویر PNG، JPG یا WebP پذیرفته می‌شود.');
    const r = await db().insertInto('clinic_images').values({ clinic_id: clinicId, purpose, staff_id: doctor, mime: type.mime, bytes, created_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await pointTo(user, purpose, doctor, id);
    await audit('clinic.image_saved', { type: 'clinic', id: clinicId }, { purpose, image: id, ...(doctor ? { staff: doctor } : {}) });
    return id;
}

/**
 * Stop using the current logo, dark logo or a doctor's stamp. The image itself stays for the pages printed
 * with it. Throws ValidationError('image') for an unknown doctor. Side effects: audit `clinic.image_removed`.
 */
export async function removeClinicImage(user: AuthUser, purpose: ImagePurpose, staffId: number | null): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const doctor = purpose === 'stamp' ? await assertDoctor(clinicId, staffId) : null;
    await pointTo(user, purpose, doctor, null);
    await audit('clinic.image_removed', { type: 'clinic', id: clinicId }, { purpose, ...(doctor ? { staff: doctor } : {}) });
}

async function pointTo(user: AuthUser, purpose: ImagePurpose, doctor: number | null, id: number | null): Promise<void> {
    if (purpose === 'logo') return writeAppearance(user, { logo_id: id });
    if (purpose === 'logo_dark') return writeAppearance(user, { logo_dark_id: id });
    const stamps = (await clinicAppearance(user.clinic!.clinicId)).stamps;
    if (id) stamps[String(doctor)] = id;
    else delete stamps[String(doctor)];
    await writeAppearance(user, { stamps: toJson(stamps) });
}

/** One of the clinic's images, for the app to show. Throws 404 for another clinic's or an unknown image. No side effects. */
export async function clinicImage(clinicId: number, id: number): Promise<{ mime: string; bytes: Buffer }> {
    const row = await db().selectFrom('clinic_images').select(['mime', 'bytes']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    return row;
}

async function inlineImage(clinicId: number, id: number | null | undefined): Promise<string | null> {
    if (!id) return null;
    const row = await db().selectFrom('clinic_images').select(['mime', 'bytes']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    return row ? `data:${row.mime};base64,${Buffer.from(row.bytes).toString('base64')}` : null;
}

/**
 * The frame of a printed page: the layout and images of `letterhead` (the clinic's current ones when absent),
 * the clinic's contact details (`clinic`, as an issued document kept them, else the current ones), and the
 * stamp of `doctor` when the layout prints stamps. No side effects.
 */
export async function printFrame(clinicId: number, opts: { letterhead?: Letterhead | null; doctor?: number | null; clinic?: PrintFrame['clinic'] } = {}): Promise<PrintFrame> {
    const lh = opts.letterhead ?? (await currentLetterhead(clinicId));
    const layout = readLayout(lh.layout);
    const clinic = opts.clinic ?? (await db().selectFrom('clinics').select(['name', 'phone', 'address']).where('id', '=', clinicId).executeTakeFirstOrThrow());
    const stampId = layout.show_stamp && opts.doctor ? lh.stamps[String(opts.doctor)] : null;
    const [logo, stamp] = await Promise.all([layout.logo_position === 'none' ? null : inlineImage(clinicId, lh.logo_id), inlineImage(clinicId, stampId)]);
    return { layout, clinic, logo, stamp };
}
