/**
 * «بیمه‌ها» in Settings, their coverage per treatment, and a patient's policy (decisions/0117, 0212). Rules
 * live in domain/payments/insurance.ts and coverage.ts; the invoice itself is a generated document (generated.ts).
 */
import type { Request, Response } from 'express';
import { insurerReport } from '../../domain/payments/insurerReport.js';
import { claimList, closeClaim, receiveClaim, submitClaim } from '../../domain/payments/claims.js';
import { clinicCoverage, removeCoverage, saveCoverage } from '../../domain/payments/coverage.js';
import { clinicInsurers, saveInsurer, setInsurance } from '../../domain/payments/insurance.js';
import { kindPicker } from '../../domain/patients/documentKinds.js';
import { categoryTree } from '../../domain/services/categories.js';
import { libraryUse } from '../../domain/services/links.js';
import { db } from '../../db/index.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/**
 * GET /settings/insurers — the clinic's insurers with their contracts and coverage rows, and what a row
 * may be about (the tree's categories and the treatments), the document kinds an insurer may ask for, and for
 * each insurer the treatments and categories with a coverage row of its own («استفاده در», decisions/0211).
 */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await render(req, res, 'Settings/Insurers', {
        insurers: await clinicInsurers(clinicId),
        coverage: await clinicCoverage(clinicId),
        categories: (await categoryTree(clinicId)).map((c) => ({ id: c.id, name: c.path.join(' ← '), depth: c.depth })),
        services: await db().selectFrom('services').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('name').execute(),
        document_kinds: (await kindPicker(clinicId)).flatMap((g) => g.kinds),
        used_in: (await libraryUse(clinicId)).insurers,
    });
}

/** PUT /settings/insurers/:insurer/coverage — set its coverage of every treatment, a category or one treatment. Audited. */
export async function coverageSave(req: Request, res: Response) {
    await saveCoverage(req.user(), idParam(req, 'insurer'), body(req));
    flash(req, { success: 'پوشش بیمه ذخیره شد.' });
    back(req, res);
}

/** DELETE /settings/insurers/:insurer/coverage/:coverage — remove a row; its target takes the next one up. Audited. */
export async function coverageDestroy(req: Request, res: Response) {
    await removeCoverage(req.user(), idParam(req, 'insurer'), idParam(req, 'coverage'));
    flash(req, { success: 'به پوشش پیش‌فرض برگشت.' });
    back(req, res);
}

/** POST /settings/insurers — add one. Audited. */
export async function store(req: Request, res: Response) {
    await saveInsurer(req.user(), body(req));
    flash(req, { success: 'بیمه افزوده شد.' });
    back(req, res);
}

/** PUT /settings/insurers/:insurer — change one (or switch it off). Audited. */
export async function update(req: Request, res: Response) {
    await saveInsurer(req.user(), body(req), idParam(req, 'insurer'));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** GET /insurance-claims?group=open|closed&insurer= — «طلب از بیمه», with «حساب بیمه‌ها» above the list (decisions/0225). */
export async function claims(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const group = req.query.group === 'closed' ? 'closed' : 'open';
    const insurer = Number(req.query.insurer) || undefined;
    await render(req, res, 'Payments/Claims', { claims: await claimList(clinicId, group, insurer), group, insurer: insurer ?? null, insurers: (await clinicInsurers(clinicId)).map((i) => ({ id: i.id, name: i.name })), can_close: req.user().can('payments.adjust'), report: await insurerReport(clinicId) });
}

/** POST /insurance-claims/:insurance_claim/submit — sent to the insurer, with its day and reference. Audited. */
export async function claimSubmit(req: Request, res: Response) {
    await submitClaim(req.user(), idParam(req, 'insurance_claim'), body(req));
    flash(req, { success: 'ارسال به بیمه ثبت شد.' });
    back(req, res);
}

/** POST /insurance-claims/:insurance_claim/receive — money the insurer paid. Audited. */
export async function claimReceive(req: Request, res: Response) {
    await receiveClaim(req.user(), idParam(req, 'insurance_claim'), body(req));
    flash(req, { success: 'دریافتی از بیمه ثبت شد.' });
    back(req, res);
}

/** POST /insurance-claims/:insurance_claim/close — close it; the shortfall goes to the patient's account. Audited. */
export async function claimClose(req: Request, res: Response) {
    const shortfall = await closeClaim(req.user(), idParam(req, 'insurance_claim'));
    flash(req, { success: shortfall ? `طلب بسته شد و ${shortfall.toLocaleString('fa-IR')} ریال کسور به حساب بیمار رفت.` : 'طلب بسته شد.' });
    back(req, res);
}

/** PUT /patients/:patient/insurance — set or clear the patient's policy. Audited. */
export async function patient(req: Request, res: Response) {
    await setInsurance(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'بیمهٔ بیمار ذخیره شد.' });
    back(req, res);
}
