/**
 * «باشگاه بیماران» (decisions/0335): the club's settings and rewards in settings, and spending points at the desk.
 * Rules live in domain/club. Never: spend points without the patient's row lock (redeemReward takes it).
 */
import type { Request, Response } from 'express';
import { clubRewards, clubSettings, redeemReward, saveClubReward, saveClubSettings } from '../../domain/club/club.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/club — on or off, points per event, levels and every reward. */
export async function settings(req: Request, res: Response) {
    const s = await clubSettings(clinicOf(req));
    await render(req, res, 'Settings/Club', { settings: { enabled: s.enabled, points: s.points, levels: s.levels }, rewards: await clubRewards(clinicOf(req)) });
}

/** PUT /settings/club — save the settings; switching on starts earning from now. Errors: 422. Audited. */
export async function saveSettings(req: Request, res: Response) {
    await saveClubSettings(req.user(), body(req));
    flash(req, { success: 'تنظیمات باشگاه ذخیره شد.' });
    back(req, res);
}

/** POST /settings/club-rewards — add a reward. Errors: 422. Audited. */
export async function rewardStore(req: Request, res: Response) {
    await saveClubReward(req.user(), null, body(req));
    flash(req, { success: 'جایزه اضافه شد.' });
    back(req, res);
}

/** PUT /settings/club-rewards/:club_reward — change a reward or switch it off. Errors: 404, 422. Audited. */
export async function rewardUpdate(req: Request, res: Response) {
    await saveClubReward(req.user(), idParam(req, 'club_reward'), body(req));
    flash(req, { success: 'جایزه ذخیره شد.' });
    back(req, res);
}

/** POST /patients/:patient/club/redeem — spend the patient's points on a reward. Errors: 404, 422. Audited. */
export async function redeem(req: Request, res: Response) {
    const next = await redeemReward(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: next === 'finance' ? 'امتیاز خرج شد؛ تخفیف پس از تأیید مالی در «تشویق و جریمه» روی حساب بیمار می‌نشیند.' : 'امتیاز خرج شد؛ خدمت را رایگان بدهید.' });
    back(req, res);
}
