/** Request and session additions used across the HTTP layer. */
import type { Newcomer } from '../multiClinic/api.js';
import type { AuthUser } from '../domain/identity/users.js';

/** One-time messages a page shows after a redirect. */
export interface Flash {
    success?: string | null;
    error?: string | null;
    otp_sent?: { mobile: string; ttl: number } | null;
    /** A letter's one-time code for the clinic to read out, shown once (decisions/0088). */
    letter_code?: string | null;
    /** A new device's key, shown once (decisions/0116). */
    device_key?: string | null;
    /**
     * «برگرداندن» on the toast (decisions/0321): the route the button posts to and what it sends. Offered after a step
     * a person may slip on (closing or taking a task, moving a lead); the server checks again that it is still theirs.
     */
    undo?: { url: string; data?: Record<string, string> } | null;
}

declare module 'express-session' {
    interface SessionData {
        userId?: number;
        /** The clinic this session works in (a person can work in several). */
        clinicId?: number;
        csrf?: string;
        flash?: Flash;
        errors?: Record<string, string>;
        /** A person Ortho Core vouched for who has no user here yet, on their way to «ساخت مطب». */
        newcomer?: Newcomer;
        /** Where to go after login. */
        intended?: string;
        /** When the session's expiry last moved forward (ms), see SESSION_REFRESH_MS in http/app.ts. */
        refreshedAt?: number;
        /** A patient or guardian signed in to the portal; clinicId is chosen when the mobile is known to several clinics. */
        portal?: { mobile: string; clinicId: number | null };
        /** This person's last lead move, for «برگرداندن» (decisions/0321); kept here so the browser cannot name the step. */
        leadUndo?: import('../domain/crm/leads.js').LeadStep;
        /** This person's last appointment status change, for «برگرداندن» (scheduling/undo.ts, owner's decisions 2026-11-15). */
        appointmentUndo?: import('../domain/scheduling/undo.js').StatusStep;
        /** Letters this browser opened with a code, by letter id, until when (ms) (decisions/0088). */
        letters?: Record<string, number>;
        /** A package bought without online payment: the card-transfer details to show once. */
        pendingCardTransfer?: Record<string, unknown>;
        /** The clinician (users.id) whose ORTHO Lab cases the «لابراتوار» desk shows (domain/lab/desk.ts). */
        labDoctor?: number;
    }
}

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            authUser: AuthUser | null;
            /** The signed-in user inside `auth` routes. */
            user(): AuthUser;
            cspNonce: string;
            /** The portal visitor in the clinic they chose. */
            portal: { mobile: string; clinicId: number; clinicName: string } | null;
        }
    }
}

export {};
