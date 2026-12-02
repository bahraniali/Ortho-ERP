/**
 * The clinic's connection to «تلفنچی» (decisions/0139): its web-service token, the service its calls
 * go through, and each staff member's extension.
 *
 * Rules: the token is checked with Telefonchy before it is kept, kept sealed (APP_KEY) and never sent
 * to a browser; a clinic has at most one connection; every change is audited without the token.
 * Never: read or change another clinic's connection or staff.
 */
import { randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { db, type Conn } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { phoneServices, TelephonyError, type PhoneService } from './telefonchy.js';

/** What a call needs: the opened token, the service, and the secret of the webhook addresses. */
export interface Telephony { token: string; serviceId: string | null; hookSecret: string }

/** The clinic's connection, token opened; null when none. */
export async function telephonyOf(clinicId: number, conn: Conn = db()): Promise<Telephony | null> {
    const r = await conn.selectFrom('telephony_settings').select(['token', 'service_id', 'hook_secret']).where('clinic_id', '=', clinicId).executeTakeFirst();
    const token = r ? open(r.token) : null;
    return r && token ? { token, serviceId: r.service_id, hookSecret: r.hook_secret } : null;
}

/** Whether this person can place calls: the clinic is connected and they have an extension. */
export async function canPlaceCalls(clinicId: number, staffId: number | null | undefined): Promise<boolean> {
    if (!staffId) return false;
    const r = await db()
        .selectFrom('staff as s')
        .innerJoin('telephony_settings as t', 't.clinic_id', 's.clinic_id')
        .select('s.id')
        .where('s.id', '=', staffId)
        .where('s.clinic_id', '=', clinicId)
        .where('s.phone_exten', 'is not', null)
        .where('t.service_id', 'is not', null)
        .executeTakeFirst();
    return !!r;
}

/** The settings page: connected or not, the services (live from Telefonchy) and the staff with their extensions. */
export async function telephonyView(clinicId: number) {
    const t = await telephonyOf(clinicId);
    let services: PhoneService[] = [];
    let error: string | null = null;
    if (t) {
        try {
            services = await phoneServices(t.token);
        } catch (e) {
            error = e instanceof TelephonyError ? e.message : 'تلفنچی در دسترس نیست.';
        }
    }
    const staff = await db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['s.id', 'u.name', 's.role', 's.phone_exten'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_active', '=', 1)
        .orderBy('u.name')
        .execute();
    // The address Telefonchy posts each finished call to (decisions/0140); shown only to settings.manage.
    const hook_url = t ? `${config.appUrl}/hooks/telefonchy/${t.hookSecret}` : null;
    return { connected: !!t, service_id: t?.serviceId ?? null, services, error, staff, hook_url };
}

const saveSchema = z.object({ token: z.string().trim().max(500).nullish(), service_id: z.string().trim().max(40).nullish() });

/**
 * Connect or change the connection. A new token is checked against Telefonchy first; with one
 * service it is chosen by itself. Errors: 422 on `token` (refused, unreachable, or none yet) or
 * `service_id` (not one of the token's services). Side effect: audit `telephony.saved`.
 */
export async function saveTelephony(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(saveSchema, input);
    const current = await telephonyOf(clinicId);
    const token = v.token || current?.token;
    if (!token) throw ValidationError.of('token', 'رمز اتصال تلفنچی را وارد کنید.');
    let services: PhoneService[];
    try {
        services = await phoneServices(token);
    } catch (e) {
        throw ValidationError.of('token', e instanceof TelephonyError ? e.message : 'تلفنچی در دسترس نیست.');
    }
    const serviceId = v.service_id || (services.length === 1 ? services[0].id : current?.serviceId ?? null);
    if (serviceId && !services.some((s) => s.id === serviceId)) throw ValidationError.of('service_id', 'این سرویس در حساب تلفنچی شما نیست.');
    const values = { token: seal(token)!, service_id: serviceId, updated_by: user.id };
    if (current) await db().updateTable('telephony_settings').set(values).where('clinic_id', '=', clinicId).execute();
    else await db().insertInto('telephony_settings').values({ clinic_id: clinicId, ...values, hook_secret: randomBytes(24).toString('hex') }).execute();
    await audit('telephony.saved', { type: 'clinic', id: clinicId }, { service_id: serviceId, new_token: !!v.token });
}

/** Disconnect: the token and service are removed; past calls stay. Side effect: audit `telephony.removed`. */
export async function removeTelephony(user: AuthUser): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await db().deleteFrom('telephony_settings').where('clinic_id', '=', clinicId).execute();
    await audit('telephony.removed', { type: 'clinic', id: clinicId });
}

/** Give a staff member their extension, or none. Errors: 404 for another clinic's staff, 422 on `exten`. Audit `telephony.exten`. */
export async function setExtension(user: AuthUser, staffId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const { exten } = parse(z.object({ exten: z.string().trim().regex(/^\d{1,10}$/, 'داخلی فقط عدد است.').nullish().or(z.literal('')) }), input);
    const s = await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    await db().updateTable('staff').set({ phone_exten: exten || null }).where('id', '=', staffId).execute();
    await audit('telephony.exten', { type: 'staff', id: staffId }, { exten: exten || null });
}
