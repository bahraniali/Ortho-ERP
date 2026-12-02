/**
 * The recipient's side of a letter sent by link (/l/<token>, decisions/0088): no sign-in; the link
 * plus a one-time code is the permission for that one letter. Before the code the page shows only the
 * clinic's name; after it, this browser keeps the letter open for OPEN_HOURS. Rules live in
 * domain/letters/access.ts. Never show the letter or a document to a browser that did not give a code.
 */
import type { Request, Response } from 'express';
import { acknowledge, attachedDocument, letterIdOf, linkCover, OPEN_HOURS, readBackTeeth, sendCode, sessionOpens, verifyCode } from '../../domain/letters/access.js';
import { growthConsentError, keepGrowthConsent } from '../../domain/letters/growth.js';
import { recipientView } from '../../domain/letters/letters.js';
import { CLEARANCE_OUTCOMES, CLEARANCE_POINTS, takeReply } from '../../domain/letters/replies.js';
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { flash, redirect, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';
import { sendFile } from './portal.js';

const tokenOf = (req: Request) => String(req.params.token);
const home = (req: Request) => `/l/${tokenOf(req)}`;

/** The letter id this browser opened with a code, or 403. */
async function openedHere(req: Request): Promise<number> {
    const id = await letterIdOf(tokenOf(req));
    if (!sessionOpens(req.session.letters, id)) throw new HttpError(403, 'نامه را با کد باز کنید.');
    return id;
}

/**
 * GET /l/:token — before a code: the clinic and where an SMS code would go; after it: the letter,
 * its request and attachments, and the read-back form when asked. 404 for a bad or expired link.
 */
export async function show(req: Request, res: Response) {
    const token = tokenOf(req);
    const id = await letterIdOf(token);
    const cover = await linkCover(token);
    if (!sessionOpens(req.session.letters, id)) return render(req, res, 'LetterPublic', { token, ...cover, letter: null, read_back: null, reply_choices: null });
    const row = await db().selectFrom('letters').select(['clinic_id', 'request']).where('id', '=', id).executeTakeFirstOrThrow();
    const letter = await recipientView(row.clinic_id, id);
    const answerable = letter.reply_kind !== 'none' && !letter.reply && letter.status !== 'closed';
    await render(req, res, 'LetterPublic', {
        token,
        ...cover,
        letter,
        read_back: letter.requires_ack ? { teeth_count: readBackTeeth(row).length } : null,
        reply_choices: answerable ? { kind: letter.reply_kind, outcomes: CLEARANCE_OUTCOMES, points: CLEARANCE_POINTS } : null,
    });
}

/**
 * POST /l/:token/reply — the recipient's answer, written or the clearance form (decisions/0089), and
 * their consent to hear from Ortho when ticked (decisions/0092). Audited `letter.answered`.
 */
export async function reply(req: Request, res: Response) {
    const id = await openedHere(req);
    const contactError = growthConsentError(body(req));
    if (contactError) throw ValidationError.of('contact_mobile', contactError);
    await takeReply(id, body(req));
    // An external doctor may ask to hear from Ortho; only then is their contact kept (decisions/0092).
    await keepGrowthConsent(id, body(req));
    flash(req, { success: 'پاسخ شما ثبت شد و به مطب رسید.' });
    redirect(req, res, home(req));
}

/** POST /l/:token/code — text a code to the letter's recipient mobile. Audited `letter.code_sent`. */
export async function code(req: Request, res: Response) {
    const to = await sendCode(tokenOf(req));
    flash(req, { success: `کد به ${to} پیامک شد.` });
    redirect(req, res, home(req));
}

/** POST /l/:token/verify — open the letter in this browser with a code. Audited `letter.opened`. */
export async function verify(req: Request, res: Response) {
    const id = await verifyCode(tokenOf(req), body(req));
    req.session.letters = { ...(req.session.letters ?? {}), [String(id)]: Date.now() + OPEN_HOURS * 3_600_000 };
    redirect(req, res, home(req));
}

/** POST /l/:token/acknowledge — the recipient's read-back (decisions/0088). Audited `letter.acknowledged`. */
export async function ack(req: Request, res: Response) {
    await openedHere(req);
    await acknowledge(tokenOf(req), body(req));
    flash(req, { success: 'تأیید شما ثبت شد و به مطب رسید.' });
    redirect(req, res, home(req));
}

/** GET /l/:token/documents/:document — an attached document of the opened letter. Audited `document.viewed`. */
export async function document(req: Request, res: Response) {
    await openedHere(req);
    sendFile(res, await attachedDocument(tokenOf(req), idParam(req, 'document')));
}
