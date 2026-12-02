import type { Request, Response } from 'express';
import { saveSessionAdvice } from '../../domain/clinical/visitAdvice.js';
import { deleteAdvice, saveAdvice, setAppLink, setVisitAdvice } from '../../domain/services/treatmentAdvice.js';
import { back, flash } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';

/**
 * A treatment's advice («توصیه‌ها», decisions/0289): edited on the treatment's page and saved at once (its link
 * to the patient app, its texts, each visit's advice after it), and the doctor's list at a session's end.
 */

/** PUT /services/:service/app-link: «به اپ بیمار وصل شود». 404 for another clinic's treatment, 422 on the type. Audited. */
export async function appLink(req: Request, res: Response) {
    await setAppLink(req.user(), idParam(req, 'service'), body(req));
    flash(req, { success: 'اتصال درمان به اپ بیمار ذخیره شد.' });
    back(req, res);
}

/** POST /services/:service/advice: a new advice. 404 for another clinic's treatment, 422 on the text. Audited. */
export async function store(req: Request, res: Response) {
    await saveAdvice(req.user(), idParam(req, 'service'), body(req));
    flash(req, { success: 'توصیه اضافه شد.' });
    back(req, res);
}

/** PUT /services/:service/advice/:advice: change an advice of this treatment. 404, 422 as above. Audited. */
export async function update(req: Request, res: Response) {
    await saveAdvice(req.user(), idParam(req, 'service'), body(req), idParam(req, 'advice'));
    flash(req, { success: 'توصیه ذخیره شد.' });
    back(req, res);
}

/** DELETE /services/:service/advice/:advice: sessions that sent it keep their copy. 404 for another's. Audited. */
export async function destroy(req: Request, res: Response) {
    await deleteAdvice(req.user(), idParam(req, 'service'), idParam(req, 'advice'));
    flash(req, { success: 'توصیه حذف شد.' });
    back(req, res);
}

/** PUT /services/:service/visit-advice: one visit's advice after it (`visit`, `advice_ids`). 404, 422. Audited. */
export async function visitAdvice(req: Request, res: Response) {
    await setVisitAdvice(req.user(), idParam(req, 'service'), body(req));
    flash(req, { success: 'توصیه‌های بعد از این ویزیت ذخیره شد.' });
    back(req, res);
}

/**
 * PUT /sessions/:session/advice: the doctor's list for this session, sent with the signature. 404 for another
 * clinic's session, 422 once signed or on an item. Raises the session's version; audited (count only).
 */
export async function sessionSave(req: Request, res: Response) {
    await saveSessionAdvice(req.user(), idParam(req, 'session'), body(req));
    back(req, res);
}
