/**
 * The attendance file a ZKTeco device writes to a USB drive (decisions/0336), for a device the bridge cannot reach:
 * `<n>_attlog.dat`, one punch per line: the user number, the date and time on the device's clock, then status columns
 * this app does not need, separated by tabs or spaces.
 * Rules it guarantees: times are the clinic's wall clock (the device keeps local time); a line that is not a punch is
 * counted and skipped, never guessed.
 * The bridge sends the same two fields read over the network, through `readBridgePunches`.
 * Never: read anything but the user number and the time (the file has no fingerprints, and none are wanted).
 */
import { ValidationError } from '../../lib/errors.js';
import { latinDigits } from '../../lib/text.js';
import { zonedInstant } from '../../lib/time.js';
import type { DevicePunch } from './punches.js';

const LINE = /^\s*(\w{1,24})\s+(\d{4}-\d{1,2}-\d{1,2}[ T]+\d{1,2}:\d{2}(?::\d{2})?)/;
const TIME = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/**
 * A device's wall-clock time (`2026-11-13 08:01:23`) as an instant in the clinic's time zone; null when it is not one.
 * ZKTeco devices keep local time with no zone, so the clinic's zone is the only right reading.
 */
export function deviceTime(text: string): Date | null {
    const m = TIME.exec(latinDigits(text.trim()));
    if (!m) return null;
    const [, y, mo, d, h, mi, sec] = m;
    if (Number(h) > 23 || Number(mi) > 59 || Number(sec ?? 0) > 59) return null;
    const day = `${y}-${mo!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
    const at = new Date(zonedInstant(day, Number(h) * 60 + Number(mi)).getTime() + Number(sec ?? 0) * 1000);
    return Number.isNaN(at.getTime()) ? null : at;
}

/** The punches of an attlog file and how many lines were not punches. Errors: 422 a file with no punch at all. */
export function readAttLog(bytes: Buffer): { punches: DevicePunch[]; skipped: number } {
    const text = latinDigits(new TextDecoder('utf-8').decode(bytes));
    const punches: DevicePunch[] = [];
    let skipped = 0;
    for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const m = LINE.exec(line);
        if (!m) {
            skipped++;
            continue;
        }
        const at = deviceTime(m[2]!);
        if (at) punches.push({ user: m[1]!, at });
        else skipped++;
    }
    if (!punches.length) throw ValidationError.of('file', 'در این فایل ورود و خروجی پیدا نشد؛ فایل attlog.dat دستگاه را بفرستید.');
    return { punches, skipped };
}

/**
 * The punches the bridge read from the device: `{ punches: [{ user, time: 'YYYY-MM-DD HH:MM:SS' }] }`. Errors: 422 a
 * body that is not that shape. A punch with a time that is not one is dropped and counted.
 */
export function readBridgePunches(body: unknown): { punches: DevicePunch[]; skipped: number } {
    const list = (body as { punches?: unknown } | null)?.punches;
    if (!Array.isArray(list)) throw ValidationError.of('punches', 'punches must be a list.');
    const punches: DevicePunch[] = [];
    let skipped = 0;
    for (const p of list as Array<{ user?: unknown; time?: unknown }>) {
        const at = typeof p?.time === 'string' ? deviceTime(p.time) : null;
        const user = typeof p?.user === 'string' || typeof p?.user === 'number' ? String(p.user) : '';
        if (at && user) punches.push({ user, at });
        else skipped++;
    }
    return { punches, skipped };
}
