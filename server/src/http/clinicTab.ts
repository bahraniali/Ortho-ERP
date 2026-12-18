/**
 * The clinic of a browser tab (identity audit 2026-12-18, decisions/0388). The working clinic lives in the session,
 * which every tab of the browser shares: «تغییر مطب» in one tab silently moved every other tab, and a patient or a
 * payment typed in an older tab landed in the clinic chosen later. Each page now carries the clinic it was drawn for
 * (`auth.clinic.id`), and the client sends it back with every state-changing request in the CLINIC_HEADER header (or
 * the `_clinic` field of a plain form).
 *
 * Guarantees: a write that names another clinic than the session's is refused before any route runs, with a Persian
 * message and a full reload of the tab, so the person sees which clinic they are in. Never: refuse a read, a request
 * that names no clinic (signed APIs and older clients carry none; the session's clinic still scopes them as before),
 * sign-out, or the clinic switch itself (the switch is how a tab moves on).
 */
import type { NextFunction, Request, Response } from 'express';
import { route } from './routeTable.js';
import { expectsJson, flash } from './inertia.js';

/** The header the client sets on every write: the clinic id of the page the tab shows. */
export const CLINIC_HEADER = 'X-Clinic';

/** The message of a refused write; the page reloads in the session's clinic and shows it. */
export const CLINIC_CHANGED_MESSAGE = 'مطب در برگهٔ دیگری عوض شده است؛ این برگه دوباره باز شد و چیزی ذخیره نشد. مطب بالای صفحه را ببینید و دوباره ثبت کنید.';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The routes a stale tab may still call: they do not write into a clinic. */
const ALWAYS_ALLOWED = () => new Set([route('clinic.switch'), route('logout')]);

/** The clinic a request says its page was drawn for, or null when it names none. */
export function clinicOfTab(req: Request): number | null {
    const sent = req.get(CLINIC_HEADER) ?? (req.body as { _clinic?: unknown } | undefined)?._clinic;
    if (sent === undefined || sent === null || sent === '') return null;
    const id = Number(sent);
    return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Middleware after the signed-in user is loaded: refuses a staff member's write from a tab drawn for another clinic.
 * Answer: 409 with X-Inertia-Location (Inertia reloads the page), 409 JSON `{ message, clinic_changed: true }` for a
 * JSON call, else a redirect back; the flash carries CLINIC_CHANGED_MESSAGE. No side effects otherwise.
 */
export function sameClinicAsTab(req: Request, res: Response, next: NextFunction): void {
    const current = req.authUser?.clinic?.clinicId;
    const tab = clinicOfTab(req);
    if (READS.has(req.method) || current === undefined || tab === null || tab === current || ALWAYS_ALLOWED().has(req.path)) return next();
    flash(req, { error: CLINIC_CHANGED_MESSAGE });
    const page = sameOriginPath(req.get('referer')) ?? route('dashboard');
    req.session.save(() => {
        if (req.get('X-Inertia')) return void res.status(409).set('X-Inertia-Location', page).end();
        if (expectsJson(req)) return void res.status(409).json({ message: CLINIC_CHANGED_MESSAGE, clinic_changed: true });
        res.redirect(303, page);
    });
}

/** The path of a same-site referer, never another site's address. */
function sameOriginPath(referer: string | undefined): string | null {
    if (!referer) return null;
    try {
        const u = new URL(referer, 'http://same.invalid');
        const path = u.pathname + u.search;
        return path.startsWith('/') && !path.startsWith('//') ? path : null;
    } catch {
        return null;
    }
}
