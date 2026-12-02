/**
 * «دستگاه‌های مطب» (phase 11.1, decisions/0116): programs on the clinic's own computers (the
 * clinic's bridge, or its phone system) that reach this server with a key, to drive a card reader
 * (11.1), send a scanner's folder to «مدارک بی‌پرونده» (11.5) or report who is calling (11.7).
 *
 * Rules it guarantees:
 * - a key is shown once, when made; only its SHA-256 is kept, so a leaked database opens no device;
 * - a device does only what it was made for (`abilities`) and only for its own clinic;
 * - a revoked key stops working at once and is never given back.
 * Never: let a device read a patient's record, or the server call out to the clinic's network.
 */
import { createHash, randomBytes } from 'node:crypto';
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

export const DEVICE_ABILITIES = { pos: 'کارت‌خوان', folder: 'همگام‌سازی پوشه', calls: 'شناسهٔ تماس‌گیرنده', attendance: 'دستگاه حضور و غیاب' } as const;
export type DeviceAbility = keyof typeof DEVICE_ABILITIES;

/** A device as the bridge API sees it. */
export interface Device { id: number; clinicId: number; name: string; abilities: DeviceAbility[] }

const hash = (key: string) => createHash('sha256').update(key).digest('hex');
const abilitiesOf = (json: string): DeviceAbility[] => {
    try {
        const v = JSON.parse(json) as unknown;
        return Array.isArray(v) ? v.filter((a): a is DeviceAbility => typeof a === 'string' && a in DEVICE_ABILITIES) : [];
    } catch {
        return [];
    }
};

const deviceSchema = z.object({
    name: z.string().trim().min(2, 'نام دستگاه را بنویسید.').max(80),
    abilities: z.array(z.enum(Object.keys(DEVICE_ABILITIES) as [DeviceAbility, ...DeviceAbility[]])).min(1, 'دست‌کم یک کار را انتخاب کنید.'),
});

/**
 * Make a device and its key. Result: the id and the key, shown to the manager once. Throws
 * ValidationError (`name`, `abilities`). Audited `device.created` (never the key).
 */
export async function createDevice(user: AuthUser, input: unknown): Promise<{ id: number; key: string }> {
    const v = parse(deviceSchema, input);
    const key = `ocd_${randomBytes(32).toString('base64url')}`;
    const r = await db().insertInto('clinic_devices').values({ clinic_id: user.clinic!.clinicId, name: v.name, abilities: JSON.stringify([...new Set(v.abilities)]), key_hash: hash(key), created_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('device.created', { type: 'device', id }, { name: v.name, abilities: v.abilities });
    return { id, key };
}

/** The clinic's devices, newest first, revoked ones included so the list tells the story. */
export async function clinicDevices(clinicId: number) {
    const rows = await db().selectFrom('clinic_devices').select(['id', 'name', 'abilities', 'created_at', 'last_seen_at', 'revoked_at']).where('clinic_id', '=', clinicId).orderBy('id', 'desc').execute();
    return rows.map((r) => ({ ...r, abilities: abilitiesOf(r.abilities) }));
}

/** The clinic's working devices that can do `ability`, for a picker. */
export async function devicesWith(clinicId: number, ability: DeviceAbility) {
    return (await clinicDevices(clinicId)).filter((d) => !d.revoked_at && d.abilities.includes(ability)).map((d) => ({ id: d.id, name: d.name, last_seen_at: d.last_seen_at }));
}

/** Revoke a device's key. Throws 404 for another clinic's. Audited `device.revoked`. */
export async function revokeDevice(user: AuthUser, deviceId: number): Promise<void> {
    const r = await db().updateTable('clinic_devices').set({ revoked_at: new Date() }).where('id', '=', deviceId).where('clinic_id', '=', user.clinic!.clinicId).where('revoked_at', 'is', null).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw new HttpError(404);
    await audit('device.revoked', { type: 'device', id: deviceId }, {});
}

/**
 * The device a bridge's key names, or 401; 403 when it may not do `ability`. Side effect:
 * `last_seen_at`, so the manager sees which bridge is running.
 */
export async function deviceForKey(key: string | undefined, ability?: DeviceAbility): Promise<Device> {
    if (!key || !key.startsWith('ocd_')) throw new HttpError(401);
    const d = await db().selectFrom('clinic_devices as d').innerJoin('clinics as c', 'c.id', 'd.clinic_id').select(['d.id', 'd.clinic_id', 'd.name', 'd.abilities']).where('d.key_hash', '=', hash(key)).where('d.revoked_at', 'is', null).where('c.is_active', '=', 1).executeTakeFirst();
    if (!d) throw new HttpError(401);
    const abilities = abilitiesOf(d.abilities);
    if (ability && !abilities.includes(ability)) throw new HttpError(403);
    await db().updateTable('clinic_devices').set({ last_seen_at: new Date() }).where('id', '=', d.id).execute();
    return { id: d.id, clinicId: d.clinic_id, name: d.name, abilities };
}
