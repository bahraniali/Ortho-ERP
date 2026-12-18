/**
 * The clinic this tab's page was drawn for (decisions/0388). The session's clinic is shared by every tab, so each
 * write says which clinic its page showed; the server refuses it, with a reload, when another tab has switched clinic
 * since (server/src/http/clinicTab.ts). Never: read the clinic from anywhere but the page's own props.
 */
import { router } from '@inertiajs/react';

/** The header the server reads (CLINIC_HEADER there). */
export const CLINIC_HEADER = 'X-Clinic';

let clinicId: number | null = null;

type PageProps = { auth?: { clinic?: { id: number } | null } | null };

/** Remembers the clinic of the page just shown. */
export function rememberPageClinic(props: unknown): void {
    clinicId = (props as PageProps)?.auth?.clinic?.id ?? null;
}

/** The header to send with a write: empty while the page belongs to no clinic (sign-in, the portal). */
export function clinicHeader(): Record<string, string> {
    return clinicId === null ? {} : { [CLINIC_HEADER]: String(clinicId) };
}

/**
 * Starts following the pages: every Inertia write carries the header. A page restored from history brings back its
 * own clinic, which is right: a form on it belongs to the clinic it shows.
 */
export function followClinicOfTab(initialProps: unknown): void {
    rememberPageClinic(initialProps);
    router.on('navigate', (event) => rememberPageClinic(event.detail.page.props));
    router.on('before', (event) => {
        const visit = event.detail.visit;
        if (visit.method !== 'get') Object.assign(visit.headers, clinicHeader());
    });
}
