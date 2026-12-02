/**
 * «شناسهٔ تماس‌گیرنده» (phase 11.7, decisions/0122): the clinic's phone system (an Asterisk or
 * Issabel box, or the bridge with a modem) reports each incoming number with a device key; whoever
 * may see patients gets a card on their screen with the patient, guardian or enquiry it belongs to.
 *
 * Rules it guarantees:
 * - only the number is stored, 30 days; whose it is is looked up when shown;
 * - a number matches this clinic's records only: patients by their mobile, patients through a
 *   guardian's mobile, and open enquiries («متقاضیان»);
 * - a card is offered for 10 minutes after the call, so a page opened later does not ring;
 * - Telefonchy's ringing event (decisions/0142) feeds the same cards, with a masked number
 *   («0912****975»): it is matched digit by digit where shown, so a card may offer more than one record.
 * Never: tell the phone system anything about the caller, or show another clinic's records.
 */
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { OPEN_STATUSES } from '../crm/leads.js';
import type { Device } from './devices.js';

const KEEP_DAYS = 30;
const SHOWN_MINUTES = 10;

/** A record a calling number belongs to. */
export interface CallMatch { type: 'patient' | 'guardian' | 'lead'; id: number; name: string; detail: string | null }
/** One call as the desk's card shows it. */
export interface CallCard { id: number; number: string; at: Date; matches: CallMatch[] }

/** A mobile as 09…, else the digits of a landline (with a leading +), or null when too short to be one. */
export function callerNumber(raw: unknown): string | null {
    const mobile = normalizeMobile(raw);
    if (mobile) return mobile;
    if (typeof raw !== 'string') return null;
    const digits = latinDigits(raw).replace(/[^\d+]/g, '');
    return digits.replace(/\D/g, '').length >= 4 ? digits.slice(0, 20) : null;
}

/**
 * Record one incoming call. Throws ValidationError('number') for nothing like a number. Side
 * effects: a row; rows past 30 days are removed.
 */
export async function recordCall(device: Device, input: unknown): Promise<{ id: number }> {
    const { number } = parse(z.object({ number: z.string().max(40) }), input);
    const n = callerNumber(number);
    if (!n) throw ValidationError.of('number', 'شماره معتبر نیست.');
    return heardCall(device.clinicId, n, device.id);
}

/**
 * Keep one ringing call for the desk's cards: from a caller-ID device, or from Telefonchy (no device).
 * `number` is already normalized, or masked with `*`. Side effects: a row; rows past 30 days removed.
 */
export async function heardCall(clinicId: number, number: string, deviceId: number | null): Promise<{ id: number }> {
    const r = await db().insertInto('incoming_calls').values({ clinic_id: clinicId, device_id: deviceId, number: number.slice(0, 20) }).executeTakeFirstOrThrow();
    await db().deleteFrom('incoming_calls').where('clinic_id', '=', clinicId).where('created_at', '<', sql<Date>`NOW() - INTERVAL ${KEEP_DAYS} DAY`).execute();
    return { id: Number(r.insertId) };
}

/**
 * A masked number («912****975») as a LIKE pattern on the records' numbers (`0912____975`), or null
 * when too little is shown to be worth matching (fewer than six digits).
 */
export function maskedPattern(masked: string): string | null {
    let s = latinDigits(masked).replace(/[^\d*]/g, '');
    if (/^9[\d*]{9}$/.test(s)) s = `0${s}`;
    else if (s.startsWith('98') && s.length === 12) s = `0${s.slice(2)}`;
    return s.replace(/\*/g, '').length >= 6 ? s.replace(/\*/g, '_') : null;
}

/** Whether the clinic has a working phone-system device or Telefonchy (decisions/0142), so its pages listen for calls. */
export async function hearsCalls(clinicId: number): Promise<boolean> {
    const [rows, telephony] = await Promise.all([
        db().selectFrom('clinic_devices').select('abilities').where('clinic_id', '=', clinicId).where('revoked_at', 'is', null).execute(),
        db().selectFrom('telephony_settings').select('clinic_id').where('clinic_id', '=', clinicId).executeTakeFirst(),
    ]);
    return !!telephony || rows.some((r) => r.abilities.includes('"calls"'));
}

/** Calls after `afterId` in the last 10 minutes, oldest first, each with whose number it is. No side effects. */
export async function recentCalls(clinicId: number, afterId: number): Promise<CallCard[]> {
    const rows = await db().selectFrom('incoming_calls').select(['id', 'number', 'created_at']).where('clinic_id', '=', clinicId).where('id', '>', afterId).where('created_at', '>=', sql<Date>`NOW() - INTERVAL ${SHOWN_MINUTES} MINUTE`).orderBy('id').limit(10).execute();
    return Promise.all(rows.map(async (r) => ({ id: r.id, number: r.number, at: r.created_at, matches: await whoseNumber(clinicId, r.number) })));
}

/** The clinic's patients, guardians' patients and open enquiries with this number. No side effects. */
export async function whoseNumber(clinicId: number, number: string): Promise<CallMatch[]> {
    const pattern = number.includes('*') ? maskedPattern(number) : null;
    if (number.includes('*') && !pattern) return [];
    const op = pattern ? ('like' as const) : ('=' as const);
    const value = pattern ?? number;
    const [patients, guardians, leads] = await Promise.all([
        db().selectFrom('patients').select(['id', 'first_name', 'last_name']).where('clinic_id', '=', clinicId).where('mobile', op, value).limit(5).execute(),
        db().selectFrom('guardians as g').innerJoin('patients as p', 'p.id', 'g.patient_id').select(['p.id', 'p.first_name', 'p.last_name', 'g.name', 'g.relation']).where('g.clinic_id', '=', clinicId).where('g.mobile', op, value).limit(5).execute(),
        db().selectFrom('leads').select(['id', 'name', 'status']).where('clinic_id', '=', clinicId).where('mobile', op, value).where('status', 'in', OPEN_STATUSES).limit(3).execute(),
    ]);
    return [
        ...patients.map((p): CallMatch => ({ type: 'patient', id: p.id, name: `${p.first_name} ${p.last_name}`, detail: null })),
        ...guardians.map((g): CallMatch => ({ type: 'guardian', id: g.id, name: `${g.first_name} ${g.last_name}`, detail: [g.relation, g.name].filter(Boolean).join(' · ') })),
        ...leads.map((l): CallMatch => ({ type: 'lead', id: l.id, name: l.name, detail: null })),
    ];
}
