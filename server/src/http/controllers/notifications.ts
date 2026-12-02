import type { Request, Response } from 'express';
import { eventOf, PATIENT_CHANNELS } from '../../domain/notifications/events.js';
import { markAllRead, myNotifications, notificationRules, openNotification, saveNotificationRule, sendTest } from '../../domain/notifications/notify.js';
import { ROLES, STAFF_ROLE_KEYS } from '../../domain/identity/roles.js';
import { policy, setPolicy } from '../../domain/policies/policies.js';
import { back, flash, redirect, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/**
 * «اعلان‌ها» (phase 8.1, decisions/0101): each person's own notifications, open to every staff member
 * (the domain reads only the signed-in person's), and the clinic's rules in «تنظیمات ← اعلان‌ها»
 * (`settings.manage`, routes.ts). Every rule lives in domain/notifications.
 */

/** The person's notifications, newest first. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Notifications/Index', { notifications: await myNotifications(req.user()) });
}

/** Mark one read and go where it leads (only a path inside this app; else back to the list). 404 for another's. */
export async function open(req: Request, res: Response) {
    const url = await openNotification(req.user(), idParam(req, 'notification'));
    redirect(req, res, url && url.startsWith('/') && !url.startsWith('//') ? url : '/notifications');
}

/** Mark all of the person's notifications read. */
export async function readAll(req: Request, res: Response) {
    await markAllRead(req.user());
    back(req, res, '/notifications');
}

/** The clinic's rule for every event, with the catalogue's labels, words and defaults. */
export async function rules(req: Request, res: Response) {
    const rules = await notificationRules(clinicOf(req));
    await render(req, res, 'Settings/Notifications', {
        rules: rules.map((r) => {
            const e = eventOf(r.event);
            return { ...r, label: e.label, hint: e.hint, words: e.words, default_template: e.template, patient_event: e.patient, param_spec: e.param ?? null };
        }),
        patientChannels: PATIENT_CHANNELS,
        limits: await policy(clinicOf(req), 'notifications.limits'),
        roles: Object.entries(ROLES).map(([key, r]) => ({ key, label: r.label })),
    });
}

/** Save one event's rule, or reset it to the default. Errors: 422. Audited. */
export async function saveRule(req: Request, res: Response) {
    await saveNotificationRule(req.user(), body(req));
    flash(req, { success: 'تنظیم اعلان ذخیره شد.' });
    back(req, res);
}

/** Save the clinic's quiet hours and daily cap (policy `notifications.limits`, decisions/0103). Errors: 422. */
export async function saveLimits(req: Request, res: Response) {
    await setPolicy(clinicOf(req), 'clinic', 0, 'notifications.limits', body(req), req.user().id);
    flash(req, { success: 'ساعت سکوت و سقف روزانه ذخیره شد.' });
    back(req, res);
}

/** Send the manager a test notification with one event's current wording. */
export async function test(req: Request, res: Response) {
    await sendTest(req.user(), body(req));
    flash(req, { success: 'اعلان آزمایشی در «اعلان‌ها»ی شما است.' });
    back(req, res);
}
