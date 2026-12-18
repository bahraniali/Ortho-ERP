/**
 * Where the links in patients' messages point: the patient app at my.ortho.ir, always (owner's decision
 * 2026-12-18, D2 «درگاه بیمار کلینیک بسته شود و همه به my بروند؟»: «بله»; decisions/0391). The switch
 * PATIENT_LINKS_IN_APP of decisions/0033 is gone: what it turned on is now the only behaviour.
 *
 * Rules it guarantees:
 * - the token inside a link never changes: `/r/<token>` on the clinic and `<app>/r/<clinic>.<token>` in the app
 *   carry the same signed token, so a link sent before the move and one sent after it are the same permission,
 *   and nothing is re-signed (old SMS links on the clinic's address are sent on to the app);
 * - the app's link names its clinic by the clinic's id, the same id the lab already keeps for each app account and
 *   puts in its bridge tokens, so the lab knows whom to ask.
 *
 * Never: put anything about the patient into a link but the signed token, or point a patient to the clinic's
 * closed web portal.
 */
import { config } from '../../config.js';

/** `r` is a visit's reminder link, `w` a waitlist offer's. */
export type LinkKind = 'r' | 'w';

/** The same token's address in the patient app: `<app>/<kind>/<clinic>.<token>`. */
export function appLinkUrl(kind: LinkKind, clinicId: number, token: string): string {
    return `${config.patientApp.url}/${kind}/${clinicId}.${token}`;
}

/** The link a new message carries: the token's address in the patient app. */
export function patientLink(kind: LinkKind, clinicId: number, token: string): string {
    return appLinkUrl(kind, clinicId, token);
}

/** Where a message sends a patient to book or pay: the patient app's home. */
export function portalAddress(): string {
    return `${config.patientApp.url}/`;
}
