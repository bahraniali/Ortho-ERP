/**
 * «حضور و غیاب» settings (decisions/0336): on or off, where clock-ins come from (a ZKTeco device, Finto or the app),
 * the clinic's internet addresses the app accepts a clock-in from, how late an arrival may be before it is late, and
 * the clinic's Finto web-service token.
 * Rules it guarantees: off until the clinic switches it on; an app clock-in is taken only from a listed address; the
 * Finto token is sealed and never sent back to a browser or written to the audit.
 * Never: read or change another clinic's settings.
 */
import { isIP } from 'node:net';
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { open, seal } from '../../lib/crypto.js';
import { ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { ATTENDANCE_SOURCES, type AttendanceSource } from '../../../../shared/attendance.js';

/** The clinic's attendance settings; the Finto token itself never leaves the server (`finto.has_token`). */
export interface AttendanceSettings { enabled: boolean; source: AttendanceSource; networks: string[]; grace_min: number; started_on: string | null; finto: { has_token: boolean; synced_at: Date | null; error: string | null } }

/** How late is not yet late, when the clinic never set it (a common office tolerance). */
const DEFAULT_GRACE_MIN = 10;

/** The clinic's settings; off with the device as source when it never saved any. */
export async function attendanceSettings(clinicId: number): Promise<AttendanceSettings> {
    const row = await db().selectFrom('attendance_settings').selectAll().where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) return { enabled: false, source: 'device', networks: [], grace_min: DEFAULT_GRACE_MIN, started_on: null, finto: { has_token: false, synced_at: null, error: null } };
    return { enabled: row.enabled === 1, source: row.source as AttendanceSource, networks: readJson<string[]>(row.networks, []), grace_min: row.grace_min, started_on: row.started_on, finto: { has_token: !!row.finto_token, synced_at: row.finto_synced_at, error: row.finto_error } };
}

/** Whether the clinic switched attendance on: one primary-key read, for the menu on every page. */
export async function attendanceOn(clinicId: number): Promise<boolean> {
    const row = await db().selectFrom('attendance_settings').select('enabled').where('clinic_id', '=', clinicId).executeTakeFirst();
    return row?.enabled === 1;
}

/** The clinic's Finto token, opened; null when it has none. */
export async function fintoToken(clinicId: number): Promise<string | null> {
    const row = await db().selectFrom('attendance_settings').select('finto_token').where('clinic_id', '=', clinicId).executeTakeFirst();
    return open(row?.finto_token ?? null);
}

/** An address or an IPv4 range (`a.b.c.d/n`). */
const isNetwork = (v: string) => {
    const [ip, bits] = v.split('/');
    if (bits === undefined) return isIP(ip!) !== 0;
    return isIP(ip!) === 4 && /^\d{1,2}$/.test(bits) && Number(bits) <= 32;
};

const schema = z
    .object({
        enabled: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
        source: z.enum(Object.keys(ATTENDANCE_SOURCES) as [AttendanceSource, ...AttendanceSource[]]),
        networks: z.preprocess((v) => (v === null || v === undefined || v === '' ? [] : v), z.array(z.string().trim()).max(20)).transform((ns) => [...new Set(ns.filter(Boolean))]),
        // Blank keeps the token saved before; it is never sent back to the browser.
        finto_token: z.preprocess((v) => (typeof v === 'string' ? v.trim() : ''), z.string().max(2000)),
        grace_min: z.coerce.number({ invalid_type_error: 'عدد بنویسید.' }).int().min(0, 'منفی نمی‌شود.').max(120, 'حداکثر ۱۲۰ دقیقه.'),
    })
    .refine((s) => s.networks.every(isNetwork), { path: ['networks'], message: 'نشانی اینترنت را درست بنویسید، مثل 5.160.12.34 یا 5.160.12.0/24.' })
    // Without an address the app would refuse every clock-in, so «on» with the app needs one.
    .refine((s) => !(s.enabled && s.source === 'app' && !s.networks.length), { path: ['networks'], message: 'نشانی اینترنت مطب را بنویسید؛ «نشانی فعلی من» را بزنید اگر الان در مطب هستید.' });

/** Save the settings. Errors: 422. Side effect: audit `attendance.settings` (never the token). */
export async function saveAttendanceSettings(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(schema, input);
    const before = await attendanceSettings(clinicId);
    if (v.enabled && v.source === 'finto' && !v.finto_token && !before.finto.has_token) throw ValidationError.of('finto_token', 'کلید وب‌سرویس فینتو را بنویسید.');
    const token = v.finto_token ? { finto_token: seal(v.finto_token), finto_error: null } : {};
    // The first switch-on starts the record: days before it without punches are not absences.
    const start = v.enabled && !before.started_on ? { started_on: localDate() } : {};
    const values = { ...start, enabled: v.enabled ? 1 : 0, source: v.source, networks: toJson(v.networks), grace_min: v.grace_min, ...token, updated_by: user.id, updated_at: new Date() };
    await db().insertInto('attendance_settings').values({ clinic_id: clinicId, ...values }).onDuplicateKeyUpdate(values).execute();
    await audit('attendance.settings', { type: 'clinic', id: clinicId }, { enabled: v.enabled, source: v.source, networks: v.networks.length, grace_min: v.grace_min, finto_token_changed: !!v.finto_token });
}

/** An address as the server sees it, without the IPv4-in-IPv6 prefix. */
export const plainIp = (ip: string) => ip.replace(/^::ffff:/, '');

const ipv4ToInt = (ip: string) => ip.split('.').reduce((n, p) => (n << 8) + Number(p), 0) >>> 0;

/** Whether `ip` is one of the networks: the same address, or inside an IPv4 range. */
export function networkAllows(networks: string[], ip: string): boolean {
    const plain = plainIp(ip);
    return networks.some((n) => {
        const [base, bits] = n.split('/');
        if (bits === undefined) return plainIp(base!) === plain;
        if (isIP(plain) !== 4) return false;
        const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
        return (ipv4ToInt(plain) & mask) === (ipv4ToInt(base!) & mask);
    });
}
