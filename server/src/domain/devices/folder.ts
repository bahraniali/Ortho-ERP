/**
 * «همگام‌سازی پوشه» (phase 11.5, decisions/0120): the clinic bridge watches a folder a scanner or an
 * X-ray machine writes into and sends each new file here, into «مدارک بی‌پرونده».
 *
 * Rules it guarantees:
 * - a file goes to the inbox; a person files it (decisions/0069), or it is filed at once in the record of the patient a
 *   person started a sensor capture for on this device (capture.ts, decisions/0338);
 * - the checks are the inbox's (type by bytes, size, a file already waiting is refused as such);
 * - a TIFF (what many sensors save) arrives as a PNG of the same pixels;
 * - one batch per device per Tehran day, ordered by arrival, so a cover sheet scanned before a
 *   patient's pages still suggests that patient for them.
 * Never: tell the device anything about the patient or the record.
 */
import { ValidationError } from '../../lib/errors.js';
import { localDate, localMinutes } from '../../lib/time.js';
import { addFiles } from '../patients/inbox.js';
import { fileCaptured } from './capture.js';
import type { Device } from './devices.js';

/** What the bridge is told: added, or refused with the reason (it moves the file aside either way). */
export type FolderAnswer = { status: 'added'; id: number; filed?: boolean } | { status: 'refused'; reason: string };

/**
 * Receive one file from the device's folder. `name` is the file's name in that folder (for the
 * person and the kind guess). Throws ValidationError('file') for an empty body. Side effects as
 * inbox.addFiles (sealed file, guessed kind, OCR queued, audit `inbox.added` with the device), and as
 * capture.fileCaptured when a capture is open on the device (the document, audit `document.filed`).
 */
export async function receiveFolderFile(device: Device, bytes: unknown, name: string): Promise<FolderAnswer> {
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw ValidationError.of('file', 'فایلی نرسید.');
    const file = await fromTiff({ name: cleanName(name), bytes });
    const now = new Date();
    const batch = `f${device.id.toString(36)}d${localDate(now).replaceAll('-', '')}`;
    // Minutes of the day keep the arrival order inside the day's batch; ties fall back to the row id.
    const at = { batch, position: localMinutes(now), name: null };
    const r = await addFiles({ clinicId: device.clinicId, deviceId: device.id, source: 'folder' }, [file], at);
    if (!r.added.length) return { status: 'refused', reason: r.skipped[0]?.reason ?? 'پذیرفته نشد.' };
    const filed = await fileCaptured(device.clinicId, device.id, r.added[0]!, now);
    return { status: 'added', id: r.added[0]!, ...(filed ? { filed: true } : {}) };
}

/** The file's own name without any folder part, at most 200 characters. */
const cleanName = (name: string) => (name.split(/[\\/]/).pop() || 'file').slice(0, 200);

const isTiff = (b: Buffer) => b.length > 4 && (b.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) || b.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a])));

/**
 * A TIFF as a PNG with the same pixels (16-bit grey kept): many sensors' software saves TIFF, which browsers cannot show
 * and the record does not take (decisions/0338). Anything else, or a TIFF that cannot be read, passes unchanged (the
 * inbox's checks then refuse it with their reason).
 */
async function fromTiff(f: { name: string; bytes: Buffer }): Promise<{ name: string; bytes: Buffer }> {
    if (!isTiff(f.bytes)) return f;
    try {
        const sharp = (await import('sharp')).default;
        return { name: f.name.replace(/\.tiff?$/i, '') + '.png', bytes: await sharp(f.bytes).png().toBuffer() };
    } catch {
        return f;
    }
}
