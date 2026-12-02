/**
 * «پیشنهاد درمان» on the patient's record (pricing stage 2, decisions/0132): price a choice live,
 * save it as an offer, approve a discount above the maker's cap, withdraw it. The rules live in
 * domain/services/offers.ts; this layer only parses and answers.
 */
import type { Request, Response } from 'express';
import { approveOffer, createOffer, createOffers, previewOffer, withdrawOffer } from '../../domain/services/offers.js';
import { back, flash } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';

/** POST /patients/:patient/offers/preview — JSON: the options priced, the maker's cap, whether it would wait. No side effects. */
export async function preview(req: Request, res: Response) {
    res.json(await previewOffer(req.user(), idParam(req, 'patient'), body(req)));
}

/** POST /patients/:patient/offers — save the offer, or with `items` several made together (decisions/0190). Audited `offer.created`. */
export async function store(req: Request, res: Response) {
    const b = body(req);
    const made = Array.isArray(b.items) ? await createOffers(req.user(), idParam(req, 'patient'), b) : [await createOffer(req.user(), idParam(req, 'patient'), b)];
    const awaiting = made.some((m) => m.awaiting);
    flash(req, { success: awaiting ? 'پیشنهاد ثبت شد؛ تخفیف آن از سقف شما بیشتر است و منتظر تأیید مدیر می‌ماند.' : 'پیشنهاد درمان ثبت شد.' });
    back(req, res);
}

/** POST /offers/:offer/approve — approve a discount that waits. Audited `offer.approved`. */
export async function approve(req: Request, res: Response) {
    await approveOffer(req.user(), idParam(req, 'offer'));
    flash(req, { success: 'تخفیف تأیید شد.' });
    back(req, res);
}

/** POST /offers/:offer/withdraw — the offer no longer holds. Audited `offer.withdrawn`. */
export async function withdraw(req: Request, res: Response) {
    await withdrawOffer(req.user(), idParam(req, 'offer'));
    flash(req, { success: 'پیشنهاد پس گرفته شد.' });
    back(req, res);
}
