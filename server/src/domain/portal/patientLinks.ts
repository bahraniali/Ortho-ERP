/**
 * Where the links in patients' messages point: the clinic's own pages, or the patient app at
 * my.ortho.ir once PATIENT_LINKS_IN_APP is on (decisions/0033).
 *
 * Rules it guarantees:
 * - the token inside a link never changes with the switch: `/r/<token>` on the clinic and
 *   `<app>/r/<clinic>.<token>` in the app carry the same signed token, so a link sent before the
 *   switch and one sent after it are the same permission, and nothing is re-signed;
 * - the app's link names its clinic by the clinic's id, the same id the lab already keeps for each
 *   app account and puts in its bridge tokens, so the lab knows whom to ask.
 *
 * Never: put anything about the patient into a link but the signed token.
 */
import { config } from '../../config.js';

/** `r` is a visit's reminder link, `w` a waitlist offer's. */
export type LinkKind = 'r' | 'w';

/** Whether new links point into the patient app, and old pages redirect there. */
export const linksInApp = (): boolean => config.patientApp.linksInApp;

/** The same token's address in the patient app: `<app>/<kind>/<clinic>.<token>`. */
export function appLinkUrl(kind: LinkKind, clinicId: number, token: string): string {
    return `${config.patientApp.url}/${kind}/${clinicId}.${token}`;
}

/** The link a new message carries: the app's address when the switch is on, else the clinic's page. */
export function patientLink(kind: LinkKind, clinicId: number, token: string): string {
    return linksInApp() ? appLinkUrl(kind, clinicId, token) : `${config.appUrl}/${kind}/${token}`;
}

/** Where a message sends a patient to book or pay: the app's home when the switch is on, else the web portal. */
export function portalAddress(): string {
    return linksInApp() ? `${config.patientApp.url}/` : `${config.appUrl}/portal`;
}
