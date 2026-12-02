import type { Request, Response } from 'express';
import { generatedOptions, issueGenerated, previewGenerated } from '../../domain/patients/generated.js';
import { confirmSignature, masked, requestSignature, signersOf, signOnTablet } from '../../domain/patients/signatures.js';
import { policy } from '../../domain/policies/policies.js';
import { back, flash } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/**
 * «ساخت سند» on the patient page (phase 3.9, decisions/0072): the templates and records to choose
 * from, the preview, and the issue. Every rule lives in domain/patients/generated.ts. The routes need
 * `patients.manage` or `stages.work`, as filing a document does (routes.ts).
 */

/**
 * GET /patients/:patient/generated: JSON, the templates this person can issue with the records each
 * accepts, who may sign (masked mobiles, decisions/0076; `mobile` false for someone a code cannot reach, who signs on the
 * tablet, decisions/0332) and the ways the clinic signs (`signature.method`).
 */
export async function options(req: Request, res: Response) {
    const patientId = idParam(req, 'patient');
    const opts = await generatedOptions(req.user(), patientId);
    const all = await signersOf(clinicOf(req), patientId);
    const signers = all.map((s) => ({ key: s.key, label: `${s.name}${s.relation ? ` (${s.relation})` : ''}${s.mobile ? ` · ${masked(s.mobile)}` : ''}`, mobile: !!s.mobile }));
    res.json({ ...opts, signers, minor: all.minor, method: await policy(clinicOf(req), 'signature.method') });
}

/** POST /patients/:patient/generated/preview: JSON `{ html }`, the page as it would be issued; nothing stored. */
export async function preview(req: Request, res: Response) {
    res.json({ html: await previewGenerated(req.user(), idParam(req, 'patient'), body(req)) });
}

/** POST /patients/:patient/generated: issue it into the patient's documents, locked. Audited `document.generated`. */
export async function store(req: Request, res: Response) {
    await issueGenerated(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'سند ساخته و در مدارک بیمار ثبت شد؛ از این پس تغییر نمی‌کند.' });
    back(req, res);
}

/** POST /patients/:patient/signatures: JSON `{ id, sent_to }`, the code sent for a contract, consent or addendum (decisions/0076). Audited. */
export async function signatureRequest(req: Request, res: Response) {
    res.json(await requestSignature(req.user(), idParam(req, 'patient'), body(req)));
}

/** POST /signatures/:signature/confirm: the patient's code; the signed document is issued, locked. Audited `document.signed`. */
export async function signatureConfirm(req: Request, res: Response) {
    await confirmSignature(req.user(), idParam(req, 'signature'), body(req));
    flash(req, { success: 'سند امضا شد و در مدارک بیمار و اپلیکیشن او ثبت شد.' });
    back(req, res);
}

/** POST /patients/:patient/signatures/tablet: the page signed on the clinic's tablet (decisions/0332), issued locked. Audited `document.signed`. */
export async function signatureTablet(req: Request, res: Response) {
    await signOnTablet(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'سند امضا شد و در مدارک بیمار و اپلیکیشن او ثبت شد.' });
    back(req, res);
}
