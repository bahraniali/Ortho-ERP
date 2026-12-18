/**
 * «ظاهر و سربرگ» (decisions/0282): the settings page for the clinic's logo, its doctors' stamps and the print
 * layout with a live preview, and the route that shows the clinic's images inside the app.
 * Only parses and answers; the rules are in domain/clinic/appearance.ts.
 */
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { clinicAppearance, clinicImage, IMAGE_PURPOSES, layoutSchema, MAX_IMAGE_BYTES, printFrame, removeClinicImage, saveClinicImage, savePrintLayout, saveTheme, type ImagePurpose } from '../../domain/clinic/appearance.js';
import { renderLetter, sampleLetter } from '../../domain/letters/render.js';
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { uiThemeMain } from '../../lib/uiTheme.js';
import { parse } from '../../lib/validate.js';
import { back, flash, render } from '../inertia.js';
import { idParam, param } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

const doctorsOf = (clinicId: number) =>
    db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute();

function purposeParam(req: Request): ImagePurpose {
    const p = param(req, 'purpose');
    if (!(IMAGE_PURPOSES as readonly string[]).includes(p)) throw new HttpError(404);
    return p as ImagePurpose;
}

/**
 * GET /settings/appearance: the current logo, stamps and layout, the clinic's doctors, and the app's own main colour
 * (`appPrimary`, Ortho Core's palette, decisions/0385) that «رنگ خود برنامه» stands for.
 */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [appearance, doctors] = await Promise.all([clinicAppearance(clinicId), doctorsOf(clinicId)]);
    await render(req, res, 'Settings/Appearance', { appearance, doctors, maxImageKb: MAX_IMAGE_BYTES / 1024, appPrimary: uiThemeMain(config.uiTheme) });
}

/** PUT /settings/appearance/print: save the print layout. Errors: ValidationError per field. Audited `clinic.print_layout`. */
export async function savePrint(req: Request, res: Response) {
    await savePrintLayout(req.user(), body(req));
    flash(req, { success: 'چیدمان چاپ ذخیره شد.' });
    back(req, res);
}

/** PUT /settings/appearance/theme: the clinic's colours on screen. Errors: ValidationError per field. Audited `clinic.theme`. */
export async function saveColours(req: Request, res: Response) {
    await saveTheme(req.user(), body(req));
    flash(req, { success: 'رنگ‌های مطب ذخیره شد.' });
    back(req, res);
}

/**
 * POST /settings/appearance/preview: the sample letter in the layout sent (saved or not) with the clinic's
 * current logo and the first doctor's stamp, as `{ html }`. Errors: ValidationError per field. No side effects.
 */
export async function preview(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const layout = parse(layoutSchema, body(req));
    const [current, doctors] = await Promise.all([clinicAppearance(clinicId), doctorsOf(clinicId)]);
    const doctor = doctors.find((d) => current.stamps[String(d.id)]) ?? doctors[0] ?? null;
    const frame = await printFrame(clinicId, { letterhead: { layout, logo_id: current.logo_id, stamps: current.stamps }, doctor: doctor?.id });
    res.json({ html: renderLetter(sampleLetter(doctor ? { id: doctor.id, name: doctor.name } : null), frame) });
}

/**
 * POST /settings/appearance/images/:purpose[?staff=<id>]: a new logo, dark logo or doctor's stamp as the raw
 * body; `{ id }`. Errors: 404 an unknown purpose; ValidationError('image'). Audited `clinic.image_saved`.
 */
export async function upload(req: Request, res: Response) {
    const staff = Number(queryStr(req, 'staff')) || null;
    res.json({ id: await saveClinicImage(req.user(), purposeParam(req), staff, req.body) });
}

/** DELETE /settings/appearance/images/:purpose[?staff=<id>]: stop using it. Audited `clinic.image_removed`. */
export async function remove(req: Request, res: Response) {
    await removeClinicImage(req.user(), purposeParam(req), Number(queryStr(req, 'staff')) || null);
    flash(req, { success: 'تصویر برداشته شد.' });
    back(req, res);
}

/**
 * GET /clinic-images/:image: one of the active clinic's images. An image row never changes, so the browser may
 * keep it for good. Errors: 404 another clinic's or an unknown image.
 */
export async function image(req: Request, res: Response) {
    const img = await clinicImage(clinicOf(req), idParam(req, 'image'));
    res.set({ 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(Buffer.from(img.bytes));
}
