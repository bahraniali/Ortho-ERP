/**
 * «اتصال اپلیکیشن»: reception pairs a patient's phone with their app account without an SMS
 * (decisions/0036). The lab makes a single-use eight-digit code, valid ten minutes
 * (`POST /api/clinic/v1/patients/:account/pair-code`, its docs/clinic-api.md); the patient types it
 * in the app or scans a QR code of the lab's link (`https://my.ortho.ir/p/<code>`).
 *
 * Rules it guarantees:
 * - only a patient of the user's clinic who is already linked to a lab account gets a code (the
 *   lab checks the account belongs to this clinic again);
 * - the QR code carries only the lab's http(s) link, never anything else the answer might hold;
 * - every code made is audited `app.pair_code_made` with the patient and account, never the code.
 *
 * Never: store or log the code (it signs a phone in to the patient's data for ten minutes).
 */
import qrcode from 'qrcode-generator';
import { HttpError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { lab } from '../lab/client.js';
import { labActorFor } from './actor.js';
import { clinicPatient, labFailure } from './patients.js';

/** What the lab answers, read strictly: a code it shows as is, when it ends, and the link the QR holds. */
const labAnswer = z.object({
    code: z.string().regex(/^\d{8}$/),
    expires_at: z.string().datetime({ offset: true }),
    link: z.string().url().refine((u) => /^https?:\/\//.test(u), 'not a web link'),
});

/** A pairing code for the patient page: the code, its end, the link and the link as a QR image. */
export interface PairCode {
    code: string;
    expires_at: string;
    link: string;
    /** An SVG data URL of the QR code of `link`. */
    qr: string;
}

/**
 * Asks the lab for a new pairing code for the patient's app account (an older one stops working).
 * Throws HttpError 404 when the patient is not linked to the app, and what labFailure throws when
 * the lab refuses or is unreachable. Side effect: audit `app.pair_code_made`.
 */
export async function makePairCode(user: AuthUser, patientId: number): Promise<PairCode> {
    const p = await clinicPatient(user, patientId);
    if (!p.app_account_id) throw new HttpError(404, 'این بیمار به اپلیکیشن متصل نیست.');
    let answer: unknown;
    try {
        answer = await lab(await labActorFor(user, p)).post(`/patients/${p.app_account_id}/pair-code`);
    } catch (e) {
        labFailure(e);
    }
    const made = parseAnswer(answer);
    await audit('app.pair_code_made', { type: 'patient', id: p.id }, { account_id: p.app_account_id, expires_at: made.expires_at });
    return { ...made, qr: qrDataUrl(made.link) };
}

function parseAnswer(raw: unknown): z.infer<typeof labAnswer> {
    try {
        return parse(labAnswer, raw);
    } catch {
        // A lab that answers something else is a lab problem, not the user's input.
        throw new HttpError(503, 'سرور اپلیکیشن کد اتصال درستی نداد. کمی بعد دوباره تلاش کنید.');
    }
}

/**
 * The QR code of `text` as an SVG data URL. Error correction M (15%) survives a phone screen's
 * glare and a slightly creased print; the quiet zone of four cells (24 px at 6 px a cell) is what scanners expect.
 */
export function qrDataUrl(text: string): string {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const svg = qr.createSvgTag({ cellSize: 6, margin: 24, scalable: true });
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
